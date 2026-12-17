import type { CommandId } from '@deepseek-ai/dsh-commands/types'
import {
  ManualCompactionError,
  compactCheckpointSource,
} from '@deepseek-ai/dsh-compaction'
import type {
  CompactionId,
  CompactionResult,
} from '@deepseek-ai/dsh-compaction'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type {
  EpochHeader,
  Session,
  SessionEvent,
  SessionSeq,
} from '@deepseek-ai/dsh-session'
import type { TokenMeter } from '@deepseek-ai/dsh-token-meter'
import { createCheckpointMessage } from './protocol.js'
import type { SelectedRange } from './selection.js'

export interface LogState {
  readonly openTurn: number | null
  readonly compactionActive: boolean
}

/** Fold the durable lifecycle facts a compaction commit must respect. */
export function inspectLog(events: readonly SessionEvent[]): LogState {
  let openTurn: number | null = null
  let compactionActive = false
  for (const event of events) {
    switch (event.type) {
      case 'turn/start':
        openTurn = event.data.turn
        break
      case 'turn/end':
        openTurn = null
        break
      case 'compaction/start':
        compactionActive = true
        break
      case 'compaction/end':
        compactionActive = false
        break
      case 'session/end-seed':
        compactionActive = false
        break
      default:
        break
    }
  }
  return { openTurn, compactionActive }
}

/**
 * Read one stable log snapshot. The returned events are immutable; callers that
 * then append synchronously cannot interleave another commit with this snapshot.
 */
export async function readCurrentLog(session: Session): Promise<readonly SessionEvent[]> {
  for (;;) {
    const seq = session.seq
    const events = await session.readEvents()
    if (session.seq === seq) return events
  }
}

export interface CommitCheckpointRequest {
  readonly session: Session
  readonly tokenMeter: TokenMeter
  readonly range: SelectedRange
  readonly summaryBlocks: readonly ContentBlock[]
  readonly framedBlocks: readonly ContentBlock[]
  readonly provider: string
  readonly model: string
  readonly compactionId: CompactionId
  readonly sourceCommandId?: CommandId
  readonly mode: 'automatic' | 'manual'
  readonly measurementHeader?: EpochHeader
  readonly maxCompressedTokens: number
}

/**
 * Commit one already-prepared checkpoint under the compaction lock. The selected
 * range and surface are revalidated against the latest snapshot; no asynchronous
 * work runs between that validation and the append sequence.
 */
export async function commitCheckpoint(
  request: CommitCheckpointRequest,
): Promise<CompactionResult> {
  const {
    session, tokenMeter, range, summaryBlocks, framedBlocks,
    provider, model, compactionId, sourceCommandId, mode, measurementHeader,
    maxCompressedTokens,
  } = request
  const events = await readCurrentLog(session)
  const logState = inspectLog(events)
  if (logState.compactionActive) {
    throw new ManualCompactionError('busy', 'compaction is already active in this session')
  }
  if (mode === 'manual' && logState.openTurn !== null) {
    throw new ManualCompactionError('busy', 'manual compaction requires an idle session')
  }
  if (mode === 'automatic' && logState.openTurn === null) {
    throw new ManualCompactionError('busy', 'automatic compaction requires an open turn')
  }

  const surface = session.surface.nodes
  const startIndex = surface.indexOf(range.start)
  const endIndex = surface.indexOf(range.end)
  if (startIndex === -1 || endIndex === -1 || startIndex > endIndex) {
    throw new ManualCompactionError('changed', 'the selected compaction range is no longer on the surface')
  }
  const currentShadowed = surface.slice(startIndex, endIndex + 1)
  if (
    currentShadowed.length !== range.shadowedSeqs.length
    || currentShadowed.some((seq, index) => seq !== range.shadowedSeqs[index])
  ) {
    throw new ManualCompactionError('changed', 'the selected compaction range changed before commit')
  }
  const initialSystem = events.find(event => event.seq === surface[0])
  if (startIndex === 0 && initialSystem?.type === 'system/message') {
    throw new ManualCompactionError('changed', 'the selected range includes the protected initial system message')
  }

  const measurement = tokenMeter.measure(session, measurementHeader)
  if (
    measurement.nodes.length !== surface.length
    || surface.some((seq, index) => measurement.nodes[index]?.seq !== seq)
  ) {
    throw new ManualCompactionError('changed', 'the token measurement no longer matches the session surface')
  }
  const selectedNodes = measurement.nodes.slice(startIndex, endIndex + 1)
  let routeTokens = 0
  let heuristicTokens = 0
  for (const node of selectedNodes) {
    routeTokens += node.tokens
    heuristicTokens += node.heuristicTokens
  }

  const source = compactCheckpointSource(compactionId, sourceCommandId)
  const replacement = createCheckpointMessage(framedBlocks, source)
  const replacementTokens = tokenMeter.estimateMessage(replacement)
  if (replacementTokens > maxCompressedTokens) {
    throw new ManualCompactionError(
      'summary',
      `compacted checkpoint is ${replacementTokens} estimated tokens, above the ${maxCompressedTokens} budget`,
    )
  }
  if (replacementTokens >= routeTokens) {
    throw new ManualCompactionError(
      'summary',
      `compacted checkpoint (${replacementTokens} estimated tokens) is not smaller than the selected history (${routeTokens})`,
    )
  }

  const turn = mode === 'manual' ? null : logState.openTurn
  const lifecycle = {
    compactionId,
    ...(sourceCommandId === undefined ? {} : { sourceCommandId }),
    turn,
  }
  let startSeq: SessionSeq | undefined
  try {
    const start = session.append('compaction/start', lifecycle)
    startSeq = start.seq
    const summary = session.append('compaction/summary', {
      compactionId,
      ...(sourceCommandId === undefined ? {} : { sourceCommandId }),
      summary: [...summaryBlocks],
      shadowedRange: { start: range.start, end: range.end },
      shadowedSeqs: [...range.shadowedSeqs],
      shadowedTokenCount: heuristicTokens,
      provider,
      model,
    })
    session.append('user/message', replacement, {
      surfaceOp: { op: 'replace', startSeq: range.start, endSeq: range.end },
      sourceEventSeqs: [start.seq, summary.seq, ...range.shadowedSeqs],
    })
    const end = session.append('compaction/end', lifecycle)
    return {
      compactionId,
      ...(sourceCommandId === undefined ? {} : { sourceCommandId }),
      startSeq: start.seq,
      summarySeq: summary.seq,
      endSeq: end.seq,
      summary: [...summaryBlocks],
      shadowedRange: { start: range.start, end: range.end },
      shadowedSeqs: [...range.shadowedSeqs],
      shadowedTokenCount: heuristicTokens,
    }
  } catch (error: unknown) {
    if (startSeq !== undefined) {
      try {
        session.append('compaction/end', {
          ...lifecycle,
          error: error instanceof Error ? error.message : String(error),
        })
      } catch {
        // Keep the original commit failure; the unmatched start remains the lock.
      }
    }
    throw new ManualCompactionError(
      'commit',
      `failed to commit the compaction checkpoint: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  }
}

export function asFailure(error: unknown): ManualCompactionError {
  if (error instanceof ManualCompactionError) return error
  return new ManualCompactionError(
    'summary',
    error instanceof Error ? error.message : String(error),
    { cause: error },
  )
}
