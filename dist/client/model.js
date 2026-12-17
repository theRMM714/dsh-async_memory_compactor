import { DEFAULT_COVERED_PRESETS } from '../presets.js';
// Mirror src/config.ts defaults; retention fields intentionally have no schema defaults so one can be unset while the other is set.
export const DEFAULTS = {
    thresholdRatio: 0.5,
    headroomTokens: 65536,
    retainRatio: 0.1,
    maxCompressedTokens: 10000,
    debugPersistFork: false,
    coveredPresets: DEFAULT_COVERED_PRESETS,
};
export const CONFIG_KEYS = [
    'thresholdRatio',
    'headroomTokens',
    'retainRatio',
    'retainTokens',
    'maxCompressedTokens',
    'debugPersistFork',
    'coveredPresets',
];
export const ALL_UNSET_OPS = CONFIG_KEYS.map(key => ({ op: 'unset', path: [key] }));
export function hasOwn(object, key) {
    return object !== undefined && Object.prototype.hasOwnProperty.call(object, key);
}
function finiteNumber(value, fallback) {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}
function booleanValue(value, fallback) {
    return typeof value === 'boolean' ? value : fallback;
}
export function formatPercent(ratio) {
    return `${Math.round(ratio * 10_000) / 100}%`;
}
export function formatCount(value) {
    return value.toLocaleString();
}
export function readEffective(snapshot) {
    const value = snapshot.value ?? {};
    const tokens = typeof value.retainTokens === 'number' ? value.retainTokens : undefined;
    const covered = Array.isArray(value.coveredPresets)
        && value.coveredPresets.every(id => typeof id === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(id))
        ? [...new Set(value.coveredPresets)]
        : undefined;
    return {
        thresholdRatio: finiteNumber(value.thresholdRatio, DEFAULTS.thresholdRatio),
        headroomTokens: finiteNumber(value.headroomTokens, DEFAULTS.headroomTokens),
        retainMode: tokens === undefined ? 'ratio' : 'tokens',
        retainRatio: finiteNumber(value.retainRatio, DEFAULTS.retainRatio),
        retainTokens: tokens,
        maxCompressedTokens: finiteNumber(value.maxCompressedTokens, DEFAULTS.maxCompressedTokens),
        debugPersistFork: booleanValue(value.debugPersistFork, DEFAULTS.debugPersistFork),
        coveredPresets: covered ?? DEFAULTS.coveredPresets,
    };
}
export function samePresetCoverage(a, b) {
    const left = new Set(a);
    const right = new Set(b);
    if (left.size !== right.size)
        return false;
    for (const id of left)
        if (!right.has(id))
            return false;
    return true;
}
export function retentionLock(snapshot) {
    const base = snapshot.base ?? {};
    const hasRatio = typeof base.retainRatio === 'number';
    const hasTokens = typeof base.retainTokens === 'number';
    if (hasRatio && !hasTokens)
        return 'ratio';
    if (hasTokens && !hasRatio)
        return 'tokens';
    return undefined;
}
export function createDraft(snapshot) {
    const effective = readEffective(snapshot);
    const retainMode = retentionLock(snapshot) ?? effective.retainMode;
    let retainTokens = effective.retainTokens;
    if (retainMode === 'tokens' && retainTokens === undefined) {
        const baseTokens = snapshot.base?.retainTokens;
        retainTokens = typeof baseTokens === 'number' ? baseTokens : undefined;
    }
    return {
        thresholdRatio: String(effective.thresholdRatio),
        headroomTokens: String(effective.headroomTokens),
        retainMode,
        retainRatio: String(effective.retainRatio),
        retainTokens: retainTokens === undefined ? '' : String(retainTokens),
        maxCompressedTokens: String(effective.maxCompressedTokens),
        debugPersistFork: effective.debugPersistFork,
        coveredPresets: [...effective.coveredPresets],
        baseRevision: snapshot.revision,
    };
}
export function createResetDraft(snapshot) {
    return createDraft({ ...snapshot, value: snapshot.base });
}
function parseFinite(text) {
    const trimmed = text.trim();
    if (trimmed.length === 0)
        return undefined;
    const value = Number(trimmed);
    return Number.isFinite(value) ? value : undefined;
}
function parseWholeNumber(text, minimum) {
    const trimmed = text.trim();
    if (!/^\d+$/.test(trimmed))
        return undefined;
    const value = Number(trimmed);
    return Number.isSafeInteger(value) && value >= minimum ? value : undefined;
}
export function parseDraft(draft) {
    const thresholdRatio = parseFinite(draft.thresholdRatio);
    const headroomTokens = parseWholeNumber(draft.headroomTokens, 0);
    const maxCompressedTokens = parseWholeNumber(draft.maxCompressedTokens, 1);
    const errors = {};
    if (thresholdRatio === undefined || thresholdRatio <= 0 || thresholdRatio > 1)
        errors.threshold = 'invalidThreshold';
    if (headroomTokens === undefined)
        errors.headroom = 'invalidHeadroom';
    if (maxCompressedTokens === undefined)
        errors.budget = 'invalidBudget';
    if (draft.retainMode === 'ratio') {
        const retainRatio = parseFinite(draft.retainRatio);
        if (retainRatio === undefined || retainRatio < 0 || retainRatio >= 1)
            errors.retain = 'invalidRetentionRatio';
        return {
            thresholdRatio: errors.threshold === undefined ? thresholdRatio : undefined,
            headroomTokens,
            retainRatio: errors.retain === undefined ? retainRatio : undefined,
            retainTokens: undefined,
            maxCompressedTokens,
            errors,
        };
    }
    const retainTokens = parseWholeNumber(draft.retainTokens, 0);
    if (retainTokens === undefined)
        errors.retain = 'invalidRetentionTokens';
    return {
        thresholdRatio: errors.threshold === undefined ? thresholdRatio : undefined,
        headroomTokens,
        retainRatio: undefined,
        retainTokens,
        maxCompressedTokens,
        errors,
    };
}
export function draftMatchesSnapshot(draft, snapshot) {
    const parsed = parseDraft(draft);
    if (Object.keys(parsed.errors).length > 0)
        return false;
    const effective = readEffective(snapshot);
    const ratioText = parseFinite(draft.retainRatio);
    const tokenText = draft.retainTokens.trim();
    const tokenValue = tokenText.length === 0 ? undefined : parseWholeNumber(draft.retainTokens, 0);
    const ratioMatches = ratioText === effective.retainRatio;
    const tokensMatch = tokenText.length === 0
        ? effective.retainTokens === undefined
        : tokenValue === effective.retainTokens;
    return parsed.thresholdRatio === effective.thresholdRatio
        && parsed.headroomTokens === effective.headroomTokens
        && parsed.maxCompressedTokens === effective.maxCompressedTokens
        && draft.debugPersistFork === effective.debugPersistFork
        && draft.retainMode === effective.retainMode
        && ratioMatches
        && tokensMatch
        && samePresetCoverage(draft.coveredPresets, effective.coveredPresets);
}
export function buildOps(draft, parsed, snapshot) {
    const lockedRetention = retentionLock(snapshot);
    if (lockedRetention !== undefined && lockedRetention !== draft.retainMode)
        return [];
    if (parsed.thresholdRatio === undefined
        || parsed.headroomTokens === undefined
        || parsed.maxCompressedTokens === undefined
        || (draft.retainMode === 'ratio' ? parsed.retainRatio === undefined : parsed.retainTokens === undefined))
        return [];
    const effective = readEffective(snapshot);
    const value = snapshot.value ?? {};
    const user = snapshot.user;
    const ops = [];
    if (parsed.thresholdRatio !== effective.thresholdRatio) {
        ops.push({ op: 'set', path: ['thresholdRatio'], value: parsed.thresholdRatio });
    }
    if (parsed.headroomTokens !== effective.headroomTokens) {
        ops.push({ op: 'set', path: ['headroomTokens'], value: parsed.headroomTokens });
    }
    if (parsed.maxCompressedTokens !== effective.maxCompressedTokens) {
        ops.push({ op: 'set', path: ['maxCompressedTokens'], value: parsed.maxCompressedTokens });
    }
    if (draft.debugPersistFork !== effective.debugPersistFork) {
        ops.push({ op: 'set', path: ['debugPersistFork'], value: draft.debugPersistFork });
    }
    if (!samePresetCoverage(draft.coveredPresets, effective.coveredPresets)) {
        ops.push({
            op: 'set',
            path: ['coveredPresets'],
            value: [...new Set(draft.coveredPresets)].sort(),
        });
    }
    if (draft.retainMode === 'tokens') {
        if (value.retainRatio !== undefined || hasOwn(user, 'retainRatio')) {
            ops.push({ op: 'unset', path: ['retainRatio'] });
        }
        if (parsed.retainTokens !== effective.retainTokens) {
            ops.push({ op: 'set', path: ['retainTokens'], value: parsed.retainTokens });
        }
    }
    else {
        if (value.retainTokens !== undefined || hasOwn(user, 'retainTokens')) {
            ops.push({ op: 'unset', path: ['retainTokens'] });
        }
        if (parsed.retainRatio !== effective.retainRatio) {
            ops.push({ op: 'set', path: ['retainRatio'], value: parsed.retainRatio });
        }
    }
    return ops;
}
//# sourceMappingURL=model.js.map