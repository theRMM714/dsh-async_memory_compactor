import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import AgentPreset from '@deepseek-ai/dsh-agent-preset'
import AgentPresetRegistry from '@deepseek-ai/dsh-agent-preset-registry'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { SessionId } from '@deepseek-ai/dsh-session'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import AsyncMemoryCompactor from '../dist/index.js'
import {
  ScriptedAdapter,
  hasChildInstruction,
  lastAssistantText,
  sendPrompt,
  submissionChunks,
  textChunks,
  waitFor,
} from './helpers.mjs'

test('a preset-scoped compactor handles its agents while the host instance steps aside', async () => {
  const adapter = new ScriptedAdapter({
    models: [{ id: 'test', name: 'Test', contextWindow: 100000 }],
    respond: options => hasChildInstruction(options)
      ? submissionChunks('preset compaction summary')
      : textChunks('main reply'),
  })
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  ctx.baseUrl = pathToFileURL(path.resolve('.') + path.sep).href
  await ctx.plugin(Loader, { baseUrl: ctx.baseUrl })
  await ctx.plugin(TokenMeter)
  ctx.llm.registerAdapter(['test'], adapter)
  const harness = await mountAgentLoopTestHarness(ctx)
  await ctx.plugin(AgentPresetRegistry)
  await ctx.plugin(AsyncMemoryCompactor, {
    thresholdRatio: 0.02,
    headroomTokens: 0,
    retainRatio: 0.005,
    coveredPresets: ['test-preset'],
  })
  await ctx.plugin(AgentPreset, {
    id: 'test-preset',
    name: 'Test preset',
    order: 10,
    plugins: [
      {
        id: 'compaction',
        name: '@deepseek-ai/cordis-plugin-group',
        group: true,
        isolate: { compaction: true },
        config: [
          {
            id: 'async-memory-compactor',
            name: 'dsh-async-memory-compactor/router',
            config: { presetId: 'test-preset' },
          },
        ],
      },
    ],
  })
  try {
    const main = await harness.create(SessionId('main-preset'), { provider: 'test', model: 'test' })
    const selected = await ctx.agentPresets.select(main, 'test-preset')
    assert.equal(selected, 'test-preset')
    const effective = ctx.agentPresets.serviceFor(main, 'compaction')
    assert.ok(effective)
    assert.notEqual(effective, ctx.compaction)

    const content = 'H'.repeat(6010)
    await sendPrompt(main, content)
    await sendPrompt(main, content)
    await sendPrompt(main, content)

    const children = ctx.agents.list().filter(agent => agent.id !== main.id)
    assert.equal(children.length, 1)
    assert.equal(children[0].session.header.origin, 'side')
    const ready = await waitFor(() => {
      const child = ctx.agents.list().find(agent => agent.id !== main.id)
      return child?.status === 'idle'
        && lastAssistantText(child.session).includes('<memory_submission>')
    })
    assert.ok(ready)
  } finally {
    await ctx.fiber.dispose()
  }
})

test('a subagent-origin session under a covered preset runs async compaction', async () => {
  const adapter = new ScriptedAdapter({
    models: [{ id: 'test', name: 'Test', contextWindow: 100000 }],
    respond: options => hasChildInstruction(options)
      ? submissionChunks('subagent compaction summary')
      : textChunks('subagent reply'),
  })
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  ctx.baseUrl = pathToFileURL(path.resolve('.') + path.sep).href
  await ctx.plugin(Loader, { baseUrl: ctx.baseUrl })
  await ctx.plugin(TokenMeter)
  ctx.llm.registerAdapter(['test'], adapter)
  const harness = await mountAgentLoopTestHarness(ctx)
  await ctx.plugin(AgentPresetRegistry)
  await ctx.plugin(AsyncMemoryCompactor, {
    thresholdRatio: 0.02,
    headroomTokens: 0,
    retainRatio: 0.005,
    coveredPresets: ['test-preset'],
  })
  await ctx.plugin(AgentPreset, {
    id: 'test-preset',
    name: 'Test preset',
    order: 10,
    plugins: [
      {
        id: 'compaction',
        name: '@deepseek-ai/cordis-plugin-group',
        group: true,
        isolate: { compaction: true },
        config: [
          {
            id: 'async-memory-compactor',
            name: 'dsh-async-memory-compactor/router',
            config: { presetId: 'test-preset' },
          },
        ],
      },
    ],
  })
  let subagentHandle
  try {
    const main = await harness.create(SessionId('main-subagent-parent'), { provider: 'test', model: 'test' })
    subagentHandle = await ctx.agents.create({
      sessionId: SessionId('subagent-under-preset'),
      meta: { origin: 'subagent', parentSession: main.session.id, agentPreset: 'test-preset' },
      agentOptions: { provider: 'test', model: 'test' },
      setup: async (agentCtx) => {
        await ctx.agentPresets.mount(agentCtx, 'test-preset')
      },
    })
    const subagent = subagentHandle.agent
    assert.equal(subagent.session.header.origin, 'subagent')
    assert.ok(ctx.agentPresets.serviceFor(subagent, 'compaction')?.compactorOwner)

    const content = 'K'.repeat(6010)
    await sendPrompt(subagent, content)
    await sendPrompt(subagent, content)
    await sendPrompt(subagent, content)

    const memoryChildren = ctx.agents.list()
      .filter(agent => agent.id !== main.id && agent.id !== subagent.id)
    assert.equal(memoryChildren.length, 1)
    assert.equal(memoryChildren[0].session.header.origin, 'side')
    const ready = await waitFor(() => {
      const child = ctx.agents.list().find(agent => agent.id !== main.id && agent.id !== subagent.id)
      return child?.status === 'idle'
        && lastAssistantText(child.session).includes('<memory_submission>')
    })
    assert.ok(ready)

    const summariesBefore = subagent.session.snapshotEvents()
      .filter(event => event.type === 'compaction/summary').length
    await sendPrompt(subagent, content)
    const summariesAfter = subagent.session.snapshotEvents()
      .filter(event => event.type === 'compaction/summary').length
    assert.ok(summariesAfter > summariesBefore)
  } finally {
    await subagentHandle?.dispose().catch(() => {})
    await ctx.fiber.dispose()
  }
})

test('an uncovered preset keeps the native compaction backend', async () => {
  const adapter = new ScriptedAdapter({
    models: [{ id: 'test', name: 'Test', contextWindow: 100000 }],
    respond: () => textChunks('main reply'),
  })
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  ctx.baseUrl = pathToFileURL(path.resolve('.') + path.sep).href
  await ctx.plugin(Loader, { baseUrl: ctx.baseUrl })
  await ctx.plugin(TokenMeter)
  ctx.llm.registerAdapter(['test'], adapter)
  const harness = await mountAgentLoopTestHarness(ctx)
  await ctx.plugin(AgentPresetRegistry)
  await ctx.plugin(AsyncMemoryCompactor, { coveredPresets: [] })
  await ctx.plugin(AgentPreset, {
    id: 'native-preset',
    name: 'Native preset',
    order: 10,
    plugins: [
      {
        id: 'compaction',
        name: '@deepseek-ai/cordis-plugin-group',
        group: true,
        isolate: { compaction: true },
        config: [
          {
            id: 'async-memory-compactor',
            name: 'dsh-async-memory-compactor/router',
            config: { presetId: 'native-preset' },
          },
        ],
      },
    ],
  })
  try {
    const main = await harness.create(SessionId('main-native'), { provider: 'test', model: 'test' })
    const selected = await ctx.agentPresets.select(main, 'native-preset')
    assert.equal(selected, 'native-preset')
    const effective = ctx.agentPresets.serviceFor(main, 'compaction')
    assert.ok(effective)
    assert.equal(effective.compactorOwner, undefined)
  } finally {
    await ctx.fiber.dispose()
  }
})

test('editing the volatile coverage setting swaps the preset provider in place', async () => {
  const adapter = new ScriptedAdapter({
    models: [{ id: 'test', name: 'Test', contextWindow: 100000 }],
    respond: () => textChunks('main reply'),
  })
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  ctx.baseUrl = pathToFileURL(path.resolve('.') + path.sep).href
  await ctx.plugin(Loader, { baseUrl: ctx.baseUrl })
  await ctx.plugin(TokenMeter)
  ctx.llm.registerAdapter(['test'], adapter)
  const harness = await mountAgentLoopTestHarness(ctx)
  await ctx.plugin(AgentPresetRegistry)
  const hostId = await ctx.loader.create({
    name: 'dsh-async-memory-compactor',
    config: {
      thresholdRatio: 0.02,
      headroomTokens: 0,
      retainRatio: 0.005,
      coveredPresets: ['test-preset'],
    },
  })
  await ctx.loader.await()
  await ctx.plugin(AgentPreset, {
    id: 'test-preset',
    name: 'Test preset',
    order: 10,
    plugins: [
      {
        id: 'compaction',
        name: '@deepseek-ai/cordis-plugin-group',
        group: true,
        isolate: { compaction: true },
        config: [
          {
            id: 'async-memory-compactor',
            name: 'dsh-async-memory-compactor/router',
            config: { presetId: 'test-preset' },
          },
        ],
      },
    ],
  })
  try {
    const main = await harness.create(SessionId('main-switch'), { provider: 'test', model: 'test' })
    await ctx.agentPresets.select(main, 'test-preset')
    assert.ok(ctx.agentPresets.serviceFor(main, 'compaction')?.compactorOwner)

    await ctx.loader.update(hostId, {
      config: { thresholdRatio: 0.02, headroomTokens: 0, retainRatio: 0.005, coveredPresets: [] },
    })
    await waitFor(() => ctx.agentPresets.serviceFor(main, 'compaction')?.compactorOwner === undefined)
    assert.equal(ctx.agentPresets.serviceFor(main, 'compaction')?.compactorOwner, undefined)

    await ctx.loader.update(hostId, {
      config: {
        thresholdRatio: 0.02,
        headroomTokens: 0,
        retainRatio: 0.005,
        coveredPresets: ['test-preset'],
      },
    })
    await waitFor(() => {
      const effective = ctx.agentPresets.serviceFor(main, 'compaction')
      return effective?.compactorOwner !== undefined
    })
    assert.ok(ctx.agentPresets.serviceFor(main, 'compaction')?.compactorOwner)
  } finally {
    await ctx.fiber.dispose()
  }
})
