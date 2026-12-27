import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

const packageJson = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const patch = fs.readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
const presetIds = ['standard', 'chat', 'ptc', 'minimal', 'cordis']

test('the plugin accepts compatible DSH 0.4 releases and exposes its router', () => {
  assert.equal(packageJson.engines.dsh, '^0.4.0-rc.1')
  assert.equal(packageJson.exports['./router'], './dist/router.js')
})

test('every shipped preset routes its compaction service through the selector', () => {
  for (const id of presetIds) {
    assert.match(patch, new RegExp(`^\\s*presetId: ${id}$`, 'm'))
  }
  assert.equal([...patch.matchAll(/name: dsh-async-memory-compactor\/router/g)].length, presetIds.length)
  assert.equal(patch.includes('@deepseek-ai/dsh-compaction-basic'), false)
  assert.equal(patch.includes('@deepseek-ai/dsh-workflow-ptc'), false)
  assert.equal(patch.includes('@deepseek-ai/dsh-tool-workflow'), false)
})
