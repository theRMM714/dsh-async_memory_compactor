import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { SessionId } from '@deepseek-ai/dsh-session'
import { defineTool } from '@deepseek-ai/dsh-tools'
import {
  ScriptedAdapter,
  hasChildInstruction,
  lastAssistantText,
  mountTestPlugin,
  sendPrompt,
  sleep,
  submissionChunks,
  textChunks,
  textOf,
  toolCallChunks,
  waitFor,
} from './helpers.mjs'

const BASE_MODELS = [{ id: 'test', name: 'Test', contextWindow: 100000 }]
const SWITCH_MODELS = [
  { id: 'test-large', name: 'Large', contextWindow: 100000 },
  { id: 'test-small', name: 'Small', contextWindow: 6000 },
]

const summaryCount = (session) =>
  session.snapshotEvents().filter(event => event.type === 'compaction/summary').length

function checkpointOf(session) {
  return [...session.deriveMessages()].reverse().find(message =>
    message.role === 'user' && message.source?.kind === 'compact-checkpoint',
  )
}

async function listFiles(root) {
  const files = []
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name)
      if (entry.isDirectory()) await walk(file)
      else files.push(file)
    }
  }
  await walk(root)
  return files
}

test('manual compaction replaces the full answered prefix with a checkpoint', async () => {
  const adapter = new ScriptedAdapter({
    models: BASE_MODELS,
    respond: options => hasChildInstruction(options)
      ? submissionChunks('manual compaction summary')
      : textChunks('main reply'),
  })
  const { ctx, harness } = await mountTestPlugin({ adapter })
  try {
    const main = await harness.create(SessionId('main-manual'), { provider: 'test', model: 'test' })
    const content = 'A'.repeat(6000)
    await sendPrompt(main, content)
    await sendPrompt(main, content)

    const surfaceBefore = [...main.session.surface.nodes]
    const rawBefore = main.session.snapshotEvents().length
    const result = await ctx.compaction.compactNow(main, new AbortController().signal)

    assert.notEqual(result, null)
    const surfaceAfter = main.session.surface.nodes
    assert.ok(surfaceAfter.length < surfaceBefore.length)
    assert.deepEqual(surfaceAfter.slice(0, 1), surfaceBefore.slice(0, 1))
    assert.equal(surfaceAfter.length, 2)
    assert.equal(result.shadowedRange.start, surfaceBefore[1])
    assert.equal(result.shadowedRange.end, surfaceBefore.at(-1))
    const checkpointEvent = main.session.snapshotEvents().find(event => event.seq === surfaceAfter.at(-1))
    assert.equal(checkpointEvent?.type, 'user/message')
    assert.equal(checkpointEvent?.data?.source?.kind, 'compact-checkpoint')
    assert.ok(main.session.snapshotEvents().length > rawBefore)
    assert.equal(summaryCount(main.session), 1)
    assert.deepEqual(ctx.sessions.list().map(session => session.id), [main.session.id])
    assert.ok(checkpointOf(main.session))
  } finally {
    await ctx.fiber.dispose()
  }
})

test('a rejected memory submission is corrected through steering', async () => {
  let childAttempts = 0
  const adapter = new ScriptedAdapter({
    models: BASE_MODELS,
    respond: options => {
      if (!hasChildInstruction(options)) return textChunks('main reply')
      childAttempts += 1
      return childAttempts === 1
        ? textChunks('missing the required submission block')
        : submissionChunks('corrected compaction summary')
    },
  })
  const { ctx, harness } = await mountTestPlugin({ adapter })
  try {
    const main = await harness.create(SessionId('main-correction'), { provider: 'test', model: 'test' })
    const content = 'E'.repeat(6000)
    await sendPrompt(main, content)
    await sendPrompt(main, content)
    const result = await ctx.compaction.compactNow(main, new AbortController().signal)

    assert.notEqual(result, null)
    assert.equal(childAttempts, 2)
    const checkpoint = checkpointOf(main.session)
    assert.ok(textOf(checkpoint).includes('corrected compaction summary'))
  } finally {
    await ctx.fiber.dispose()
  }
})

test('background pressure compacts on a later pre-step', async () => {
  const adapter = new ScriptedAdapter({
    models: BASE_MODELS,
    respond: async options => {
      if (!hasChildInstruction(options)) return textChunks('main reply')
      await sleep(80)
      return submissionChunks('automatic compaction summary')
    },
  })
  const { ctx, harness } = await mountTestPlugin({
    adapter,
    config: { thresholdRatio: 0.02, headroomTokens: 0, retainRatio: 0.005 },
  })
  try {
    const main = await harness.create(SessionId('main-auto'), { provider: 'test', model: 'test' })
    const content = 'B'.repeat(6010)
    await sendPrompt(main, content)
    await sendPrompt(main, content)
    await sendPrompt(main, content)

    const child = ctx.agents.list().find(agent => agent.id !== main.id)
    assert.ok(child, 'background memory child should exist while the main session is idle')
    assert.equal(child.session.header.origin, 'side')
    const ready = await waitFor(() => {
      const candidate = ctx.agents.list().find(agent => agent.id !== main.id)
      return candidate?.status === 'idle'
        && lastAssistantText(candidate.session).includes('<memory_submission>')
    })
    assert.ok(ready, 'background child should reach a valid submission')

    const summariesBefore = summaryCount(main.session)
    await sendPrompt(main, content)
    assert.ok(summaryCount(main.session) > summariesBefore)
  } finally {
    await ctx.fiber.dispose()
  }
})

test('session stop releases a ready memory child through the session id list', async () => {
  const adapter = new ScriptedAdapter({
    models: BASE_MODELS,
    respond: options => hasChildInstruction(options)
      ? submissionChunks('ready summary before session stop')
      : textChunks('main reply'),
  })
  const { ctx, harness } = await mountTestPlugin({
    adapter,
    config: { thresholdRatio: 0.02, headroomTokens: 0, retainRatio: 0.005 },
  })
  try {
    const main = await harness.create(SessionId('main-stop'), { provider: 'test', model: 'test' })
    const content = 'S'.repeat(6010)
    await sendPrompt(main, content)
    await sendPrompt(main, content)
    await sendPrompt(main, content)
    const child = ctx.agents.list().find(agent => agent.id !== main.id)
    assert.ok(child)
    const ready = await waitFor(() => (
      child.status === 'idle' && lastAssistantText(child.session).includes('<memory_submission>')
    ))
    assert.ok(ready)

    await ctx.parallel('workspace/session-stop', { sessionIds: [main.session.id] })
    assert.equal(ctx.agents.get(child.id), undefined)
    assert.deepEqual(ctx.agents.list().map(agent => agent.id), [main.id])
  } finally {
    await ctx.fiber.dispose()
  }
})

test('content added during a background job stays after the checkpoint', async () => {
  let releaseChild
  const gate = new Promise(resolve => { releaseChild = resolve })
  const adapter = new ScriptedAdapter({
    models: BASE_MODELS,
    respond: async options => {
      if (!hasChildInstruction(options)) return textChunks('main reply')
      await gate
      return submissionChunks('summary of the old prefix')
    },
  })
  const { ctx, harness } = await mountTestPlugin({
    adapter,
    config: { thresholdRatio: 0.02, headroomTokens: 0, retainRatio: 0.005 },
  })
  try {
    const main = await harness.create(SessionId('main-mid-job'), { provider: 'test', model: 'test' })
    const content = 'J'.repeat(6010)
    await sendPrompt(main, content)
    await sendPrompt(main, content)
    await sendPrompt(main, content)
    const child = ctx.agents.list().find(agent => agent.id !== main.id)
    assert.ok(child, 'background memory child should exist while the main session is idle')

    await sendPrompt(main, 'DURING-AB-USER')
    const duringSeq = main.session.snapshotEvents().find(event =>
      event.type === 'user/message' && JSON.stringify(event.data).includes('DURING-AB-USER'))?.seq
    assert.ok(duringSeq !== undefined)
    const beforeCommit = [...main.session.surface.nodes]

    releaseChild()
    assert.ok(await waitFor(() =>
      child.status === 'idle' && lastAssistantText(child.session).includes('<memory_submission>')))
    await sendPrompt(main, 'AFTER-CHILD-READY')

    const after = main.session.surface.nodes
    const events = main.session.snapshotEvents()
    const summaries = events.filter(event => event.type === 'compaction/summary')
    assert.equal(summaries.length, 1)
    const range = summaries[0].data.shadowedRange
    const start = beforeCommit.indexOf(range.start)
    const end = beforeCommit.indexOf(range.end)
    assert.ok(start > 0 && end >= start)
    assert.ok(end < beforeCommit.length - 1)
    assert.ok(beforeCommit.slice(end + 1).includes(duringSeq), 'A-B content is after the selected range')

    const suffixLength = beforeCommit.length - end - 1
    assert.deepEqual(after.slice(start + 1, start + 1 + suffixLength), beforeCommit.slice(end + 1))
    const checkpoint = events.find(event => event.seq === after[start])
    assert.equal(checkpoint?.type, 'user/message')
    assert.deepEqual(checkpoint?.surfaceOp, { op: 'replace', startSeq: range.start, endSeq: range.end })
    const messages = main.session.deriveMessages()
    const checkpointIndex = messages.findIndex(message => message.source?.kind === 'compact-checkpoint')
    assert.ok(checkpointIndex > 0)
    assert.ok(!textOf(messages[checkpointIndex]).includes('DURING-AB-USER'))
    assert.ok(messages.slice(checkpointIndex + 1).some(message => textOf(message).includes('DURING-AB-USER')))
  } finally {
    await ctx.fiber.dispose()
  }
})

test('context-window overflow recovers through an automatic checkpoint and retry', async () => {
  let failNextMain = false
  const adapter = new ScriptedAdapter({
    models: BASE_MODELS,
    respond: options => {
      if (hasChildInstruction(options)) return submissionChunks('overflow recovery summary')
      if (failNextMain) {
        failNextMain = false
        return [{
          type: 'finish',
          reason: {
            kind: 'error',
            failure: { message: 'context window exceeded', code: 'CONTEXT_WINDOW_EXCEEDED' },
          },
        }]
      }
      return textChunks('main reply')
    },
  })
  const { ctx, harness } = await mountTestPlugin({ adapter })
  try {
    const main = await harness.create(SessionId('main-overflow'), { provider: 'test', model: 'test' })
    const content = 'C'.repeat(12000)
    await sendPrompt(main, content)
    failNextMain = true
    await sendPrompt(main, content)

    assert.equal(summaryCount(main.session), 1)
    assert.equal(main.session.deriveMessages().at(-1)?.role, 'assistant')
    assert.equal(lastAssistantText(main.session), 'main reply')
  } finally {
    await ctx.fiber.dispose()
  }
})

test('a model switch compacts against the destination context window first', async () => {
  const adapter = new ScriptedAdapter({
    models: SWITCH_MODELS,
    respond: options => hasChildInstruction(options)
      ? submissionChunks('model switch summary')
      : textChunks('main reply'),
  })
  const { ctx, harness } = await mountTestPlugin({
    adapter,
    config: { headroomTokens: 0, retainRatio: 0.0001 },
  })
  try {
    const main = await harness.create(SessionId('main-switch'), { provider: 'test', model: 'test-large' })
    await sendPrompt(main, 'D'.repeat(12000))
    main.model.select({ provider: 'test', model: 'test-small' })
    await sendPrompt(main, 'switch now')

    assert.equal(main.model.current().model, 'test-small')
    assert.ok(summaryCount(main.session) >= 1)
  } finally {
    await ctx.fiber.dispose()
  }
})

test('a selected tool call and its result are retained in the checkpoint', async () => {
  let toolExecutions = 0
  const lookup = defineTool({
    name: 'lookup',
    description: 'Look up one value by key.',
    parameters: { key: { type: 'string', required: true, description: 'Key to look up' } },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      toolExecutions += 1
      return `lookup result for ${args.key}`
    },
  })
  const adapter = new ScriptedAdapter({
    models: BASE_MODELS,
    respond: options => {
      if (hasChildInstruction(options)) {
        return submissionChunks('kept lookup', [{ callId: 'call-1', reason: 'need the lookup result' }])
      }
      if (options.messages.at(-1)?.role === 'tool') return textChunks('finished')
      return toolCallChunks('call-1', 'lookup', '{"key":"alpha"}')
    },
  })
  const { ctx, harness } = await mountTestPlugin({
    adapter,
    registerTools: context => { context.tools.register(lookup) },
  })
  try {
    const main = await harness.create(SessionId('main-tool'), { provider: 'test', model: 'test' })
    await sendPrompt(main, 'F'.repeat(6000))
    assert.equal(toolExecutions, 1)

    const result = await ctx.compaction.compactNow(main, new AbortController().signal)
    assert.notEqual(result, null)
    const checkpointText = textOf(checkpointOf(main.session))
    assert.ok(checkpointText.includes('### lookup (call call-1)'))
    assert.ok(checkpointText.includes('lookup result for alpha'))
    const summaryEvent = main.session.snapshotEvents().find(event => event.type === 'compaction/summary')
    const previewText = summaryEvent?.data.summary
      .filter(block => block.type === 'text')
      .map(block => block.text)
      .join('\n') ?? ''
    assert.ok(previewText.includes('## Retained tool calls'))
    assert.ok(previewText.includes('### lookup (call call-1)'))
  } finally {
    await ctx.fiber.dispose()
  }
})

test('children cannot execute tools and debug children remain persisted', async () => {
  await mkdir('.tmp', { recursive: true })
  const root = await mkdtemp(path.join('.tmp', 'compactor-test-'))
  let childToolExecutions = 0
  const lookup = defineTool({
    name: 'lookup',
    description: 'Look up one value by key.',
    parameters: { key: { type: 'string', required: true, description: 'Key to look up' } },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      childToolExecutions += 1
      return `lookup result for ${args.key}`
    },
  })
  const adapter = new ScriptedAdapter({
    models: BASE_MODELS,
    respond: options => {
      if (!hasChildInstruction(options)) return textChunks('main reply')
      if (options.messages.at(-1)?.role === 'tool') {
        return submissionChunks('guarded child summary')
      }
      return toolCallChunks('child-1', 'lookup', '{"key":"blocked"}')
    },
  })
  const { ctx, harness } = await mountTestPlugin({
    adapter,
    config: { debugPersistFork: true },
    registerTools: context => { context.tools.register(lookup) },
    persistenceRoot: root,
  })
  try {
    const main = await harness.create(SessionId('main-guard'), { provider: 'test', model: 'test' })
    const content = 'G'.repeat(6000)
    await sendPrompt(main, content)
    await sendPrompt(main, content)
    const result = await ctx.compaction.compactNow(main, new AbortController().signal)
    assert.notEqual(result, null)
    assert.equal(childToolExecutions, 0)

    const files = await listFiles(root)
    const childMember = files.find(file =>
      path.relative(root, file).split(path.sep).some(part => part.startsWith('memory-')))
    assert.ok(childMember, 'debug mode should keep a persisted memory child session')
    const persisted = await readFile(childMember, 'utf8')
    assert.ok(persisted.includes('Memory compaction children cannot execute tools'))
  } finally {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
