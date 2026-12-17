import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ALL_UNSET_OPS,
  buildOps,
  createDraft,
  createResetDraft,
  draftMatchesSnapshot,
  parseDraft,
  readEffective,
  retentionLock,
  samePresetCoverage,
} from '../dist/client-model.js'
import { resolveConfig } from '../dist/config.js'

function snapshot(value = {}, user = {}, revision = 1, base = undefined) {
  return { status: 'ready', value, user, revision, writable: true, base }
}

test('a default snapshot initializes a valid draft with no pending writes', () => {
  const state = snapshot()
  assert.deepEqual(readEffective(state), {
    thresholdRatio: 0.5,
    headroomTokens: 65536,
    retainMode: 'ratio',
    retainRatio: 0.1,
    retainTokens: undefined,
    maxCompressedTokens: 10000,
    debugPersistFork: false,
    coveredPresets: ['standard', 'ptc', 'cordis'],
  })
  const draft = createDraft(state)
  assert.equal(draft.thresholdRatio, '0.5')
  assert.equal(draft.retainRatio, '0.1')
  assert.equal(draft.retainTokens, '')
  assert.deepEqual(draft.coveredPresets, ['standard', 'ptc', 'cordis'])
  assert.deepEqual(parseDraft(draft).errors, {})
  assert.deepEqual(buildOps(draft, parseDraft(draft), state), [])
  assert.equal(draftMatchesSnapshot(draft, state), true)
  assert.equal(ALL_UNSET_OPS.length, 7)
  assert.ok(ALL_UNSET_OPS.every(op => op.op === 'unset'))
  assert.deepEqual(ALL_UNSET_OPS.find(op => op.path[0] === 'coveredPresets'), {
    op: 'unset',
    path: ['coveredPresets'],
  })
})

test('the browser fallback defaults stay aligned with the host defaults', () => {
  const host = resolveConfig()
  const client = readEffective(snapshot())
  assert.equal(client.thresholdRatio, host.thresholdRatio)
  assert.equal(client.headroomTokens, host.headroomTokens)
  assert.equal(client.retainMode, host.retainTokens === undefined ? 'ratio' : 'tokens')
  assert.equal(client.retainRatio, host.retainRatio)
  assert.equal(client.retainTokens, host.retainTokens)
  assert.equal(client.maxCompressedTokens, host.maxCompressedTokens)
  assert.equal(client.debugPersistFork, host.debugPersistFork)
  assert.deepEqual(client.coveredPresets, host.coveredPresets)
})

test('coverage selects are saved as a set and ignore stored order', () => {
  const state = snapshot()
  const draft = createDraft(state)
  draft.coveredPresets = ['chat', 'standard', 'chat']
  assert.deepEqual(buildOps(draft, parseDraft(draft), state), [
    { op: 'set', path: ['coveredPresets'], value: ['chat', 'standard'] },
  ])

  const ordered = snapshot({ coveredPresets: ['ptc', 'standard'] }, {})
  const same = createDraft(ordered)
  same.coveredPresets = ['standard', 'ptc']
  assert.equal(draftMatchesSnapshot(same, ordered), true)
  assert.deepEqual(buildOps(same, parseDraft(same), ordered), [])
  assert.equal(samePresetCoverage(['chat', 'standard', 'chat'], ['standard', 'chat']), true)
  assert.equal(samePresetCoverage(['chat'], ['standard']), false)
})

test('switching from ratio retention to fixed tokens clears the ratio in the same write', () => {
  const state = snapshot(
    { thresholdRatio: 0.5, headroomTokens: 65536, retainRatio: 0.2, maxCompressedTokens: 10000, debugPersistFork: false },
    { retainRatio: 0.2 },
  )
  const draft = createDraft(state)
  draft.thresholdRatio = '0.4'
  draft.retainMode = 'tokens'
  draft.retainTokens = '2000'
  const parsed = parseDraft(draft)
  assert.deepEqual(parsed.errors, {})
  assert.deepEqual(buildOps(draft, parsed, state), [
    { op: 'set', path: ['thresholdRatio'], value: 0.4 },
    { op: 'unset', path: ['retainRatio'] },
    { op: 'set', path: ['retainTokens'], value: 2000 },
  ])
})

test('switching back to the default ratio only needs to clear fixed tokens', () => {
  const state = snapshot(
    { thresholdRatio: 0.5, headroomTokens: 65536, retainTokens: 2000, maxCompressedTokens: 10000, debugPersistFork: false },
    { retainTokens: 2000 },
  )
  const draft = createDraft(state)
  draft.retainMode = 'ratio'
  const parsed = parseDraft(draft)
  assert.deepEqual(parsed.errors, {})
  assert.deepEqual(buildOps(draft, parsed, state), [
    { op: 'unset', path: ['retainTokens'] },
  ])
})

test('an invalid stored retention pair can be repaired by saving the chosen mode', () => {
  const state = snapshot(
    { thresholdRatio: 0.5, headroomTokens: 65536, retainRatio: 0.2, retainTokens: 2000, maxCompressedTokens: 10000, debugPersistFork: false },
    { retainRatio: 0.2, retainTokens: 2000 },
  )
  const draft = createDraft(state)
  assert.equal(draft.retainMode, 'tokens')
  assert.deepEqual(buildOps(draft, parseDraft(draft), state), [
    { op: 'unset', path: ['retainRatio'] },
  ])
})

test('field validation rejects values that break the host schema', () => {
  const state = snapshot()
  const draft = createDraft(state)
  draft.thresholdRatio = '0'
  draft.headroomTokens = '1.5'
  draft.retainRatio = '1'
  draft.maxCompressedTokens = '0'
  assert.deepEqual(parseDraft(draft).errors, {
    threshold: 'invalidThreshold',
    headroom: 'invalidHeadroom',
    retain: 'invalidRetentionRatio',
    budget: 'invalidBudget',
  })
  assert.deepEqual(buildOps(draft, parseDraft(draft), state), [])
  draft.retainMode = 'tokens'
  draft.retainTokens = ''
  assert.equal(parseDraft(draft).errors.retain, 'invalidRetentionTokens')
})

test('draft comparison detects live edits and revision-independent value changes', () => {
  const state = snapshot()
  const draft = createDraft(state)
  assert.equal(draftMatchesSnapshot(draft, state), true)
  draft.thresholdRatio = '0.4'
  assert.equal(draftMatchesSnapshot(draft, state), false)
  draft.thresholdRatio = '0.5'
  draft.debugPersistFork = true
  assert.equal(draftMatchesSnapshot(draft, state), false)
  assert.deepEqual(buildOps(draft, parseDraft(draft), state), [
    { op: 'set', path: ['debugPersistFork'], value: true },
  ])
})

test('a lower-layer retention field locks the mode but still allows editing its value', () => {
  const state = snapshot(
    { thresholdRatio: 0.5, headroomTokens: 65536, retainRatio: 0.2, maxCompressedTokens: 10000, debugPersistFork: false },
    { retainRatio: 0.3 },
    1,
    { retainRatio: 0.2 },
  )
  assert.equal(retentionLock(state), 'ratio')
  const draft = createDraft(state)
  assert.equal(draft.retainMode, 'ratio')
  draft.retainMode = 'tokens'
  draft.retainTokens = '2000'
  assert.deepEqual(buildOps(draft, parseDraft(draft), state), [])
  assert.equal(retentionLock(snapshot({}, {}, 1, { retainTokens: 2048 })), 'tokens')
  assert.equal(retentionLock(snapshot({}, {}, 1, { retainRatio: 0.2, retainTokens: 2048 })), undefined)
})

test('restoring defaults stages values inherited from lower layers, not the local effective overrides', () => {
  const state = snapshot(
    { thresholdRatio: 0.7, headroomTokens: 65536, retainRatio: 0.3, maxCompressedTokens: 10000, debugPersistFork: true },
    { thresholdRatio: 0.7, retainRatio: 0.3, debugPersistFork: true },
    4,
    { thresholdRatio: 0.4, retainRatio: 0.2 },
  )
  const reset = createResetDraft(state)
  assert.equal(reset.thresholdRatio, '0.4')
  assert.equal(reset.retainMode, 'ratio')
  assert.equal(reset.retainRatio, '0.2')
  assert.equal(reset.debugPersistFork, false)
  assert.equal(reset.baseRevision, 4)
})

test('hidden retention drafts are not silently replaced during a rebase', () => {
  const state = snapshot(
    { thresholdRatio: 0.5, headroomTokens: 65536, retainTokens: 2000, maxCompressedTokens: 10000, debugPersistFork: false },
    { retainTokens: 2000 },
  )
  const draft = createDraft(state)
  assert.equal(draftMatchesSnapshot(draft, state), true)
  draft.retainRatio = '0.4'
  assert.equal(draftMatchesSnapshot(draft, state), false)
})
