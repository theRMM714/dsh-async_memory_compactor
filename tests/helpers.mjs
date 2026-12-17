import { Context } from '@deepseek-ai/cordis'
import { LlmAdapter, createUserMessage } from '@deepseek-ai/dsh-llm'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import AsyncMemoryCompactor from '../dist/index.js'

export const CHILD_INSTRUCTION_MARKER = '生成上下文压缩检查点'

export const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

export async function waitFor(predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return true
    await sleep(10)
  }
  return false
}

export function textOf(message) {
  return message?.content
    ?.filter(block => block.type === 'text')
    .map(block => block.text)
    .join('\n') ?? ''
}

export function lastAssistantText(session) {
  const assistant = [...session.deriveMessages()].reverse().find(message => message.role === 'assistant')
  return textOf(assistant)
}

export function hasChildInstruction(options) {
  return options.messages.some(message =>
    message.role === 'user' && textOf(message).includes(CHILD_INSTRUCTION_MARKER),
  )
}

export function userMessage(text) {
  return createUserMessage({
    content: [{ type: 'text', text }],
    source: { kind: 'user' },
  })
}

export function textChunks(text) {
  return [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
}

export function submissionChunks(summary, keptToolCalls = []) {
  return textChunks(
    `<memory_submission>${JSON.stringify({ summary, kept_tool_calls: keptToolCalls })}</memory_submission>`,
  )
}

export function toolCallChunks(callId, name, argsJson) {
  return [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'tool-call-delta', index: 0, id: callId, name, argumentsDelta: argsJson },
    { type: 'block-end', index: 0, block: { type: 'tool-call', id: callId, name, arguments: argsJson } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ]
}

export class ScriptedAdapter extends LlmAdapter {
  constructor({ provider = 'test', models, respond }) {
    super()
    this.provider = provider
    this.models = models
    this.respond = respond
    this.calls = []
  }

  providerInfo(provider) {
    return { id: provider, name: 'Test' }
  }

  async listModels(provider) {
    return this.models.map(model => ({
      provider,
      id: model.id,
      name: model.name,
      inputModalities: ['text'],
    }))
  }

  async resolveModel(provider, model) {
    const entry = this.models.find(candidate => candidate.id === model)
    if (entry === undefined) throw new Error(`unknown test model ${provider}/${model}`)
    return {
      provider,
      id: entry.id,
      name: entry.name,
      inputModalities: ['text'],
      ...(entry.contextWindow === undefined ? {} : { context: { contextWindow: entry.contextWindow } }),
      defaultMaxTokens: entry.defaultMaxTokens ?? 1000,
    }
  }

  async * stream(options) {
    this.calls.push({ provider: options.provider, model: options.model, options })
    options.signal?.throwIfAborted()
    const chunks = await this.respond(options, this)
    for (const chunk of chunks) yield chunk
  }
}

export async function mountTestPlugin({
  adapter,
  config = {},
  registerTools,
  persistenceRoot,
}) {
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  if (persistenceRoot !== undefined) {
    await ctx.plugin(JsonlSessionPersistence, { root: persistenceRoot, compression: 'none' })
  }
  await ctx.plugin(TokenMeter)
  ctx.llm.registerAdapter([adapter.provider], adapter)
  registerTools?.(ctx)
  const harness = await mountAgentLoopTestHarness(ctx)
  await ctx.plugin(AsyncMemoryCompactor, config)
  return { ctx, harness }
}

export async function sendPrompt(agent, text) {
  agent.followup(userMessage(text))
  await agent.whenIdle()
}
