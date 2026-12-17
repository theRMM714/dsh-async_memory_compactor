import type {
  ContentBlock,
  ToolCallBlock,
  ToolResultMessage,
  UserMessage,
} from '@deepseek-ai/dsh-llm'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { CompactionCheckpointSource } from '@deepseek-ai/dsh-compaction'

export const SOURCE_KIND = 'async-memory-compactor'
export const SUBMISSION_OPEN = '<memory_submission>'
export const SUBMISSION_CLOSE = '</memory_submission>'

const SUMMARY_OPEN = '<compacted-summary>'
const SUMMARY_CLOSE = '</compacted-summary>'
const MAX_SINGLE_PARAGRAPH_CHARS = 600
const CHECKPOINT_PREAMBLE =
  'This is an automatically generated checkpoint condensing an earlier span of the conversation to free up context. '
  + 'Treat the captured context as established background and build on it without restating it. '
  + 'Continue the task directly from the messages that follow, without acknowledging this checkpoint.'

/** A tool call visible in the memory child's initial surface. */
export interface ToolCallRecord {
  readonly call: ToolCallBlock
  readonly result: ToolResultMessage | undefined
}

export interface ToolCallCatalog {
  readonly byId: ReadonlyMap<string, readonly ToolCallRecord[]>
}

/** Build a selection catalog from the copied surface events; shadowed raw events are absent by construction. */
export function buildToolCallCatalog(events: readonly SessionEvent[]): ToolCallCatalog {
  const mutable = new Map<string, Array<{ call: ToolCallBlock; result: ToolResultMessage | undefined }>>()
  const pending: Array<{ call: ToolCallBlock; result: ToolResultMessage | undefined }> = []
  for (const event of events) {
    if (event.type === 'assistant/message') {
      for (const block of event.data.message.content) {
        if (block.type !== 'tool-call') continue
        const record = { call: block, result: undefined }
        const records = mutable.get(block.id) ?? []
        records.push(record)
        mutable.set(block.id, records)
        pending.push(record)
      }
    } else if (event.type === 'tool/result') {
      const message = event.data.message
      const index = pending.findIndex(record =>
        record.result === undefined && record.call.id === message.toolCallId)
      if (index !== -1) {
        const [record] = pending.splice(index, 1)
        if (record !== undefined) record.result = message
      }
    }
  }
  return { byId: mutable }
}

export interface KeptToolCall {
  readonly callId: string
  readonly reason?: string
  readonly excerpt?: string
}

export interface MemorySubmission {
  readonly summary: string
  readonly kept_tool_calls: readonly KeptToolCall[]
}

export interface AssembledCheckpoint {
  readonly summaryBlocks: readonly ContentBlock[]
  readonly framedBlocks: readonly ContentBlock[]
  readonly selectedCalls: readonly KeptToolCall[]
}

export type SubmissionParse =
  | { readonly ok: true; readonly value: MemorySubmission }
  | { readonly ok: false; readonly error: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function optionalString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new TypeError(`${field} must be a string`)
  return value
}

function validateSubmission(value: unknown): MemorySubmission {
  if (!isRecord(value)) throw new TypeError('submission must be a JSON object')
  const { summary, kept_tool_calls: kept } = value
  if (typeof summary !== 'string' || summary.trim().length === 0) {
    throw new TypeError('summary must be a nonempty string')
  }
  if (summary.trim().length > MAX_SINGLE_PARAGRAPH_CHARS && !/[\r\n]/.test(summary)) {
    throw new TypeError(
      `summary longer than ${MAX_SINGLE_PARAGRAPH_CHARS} characters must use Markdown paragraphs or sections with line breaks`,
    )
  }
  if (!Array.isArray(kept)) throw new TypeError('kept_tool_calls must be an array')
  const calls: KeptToolCall[] = []
  for (const [index, entry] of kept.entries()) {
    if (!isRecord(entry)) throw new TypeError(`kept_tool_calls[${index}] must be an object`)
    const callId = entry['callId']
    if (typeof callId !== 'string' || callId.trim().length === 0) {
      throw new TypeError(`kept_tool_calls[${index}].callId must be a nonempty string`)
    }
    calls.push({
      callId,
      ...(optionalString(entry['reason'], `kept_tool_calls[${index}].reason`) === undefined
        ? {}
        : { reason: entry['reason'] as string }),
      ...(optionalString(entry['excerpt'], `kept_tool_calls[${index}].excerpt`) === undefined
        ? {}
        : { excerpt: entry['excerpt'] as string }),
    })
  }
  return { summary, kept_tool_calls: calls }
}

/** Extract exactly one protocol block from the child's final assistant text. */
export function parseSubmission(text: string): SubmissionParse {
  const blocks: string[] = []
  let cursor = 0
  for (;;) {
    const start = text.indexOf(SUBMISSION_OPEN, cursor)
    if (start === -1) break
    const end = text.indexOf(SUBMISSION_CLOSE, start + SUBMISSION_OPEN.length)
    if (end === -1) return { ok: false, error: `missing ${SUBMISSION_CLOSE}` }
    blocks.push(text.slice(start + SUBMISSION_OPEN.length, end).trim())
    cursor = end + SUBMISSION_CLOSE.length
  }
  if (blocks.length === 0) {
    return { ok: false, error: `missing ${SUBMISSION_OPEN} block` }
  }
  if (blocks.length > 1) {
    return { ok: false, error: `expected exactly one ${SUBMISSION_OPEN} block, found ${blocks.length}` }
  }
  try {
    const parsed: unknown = JSON.parse(blocks[0]!)
    return { ok: true, value: validateSubmission(parsed) }
  } catch (error: unknown) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

function renderBlocks(blocks: readonly ContentBlock[]): string {
  return blocks.map((block) => {
    switch (block.type) {
      case 'text':
        return block.text
      case 'image':
        return `[image: ${block.attachment.name ?? block.attachment.mediaType}]`
      case 'file':
        return `[file: ${block.attachment.name}]`
      case 'reasoning':
        return ''
      default:
        return `[${block.type}]`
    }
  }).filter(text => text.length > 0).join('\n')
}

function assembleSelectedCall(entry: KeptToolCall, catalog: ToolCallCatalog): string {
  const matches = catalog.byId.get(entry.callId)
  if (matches === undefined || matches.length === 0) {
    throw new Error(`tool call "${entry.callId}" is not visible in the inherited history`)
  }
  if (matches.length > 1) {
    throw new Error(
      `tool call "${entry.callId}" is ambiguous in the inherited history `
      + `(${matches.length} matches); omit it or use a unique visible call id`,
    )
  }
  const record = matches[0]!
  if (record.result === undefined) {
    throw new Error(`tool call "${entry.callId}" has no visible result`)
  }
  const toolName = record.call.name
  const reason = entry.reason?.trim()
  const excerpt = entry.excerpt?.trim()
  const content = excerpt !== undefined && excerpt.length > 0
    ? excerpt
    : `arguments: ${record.call.arguments}\nresult:\n${renderBlocks(record.result.content)}`
  return [
    `### ${toolName} (call ${entry.callId})`,
    ...(reason === undefined || reason.length === 0 ? [] : [`**Retained because:** ${reason}`, '']),
    content,
  ].join('\n')
}

/**
 * Resolve selected calls from the visible prefix and assemble the one
 * replacement message. Kept calls are text excerpts, never native tool events.
 */
export function assembleCheckpoint(
  submission: MemorySubmission,
  catalog: ToolCallCatalog,
): AssembledCheckpoint {
  const selected = submission.kept_tool_calls
  const retained = selected.map(entry => assembleSelectedCall(entry, catalog))
  const retainedSection = [
    '## Retained tool calls',
    '',
    retained.length === 0 ? 'None.' : retained.join('\n\n'),
  ].join('\n')
  // DSH's compaction preview reads the summary event, not the replacement message.
  // Keep this appendix in both places so the UI matches what the next model sees.
  const summaryBlocks: ContentBlock[] = [{
    type: 'text',
    text: `${submission.summary}\n\n${retainedSection}`,
  }]
  const framedBlocks: ContentBlock[] = [
    { type: 'text', text: `${CHECKPOINT_PREAMBLE}\n\n${SUMMARY_OPEN}` },
    { type: 'text', text: submission.summary },
    { type: 'text', text: SUMMARY_CLOSE },
    ...(retained.length === 0
      ? []
      : [{ type: 'text' as const, text: `\n\n${retainedSection}` }]),
  ]
  return { summaryBlocks, framedBlocks, selectedCalls: selected }
}

/** Build the user-role checkpoint message using the backend-independent marker. */
export function createCheckpointMessage(
  framedBlocks: readonly ContentBlock[],
  source: CompactionCheckpointSource,
): UserMessage {
  return createUserMessage({ content: framedBlocks, source })
}

/** Prompt-level submission protocol appended to the hidden child's history. */
export function buildMemoryInstruction(maxCompressedTokens: number): string {
  return [
    '你正在为另一个模型生成上下文压缩检查点。以下对话是即将被替换的旧历史。',
    '不要继续执行对话中的任务，不要调用任何工具，只输出下面要求的提交块。',
    '',
    '最终回复必须且只能包含一个提交块：',
    SUBMISSION_OPEN,
    '{',
    '  "summary": "这里写检查点摘要",',
    '  "kept_tool_calls": [',
    '    { "callId": "可见的工具调用 id", "reason": "为什么保留", "excerpt": "要保留的内容摘录" }',
    '  ]',
    '}',
    SUBMISSION_CLOSE,
    '',
    '要求：',
    '- summary 必填且非空。用 Markdown 概述已完成的工作、关键决定与约束、当前进展、下一步，以及继续任务必需的引用或数据：多个主题用 `##` 或 `###` 小标题、短段落和要点列表，标题与段落之间留空行；不要返回一整段长文本，也不要用代码围栏包住整个 summary。',
    `- 超过 ${MAX_SINGLE_PARAGRAPH_CHARS} 个字符的 summary 至少要有分段换行；一整段长文本会被校验拒绝并要求重写。`,
    '- JSON 字符串中的换行使用转义换行符。不要复述 system prompt、工具定义或你的推理过程。',
    '- kept_tool_calls 必填；没有要保留的调用时写 []。只引用你在这个对话里真正看到的工具调用 id，不要编造。',
    '- 只保留无法安全写进摘要、并且后续仍需要原样数据的工具调用；其余内容写进 summary。不要把所有调用都列出来。',
    '- excerpt 可选，用于给出需要原样保留的该调用内容摘录；原内容太大时请主动提供 excerpt，否则插件可能因 token 预算拒绝。',
    `- 插件会在主会话中保存的最终 checkpoint 估算 token 上限为 ${maxCompressedTokens}；超限会要求你重写。`,
    '- 这个提交块不是可调用工具；不要输出 tool_call，也不要输出多个提交块。',
  ].join('\n')
}
