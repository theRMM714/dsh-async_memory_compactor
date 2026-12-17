import assert from 'node:assert/strict'
import test from 'node:test'
import { loadPresetOptions, supportsAsyncCompaction } from '../dist/client/presets.js'

const routerDocument = {
  content: 'plugins:\n  - id: async-memory-compactor\n    name: dsh-async-memory-compactor/router\n',
}

test('the preset roster marks wired, unwired and broken preset definitions', async () => {
  const reads = new Map([
    ['standard', { ...routerDocument, name: 'Standard' }],
    ['chat', { name: 'Chat', content: 'plugins:\n  - name: dsh-compaction-basic\n' }],
  ])
  const remote = {
    list: async () => ({
      ok: true,
      value: {
        presets: [
          { id: 'standard', name: 'Standard', description: 'Coding agent', isDefault: true },
          { id: 'chat', name: 'Chat' },
          { id: 'broken', name: 'Broken preset', broken: 'activation failed' },
        ],
      },
    }),
    read: async (id) => {
      const document = reads.get(id)
      if (document === undefined) throw new Error(`unexpected read: ${id}`)
      return { ok: true, value: document }
    },
  }
  const options = await loadPresetOptions(remote)
  assert.deepEqual(options, [
    { id: 'standard', label: 'Standard', description: 'Coding agent' },
    { id: 'chat', label: 'Chat', problem: 'unsupported' },
    { id: 'broken', label: 'Broken preset', problem: 'broken' },
  ])
  assert.equal(supportsAsyncCompaction(routerDocument), true)
  assert.equal(supportsAsyncCompaction({ content: 'name: dsh-compaction-basic' }), false)
})

test('a read failure marks only that preset unsupported', async () => {
  const remote = {
    list: async () => ({
      ok: true,
      value: {
        presets: [
          { id: 'reads', name: 'Reads' },
          { id: 'fails', name: 'Fails' },
        ],
      },
    }),
    read: async (id) => {
      if (id === 'fails') return { ok: false, error: { message: 'preset disappeared' } }
      return { ok: true, value: { content: 'name: dsh-async-memory-compactor/router' } }
    },
  }
  const options = await loadPresetOptions(remote)
  assert.equal(options[0]?.problem, undefined)
  assert.equal(options[1]?.problem, 'unsupported')
})

test('a failed roster read propagates its message', async () => {
  await assert.rejects(
    loadPresetOptions({
      list: async () => ({ ok: false, error: { message: 'roster unavailable' } }),
      read: async () => { throw new Error('read should not run') },
    }),
    /roster unavailable/,
  )
})
