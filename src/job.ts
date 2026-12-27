import { randomUUID } from 'node:crypto'
import {
  installModelSelection,
} from '@deepseek-ai/dsh-agent'
import type {
  Agent,
  AgentHandle,
  AgentOptions,
  AgentSetup,
} from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CommandId } from '@deepseek-ai/dsh-commands/types'
import {
  compactCheckpointSource,
} from '@deepseek-ai/dsh-compaction'
import type { CompactionId } from '@deepseek-ai/dsh-compaction'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { Message } from '@deepseek-ai/dsh-llm'
import {
  checkSessionLog,
} from '@deepseek-ai/dsh-session'
import type {
  Session,
  SessionId,
} from '@deepseek-ai/dsh-session'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import type { SessionData } from '@deepseek-ai/dsh-session-data'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-tools'
import { Context } from '@deepseek-ai/cordis'
import type { TokenMeter } from '@deepseek-ai/dsh-token-meter'
import type { SelectedRange } from './selection.js'
import { buildChildSeed } from './snapshot.js'
import {
  assembleCheckpoint,
  buildMemoryInstruction,
  buildToolCallCatalog,
  createCheckpointMessage,
  parseSubmission,
  SOURCE_KIND,
} from './protocol.js'
import type { AssembledCheckpoint, ToolCallCatalog } from './protocol.js'

const MAX_CORRECTION_ROUNDS = 3

export type JobStatus = 'starting' | 'running' | 'ready' | 'failed' | 'done'

export interface JobRoute {
  readonly provider: string
  readonly model: string
}

export interface JobDependencies {
  readonly ctx: Context
  readonly tokenMeter: TokenMeter
  readonly parentSession: Session
  readonly parentAgent?: Agent
  readonly range: SelectedRange
  readonly compactionId: CompactionId
  readonly sourceCommandId?: CommandId
  readonly maxCompressedTokens: number
  readonly debugPersistFork: boolean
  readonly routeOptions?: {
    readonly provider?: string
    readonly model?: string
  }
}

function completeRoute(
  provider: string | undefined,
  model: string | undefined,
): JobRoute | undefined {
  if (provider === undefined || provider.length === 0 || model === undefined || model.length === 0) {
    return undefined
  }
  return { provider, model }
}

function resolveChildRoute(deps: JobDependencies): { route: JobRoute; options: AgentOptions } {
  const { parentAgent, parentSession, routeOptions } = deps
  const header = parentSession.requestHeader()
  const selection = parentAgent?.model.current()
  const provider = header?.config.provider
    ?? selection?.provider
    ?? parentAgent?.options.provider
    ?? routeOptions?.provider
  const model = header?.config.model
    ?? selection?.model
    ?? parentAgent?.options.model
    ?? routeOptions?.model
  const route = completeRoute(provider, model)
  if (route === undefined) {
    throw new Error('async-memory-compactor: no complete provider/model route is available for the memory child')
  }

  const options: AgentOptions = { provider: route.provider, model: route.model }
  const effort = header?.config.reasoningEffort
    ?? (selection !== undefined ? selection.reasoningEffort : parentAgent?.options.reasoningEffort)
  if (effort !== undefined) options.reasoningEffort = effort
  const maxTokens = header?.config.maxTokens ?? parentAgent?.options.maxTokens
  if (maxTokens !== undefined) options.maxTokens = maxTokens
  return { route, options }
}

function lastAssistantText(messages: readonly Message[]): string | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role !== 'assistant') continue
    return message.content
      .filter((block): block is Extract<typeof block, { type: 'text' }> => block.type === 'text')
      .map(block => block.text)
      .join('\n')
  }
  return undefined
}

/**
 * One hidden memory child and its validation state. The child is kept alive
 * until the main session commits the checkpoint (or the job is discarded).
 */
export class MemoryJob {
  readonly childSessionId: SessionId
  readonly route: JobRoute
  readonly agentOptions: AgentOptions
  readonly range: SelectedRange
  readonly compactionId: CompactionId
  readonly sourceCommandId?: CommandId
  readonly maxCompressedTokens: number
  readonly debugPersistFork: boolean
  readonly parentSessionId: SessionId

  status: JobStatus = 'starting'
  accepted: AssembledCheckpoint | undefined
  failure: unknown
  private handle: AgentHandle | undefined
  private catalog: ToolCallCatalog | undefined
  private correctionCount = 0
  private readonly abort = new AbortController()
  private launchPromise: Promise<void> | undefined
  private released = false

  constructor(private readonly deps: JobDependencies) {
    this.range = deps.range
    this.compactionId = deps.compactionId
    this.sourceCommandId = deps.sourceCommandId
    this.maxCompressedTokens = deps.maxCompressedTokens
    this.debugPersistFork = deps.debugPersistFork
    this.parentSessionId = deps.parentSession.id
    this.childSessionId = brandString<SessionId>(`memory-${randomUUID()}`)
    const { route, options } = resolveChildRoute(deps)
    this.route = route
    this.agentOptions = options
  }

  /** Start the hidden child and resolve once its turn has settled or failed. */
  launch(): Promise<void> {
    this.launchPromise ??= this.run()
    return this.launchPromise
  }

  async stop(reason: string): Promise<void> {
    this.abort.abort(new Error(reason))
    if (this.handle !== undefined) {
      try {
        this.handle.agent.cancel({ kind: 'hook', reason }, { keepInbox: true })
      } catch {
        // A child already settling needs no second cancellation.
      }
    }
    if (this.status === 'ready' || this.status === 'failed') {
      await this.release()
      return
    }
    await this.launchPromise?.catch(() => {})
    await this.release()
  }

  /** Dispose the runtime handle; a debug-persisted session remains on disk. */
  async release(): Promise<void> {
    if (this.released) return
    this.released = true
    const handle = this.handle
    this.handle = undefined
    if (handle !== undefined) {
      await handle.dispose().catch(() => {})
    }
  }

  private async run(): Promise<void> {
    try {
      this.status = 'running'
      const presets = this.deps.ctx.get('agentPresets')
      const presetId = (this.deps.parentAgent === undefined
        ? undefined
        : presets?.composedPreset(this.deps.parentAgent.ctx))
        ?? presets?.presetForSession(this.deps.parentSession)
        ?? this.deps.parentSession.header.agentPreset
        ?? undefined
      if (presetId !== undefined && presets === undefined) {
        throw new Error('async-memory-compactor: the parent agent uses a preset but no preset registry is mounted')
      }

      const seed = await buildChildSeed(
        this.deps.parentSession,
        this.childSessionId,
        this.range.seedSurfaceSeqs,
        presetId,
      )
      this.catalog = buildToolCallCatalog(seed.visibleEvents)

      let data: SessionData
      if (this.debugPersistFork) {
        data = await this.deps.ctx.sessionData.create(seed.header, {
          seed: seed.seed,
          inheritedEventCount: seed.inheritedEventCount,
          signal: this.abort.signal,
        })
      } else {
        const log = checkSessionLog(
          this.childSessionId,
          seed.header,
          seed.seed,
          seed.inheritedEventCount,
          'snapshot',
        )
        data = new ArraySessionData(log, this.deps.ctx.sessionData)
      }

      const setup: AgentSetup = async (agentCtx) => {
        installModelSelection(agentCtx)
        if (presetId !== undefined) {
          if (this.deps.parentAgent !== undefined && presets!.composedPreset(this.deps.parentAgent.ctx) !== undefined) {
            const bound = presets!.composeFrom(agentCtx, this.deps.parentAgent.ctx)
            if (bound !== presetId) {
              throw new Error('async-memory-compactor: the memory child could not join the parent preset revision')
            }
          } else {
            await presets!.mount(agentCtx, presetId)
          }
        }
        agentCtx.tools.guard(() =>
          'Memory compaction children cannot execute tools; submit the requested memory JSON in the final response.')
        agentCtx.on('agent/turn-stopping', ({ agent, signal }) => {
          this.onTurnStopping(agent, signal)
        })
      }

      // Let the root own the child handle rather than the preset-scoped engine
      // that requested it. The child inherits the same preset revision for
      // prompt/cache parity, but must not tie that revision's teardown to the
      // engine's own fiber.
      const rootCtx = this.deps.ctx[Context.root]
      const handle = await rootCtx.agents.createFromData(data, {
        agentOptions: this.agentOptions,
        setup,
        signal: this.abort.signal,
      })
      this.handle = handle
      if (this.abort.signal.aborted) {
        await this.release()
        this.status = 'failed'
        this.failure = this.abort.signal.reason
        return
      }
      handle.agent.followup(createUserMessage({
        content: [{ type: 'text', text: buildMemoryInstruction(this.maxCompressedTokens) }],
        source: { kind: SOURCE_KIND },
      }))
      await handle.agent.whenIdle()
      if (this.status === 'running') {
        this.status = 'failed'
        this.failure = new Error('memory child ended without a valid memory submission')
        await this.release()
        return
      }
      if (this.status === 'failed') {
        await this.release()
      }
    } catch (error: unknown) {
      this.status = 'failed'
      this.failure = error
      await this.release()
    }
  }

  private onTurnStopping(agent: Agent, signal: AbortSignal): void {
    if (this.status !== 'running') return
    if (signal.aborted || this.abort.signal.aborted) {
      this.status = 'failed'
      this.failure = this.abort.signal.reason ?? new Error('memory compaction was cancelled')
      return
    }
    const text = lastAssistantText(agent.session.deriveMessages())
    const parsed = text === undefined
      ? { ok: false as const, error: 'the final assistant message has no text' }
      : parseSubmission(text)
    let accepted: AssembledCheckpoint | undefined
    let error: string | undefined
    if (!parsed.ok) {
      error = parsed.error
    } else {
      try {
        const assembled = assembleCheckpoint(parsed.value, this.catalog!)
        const source = compactCheckpointSource(this.compactionId, this.sourceCommandId)
        const message = createCheckpointMessage(assembled.framedBlocks, source)
        const tokens = this.deps.tokenMeter.estimateMessage(message)
        if (tokens > this.maxCompressedTokens) {
          error = `the checkpoint is ${tokens} estimated tokens, above the ${this.maxCompressedTokens} budget`
        } else if (tokens >= this.range.routeTokens) {
          error = `the checkpoint (${tokens} estimated tokens) is not smaller than the selected history (${this.range.routeTokens})`
        } else {
          accepted = assembled
        }
      } catch (assembleError: unknown) {
        error = assembleError instanceof Error ? assembleError.message : String(assembleError)
      }
    }

    if (accepted !== undefined) {
      this.accepted = accepted
      this.status = 'ready'
      return
    }

    if (this.correctionCount >= MAX_CORRECTION_ROUNDS) {
      this.status = 'failed'
      this.failure = new Error(`memory submission failed validation after ${MAX_CORRECTION_ROUNDS} corrections: ${error ?? 'unknown error'}`)
      return
    }
    this.correctionCount += 1
    agent.steer(createUserMessage({
      content: [{
        type: 'text',
        text: [
          '提交未通过校验，请按协议修正后重新输出一个提交块：',
          error ?? '未知错误',
          `最终 checkpoint 的估算 token 上限为 ${this.maxCompressedTokens}。`,
          '只输出协议要求的一个提交块，不要调用工具。',
        ].join('\n'),
      }],
      source: { kind: SOURCE_KIND },
    }))
  }
}
