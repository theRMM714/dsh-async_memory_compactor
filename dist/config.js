import z from '@deepseek-ai/schemastery';
import { DEFAULT_COVERED_PRESETS } from './presets.js';
/**
 * Live fields exposed to the Settings service for this entry. The two retention
 * fields intentionally have no schema defaults: one must be unset while the other is set.
 */
export const Config = z.object({
    thresholdRatio: z.number().min(Number.MIN_VALUE).max(1).default(0.5).volatile(),
    headroomTokens: z.number().step(1).min(0).default(65536).volatile(),
    retainRatio: z.number().min(0).max(1 - Number.EPSILON).volatile(),
    retainTokens: z.number().step(1).min(0).volatile(),
    maxCompressedTokens: z.number().step(1).min(1).default(10000).volatile(),
    debugPersistFork: z.boolean().default(false).volatile(),
    coveredPresets: z.array(z.string().pattern(/^[a-z0-9][a-z0-9-]*$/))
        .default([...DEFAULT_COVERED_PRESETS])
        .volatile(),
});
function readField(field) {
    if (field !== null && typeof field === 'object' && typeof field.get === 'function') {
        return field.get();
    }
    return field;
}
/** Read current values out of Loader-owned volatile fields or plain test input. */
export function readConfigSource(source = {}) {
    return {
        thresholdRatio: readField(source.thresholdRatio),
        headroomTokens: readField(source.headroomTokens),
        retainRatio: readField(source.retainRatio),
        retainTokens: readField(source.retainTokens),
        maxCompressedTokens: readField(source.maxCompressedTokens),
        debugPersistFork: readField(source.debugPersistFork),
        coveredPresets: readField(source.coveredPresets),
    };
}
function resolveCoveredPresets(value) {
    if (value === undefined)
        return DEFAULT_COVERED_PRESETS;
    if (!Array.isArray(value)) {
        throw new TypeError('async-memory-compactor: coveredPresets must be an array of preset ids');
    }
    const covered = [];
    for (const preset of value) {
        if (typeof preset !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(preset)) {
            throw new TypeError(`async-memory-compactor: invalid preset id "${String(preset)}" in coveredPresets`);
        }
        if (!covered.includes(preset))
            covered.push(preset);
    }
    return Object.freeze(covered);
}
/** Resolve defaults and reject values that can never form a useful policy. */
export function resolveConfig(input = {}) {
    const thresholdRatio = input.thresholdRatio ?? 0.5;
    const headroomTokens = input.headroomTokens ?? 65536;
    const retainRatio = input.retainRatio;
    const retainTokens = input.retainTokens;
    const maxCompressedTokens = input.maxCompressedTokens ?? 10000;
    const debugPersistFork = input.debugPersistFork ?? false;
    const coveredPresets = resolveCoveredPresets(input.coveredPresets);
    if (!Number.isFinite(thresholdRatio) || thresholdRatio <= 0 || thresholdRatio > 1) {
        throw new TypeError('async-memory-compactor: thresholdRatio must be a finite number in (0, 1]');
    }
    if (!Number.isInteger(headroomTokens) || headroomTokens < 0) {
        throw new TypeError('async-memory-compactor: headroomTokens must be a non-negative integer');
    }
    if (retainRatio !== undefined && retainTokens !== undefined) {
        throw new TypeError('async-memory-compactor: retainRatio and retainTokens are mutually exclusive');
    }
    if (retainRatio !== undefined && (!Number.isFinite(retainRatio) || retainRatio < 0 || retainRatio >= 1)) {
        throw new TypeError('async-memory-compactor: retainRatio must be a finite number in [0, 1)');
    }
    if (retainTokens !== undefined && (!Number.isInteger(retainTokens) || retainTokens < 0)) {
        throw new TypeError('async-memory-compactor: retainTokens must be a non-negative integer');
    }
    if (!Number.isInteger(maxCompressedTokens) || maxCompressedTokens <= 0) {
        throw new TypeError('async-memory-compactor: maxCompressedTokens must be a positive integer');
    }
    return {
        thresholdRatio,
        headroomTokens,
        retainRatio: retainTokens === undefined ? retainRatio ?? 0.1 : undefined,
        retainTokens,
        maxCompressedTokens,
        debugPersistFork,
        coveredPresets,
    };
}
/**
 * Resolve the policy for one routed model's context window and output reserve.
 * `O` is the effective output reservation, including an adapter default.
 */
export function resolvePolicy(config, windowTokens, outputReserveTokens) {
    const thresholdTokens = Math.floor(Math.min(windowTokens * config.thresholdRatio, windowTokens - outputReserveTokens - config.headroomTokens));
    const retainTokens = config.retainTokens
        ?? Math.floor((windowTokens - outputReserveTokens) * (config.retainRatio ?? 0));
    if (!Number.isFinite(thresholdTokens) || thresholdTokens <= 0) {
        throw new RangeError(`async-memory-compactor: no positive threshold for window ${windowTokens}, `
            + `output reserve ${outputReserveTokens}, headroom ${config.headroomTokens}`);
    }
    if (!Number.isFinite(retainTokens) || retainTokens < 0) {
        throw new RangeError('async-memory-compactor: invalid retention budget');
    }
    if (retainTokens >= thresholdTokens) {
        throw new RangeError(`async-memory-compactor: retained tail budget ${retainTokens} must be below threshold ${thresholdTokens}`);
    }
    return { thresholdTokens, retainTokens };
}
//# sourceMappingURL=config.js.map