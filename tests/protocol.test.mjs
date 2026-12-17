import assert from 'node:assert/strict'
import test from 'node:test'
import { createAssistantMessage, createToolResultMessage } from '@deepseek-ai/dsh-llm'
import {
  assembleCheckpoint,
  buildMemoryInstruction,
  buildToolCallCatalog,
  parseSubmission,
} from '../dist/protocol.js'

const callId = 'call-1'
const assistant = createAssistantMessage({
  content: [{ type: 'tool-call', id: callId, name: 'lookup', arguments: '{"key":"alpha"}' }],
  source: { provider: 'test', model: 'test' },
})
const result = createToolResultMessage({
  callId,
  content: [{ type: 'text', text: 'lookup result for alpha' }],
  isError: false,
})
const events = [
  {
    type: 'assistant/message',
    seq: 0,
    time: 1,
    data: { turn: 1, step: 1, message: assistant, stream: [] },
    surfaceOp: 'append',
  },
  {
    type: 'tool/result',
    seq: 1,
    time: 2,
    data: { turn: 1, step: 1, message: result },
    surfaceOp: 'append',
  },
]

test('a submitted tool call is resolved from the visible history and framed as text', () => {
  const catalog = buildToolCallCatalog(events)
  const parsed = parseSubmission(
    '<memory_submission>{"summary":"kept lookup","kept_tool_calls":[{"callId":"call-1","reason":"need output"}]}</memory_submission>',
  )
  assert.equal(parsed.ok, true)
  const assembled = assembleCheckpoint(parsed.value, catalog)
  const text = assembled.framedBlocks.map(block => block.type === 'text' ? block.text : '').join('\n')
  assert.ok(text.includes('<compacted-summary>'))
  assert.ok(text.includes('kept lookup'))
  assert.ok(text.includes('### lookup (call call-1)'))
  assert.ok(text.includes('lookup result for alpha'))
  const preview = assembled.summaryBlocks.map(block => block.type === 'text' ? block.text : '').join('\n')
  assert.match(preview, /## Retained tool calls\n\n### lookup \(call call-1\)\n\*\*Retained because:\*\* need output/)
  assert.ok(preview.includes('lookup result for alpha'))
})

test('the visible summary states when no tool calls were retained', () => {
  const catalog = buildToolCallCatalog(events)
  const parsed = parseSubmission(
    '<memory_submission>{"summary":"plain summary","kept_tool_calls":[]}</memory_submission>',
  )
  assert.equal(parsed.ok, true)
  const assembled = assembleCheckpoint(parsed.value, catalog)
  const preview = assembled.summaryBlocks.map(block => block.type === 'text' ? block.text : '').join('\n')
  const checkpoint = assembled.framedBlocks.map(block => block.type === 'text' ? block.text : '').join('\n')
  assert.ok(preview.startsWith('plain summary\n\n## Retained tool calls\n\nNone.'))
  assert.equal(checkpoint.includes('Retained tool calls'), false)
})

test('long single-paragraph summaries are rejected while Markdown sections pass', () => {
  const submission = summary => (
    `<memory_submission>${JSON.stringify({ summary, kept_tool_calls: [] })}</memory_submission>`
  )
  const rejected = parseSubmission(submission('a'.repeat(601)))
  assert.equal(rejected.ok, false)
  if (!rejected.ok) assert.match(rejected.error, /Markdown paragraphs or sections/)
  assert.equal(parseSubmission(submission(`## Done\n\n${'a'.repeat(601)}\n\n- next`)).ok, true)

  const instruction = buildMemoryInstruction(10_000)
  assert.match(instruction, /Markdown/)
  assert.match(instruction, /一整段长文本/)
  assert.match(instruction, /分段换行/)
})

test('invalid submissions and unknown tool references are rejected', () => {
  assert.deepEqual(
    parseSubmission('no protocol block'),
    { ok: false, error: 'missing <memory_submission> block' },
  )
  const empty = parseSubmission('<memory_submission>{"summary":""}</memory_submission>')
  assert.equal(empty.ok, false)
  const catalog = buildToolCallCatalog(events)
  const unknown = parseSubmission(
    '<memory_submission>{"summary":"x","kept_tool_calls":[{"callId":"nope"}]}</memory_submission>',
  )
  assert.equal(unknown.ok, true)
  assert.throws(() => assembleCheckpoint(unknown.value, catalog), /not visible in the inherited history/)
})
