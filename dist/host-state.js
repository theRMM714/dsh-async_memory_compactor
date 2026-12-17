import { Context } from '@deepseek-ai/cordis';
import { DEFAULT_COVERED_PRESETS } from './presets.js';
const hostStates = new WeakMap();
const coverageListeners = new Set();
/** Publish the root compactor's live config for preset-scoped instances. */
export function publishHostState(root, owner, config, coveredPresets) {
    hostStates.set(root, { owner, config, coveredPresets });
    notifyCoverage();
}
export function readHostConfig(ctx) {
    return hostStates.get(ctx[Context.root])?.config;
}
export function clearHostConfig(root, owner) {
    if (hostStates.get(root)?.owner !== owner)
        return;
    hostStates.delete(root);
    notifyCoverage();
}
export function getCoveredPresets(ctx) {
    return hostStates.get(ctx[Context.root])?.coveredPresets ?? DEFAULT_COVERED_PRESETS;
}
export function subscribeCoverage(listener) {
    coverageListeners.add(listener);
    return () => { coverageListeners.delete(listener); };
}
export function publishCoveredPresets(root, owner, coveredPresets) {
    const current = hostStates.get(root);
    if (current?.owner !== owner)
        return;
    hostStates.set(root, { ...current, coveredPresets });
    notifyCoverage();
}
function notifyCoverage() {
    for (const listener of [...coverageListeners])
        listener();
}
//# sourceMappingURL=host-state.js.map