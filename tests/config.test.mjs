import assert from 'node:assert/strict'
import test from 'node:test'
import { Config, readConfigSource, resolveConfig, resolvePolicy } from '../dist/config.js'

test('defaults and threshold policy use the configured window and output reserve', () => {
  const config = resolveConfig()
  assert.equal(config.thresholdRatio, 0.5)
  assert.equal(config.headroomTokens, 65536)
  assert.equal(config.retainRatio, 0.1)
  assert.equal(config.maxCompressedTokens, 10000)
  assert.equal(config.debugPersistFork, false)
  assert.deepEqual(config.coveredPresets, ['standard', 'ptc', 'cordis'])

  const policy = resolvePolicy(config, 1_000_000, 128_000)
  assert.equal(policy.thresholdTokens, 500_000)
  assert.equal(policy.retainTokens, 87_200)

  const small = resolvePolicy(config, 100_000, 1_000)
  assert.equal(small.thresholdTokens, 33_464)
  assert.equal(small.retainTokens, 9_900)
})

test('absolute retention and zero retention ratio are accepted', () => {
  const absolute = resolveConfig({ retainTokens: 2_000 })
  assert.equal(resolvePolicy(absolute, 100_000, 1_000).retainTokens, 2_000)
  assert.equal(resolveConfig({ retainRatio: 0 }).retainRatio, 0)
  assert.equal(resolvePolicy(resolveConfig({ retainRatio: 0 }), 100_000, 1_000).retainTokens, 0)
})

test('invalid or unusable pressure policies fail instead of being silently corrected', () => {
  assert.throws(() => resolveConfig({ thresholdRatio: 0 }), /thresholdRatio/)
  assert.throws(() => resolveConfig({ retainRatio: 1 }), /retainRatio/)
  assert.throws(() => resolveConfig({ retainRatio: 0.1, retainTokens: 1 }), /mutually exclusive/)
  assert.throws(() => resolveConfig({ maxCompressedTokens: 0 }), /maxCompressedTokens/)
  assert.throws(
    () => resolvePolicy(resolveConfig({ headroomTokens: 99_999 }), 100_000, 1_000),
    /no positive threshold/,
  )
  assert.throws(
    () => resolvePolicy(resolveConfig({ thresholdRatio: 0.6, retainRatio: 0.8 }), 1_000_000, 0),
    /must be below threshold/,
  )
})

test('the settings schema exposes volatile defaults without inventing a retention override', () => {
  const defaults = readConfigSource(Config({}))
  assert.equal(defaults.thresholdRatio, 0.5)
  assert.equal(defaults.headroomTokens, 65536)
  assert.equal(defaults.retainRatio, undefined)
  assert.equal(defaults.retainTokens, undefined)
  assert.equal(defaults.maxCompressedTokens, 10000)
  assert.equal(defaults.debugPersistFork, false)
  assert.deepEqual(defaults.coveredPresets, ['standard', 'ptc', 'cordis'])

  const tokens = readConfigSource(Config({ thresholdRatio: 0.4, retainTokens: 2000 }))
  assert.equal(tokens.thresholdRatio, 0.4)
  assert.equal(tokens.retainRatio, undefined)
  assert.equal(tokens.retainTokens, 2000)
})

test('volatile fields are read at their current values', () => {
  let thresholdRatio = 0.5
  const live = {
    thresholdRatio: { get: () => thresholdRatio },
    headroomTokens: { get: () => 0 },
    retainRatio: { get: () => 0.1 },
    retainTokens: { get: () => undefined },
    maxCompressedTokens: { get: () => 10_000 },
    debugPersistFork: { get: () => false },
    coveredPresets: { get: () => ['chat'] },
  }
  assert.equal(readConfigSource(live).thresholdRatio, 0.5)
  assert.deepEqual(readConfigSource(live).coveredPresets, ['chat'])
  thresholdRatio = 0.25
  assert.equal(readConfigSource(live).thresholdRatio, 0.25)
})

test('the settings schema rejects values that no valid policy can use', () => {
  assert.throws(() => Config({ thresholdRatio: 0 }))
  assert.throws(() => Config({ thresholdRatio: 1.01 }))
  assert.throws(() => Config({ retainRatio: 1 }))
  assert.throws(() => Config({ headroomTokens: 1.5 }))
  assert.throws(() => Config({ maxCompressedTokens: 0 }))
})

test('preset coverage is persisted as a validated id set', () => {
  assert.deepEqual(resolveConfig({ coveredPresets: ['chat', 'chat', 'my-preset'] }).coveredPresets, ['chat', 'my-preset'])
  assert.throws(() => resolveConfig({ coveredPresets: ['Bad ID'] }), /invalid preset id/)
  assert.throws(() => resolveConfig({ coveredPresets: 'chat' }), /must be an array/)
  assert.throws(() => Config({ coveredPresets: ['Bad ID'] }))
})
