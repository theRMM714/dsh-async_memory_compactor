// src/presets.ts
var DEFAULT_COVERED_PRESETS = Object.freeze([
  "standard",
  "ptc",
  "cordis"
]);

// src/client/model.ts
var DEFAULTS = {
  thresholdRatio: 0.5,
  headroomTokens: 65536,
  retainRatio: 0.1,
  maxCompressedTokens: 1e4,
  debugPersistFork: false,
  coveredPresets: DEFAULT_COVERED_PRESETS
};
var CONFIG_KEYS = [
  "thresholdRatio",
  "headroomTokens",
  "retainRatio",
  "retainTokens",
  "maxCompressedTokens",
  "debugPersistFork",
  "coveredPresets"
];
var ALL_UNSET_OPS = CONFIG_KEYS.map((key) => ({ op: "unset", path: [key] }));
function hasOwn(object, key) {
  return object !== void 0 && Object.prototype.hasOwnProperty.call(object, key);
}
function finiteNumber(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}
function booleanValue(value, fallback) {
  return typeof value === "boolean" ? value : fallback;
}
function formatPercent(ratio) {
  return `${Math.round(ratio * 1e4) / 100}%`;
}
function formatCount(value) {
  return value.toLocaleString();
}
function readEffective(snapshot) {
  const value = snapshot.value ?? {};
  const tokens = typeof value.retainTokens === "number" ? value.retainTokens : void 0;
  const covered = Array.isArray(value.coveredPresets) && value.coveredPresets.every((id) => typeof id === "string" && /^[a-z0-9][a-z0-9-]*$/.test(id)) ? [...new Set(value.coveredPresets)] : void 0;
  return {
    thresholdRatio: finiteNumber(value.thresholdRatio, DEFAULTS.thresholdRatio),
    headroomTokens: finiteNumber(value.headroomTokens, DEFAULTS.headroomTokens),
    retainMode: tokens === void 0 ? "ratio" : "tokens",
    retainRatio: finiteNumber(value.retainRatio, DEFAULTS.retainRatio),
    retainTokens: tokens,
    maxCompressedTokens: finiteNumber(value.maxCompressedTokens, DEFAULTS.maxCompressedTokens),
    debugPersistFork: booleanValue(value.debugPersistFork, DEFAULTS.debugPersistFork),
    coveredPresets: covered ?? DEFAULTS.coveredPresets
  };
}
function samePresetCoverage(a, b) {
  const left = new Set(a);
  const right = new Set(b);
  if (left.size !== right.size) return false;
  for (const id of left) if (!right.has(id)) return false;
  return true;
}
function retentionLock(snapshot) {
  const base = snapshot.base ?? {};
  const hasRatio = typeof base.retainRatio === "number";
  const hasTokens = typeof base.retainTokens === "number";
  if (hasRatio && !hasTokens) return "ratio";
  if (hasTokens && !hasRatio) return "tokens";
  return void 0;
}
function createDraft(snapshot) {
  const effective = readEffective(snapshot);
  const retainMode = retentionLock(snapshot) ?? effective.retainMode;
  let retainTokens = effective.retainTokens;
  if (retainMode === "tokens" && retainTokens === void 0) {
    const baseTokens = snapshot.base?.retainTokens;
    retainTokens = typeof baseTokens === "number" ? baseTokens : void 0;
  }
  return {
    thresholdRatio: String(effective.thresholdRatio),
    headroomTokens: String(effective.headroomTokens),
    retainMode,
    retainRatio: String(effective.retainRatio),
    retainTokens: retainTokens === void 0 ? "" : String(retainTokens),
    maxCompressedTokens: String(effective.maxCompressedTokens),
    debugPersistFork: effective.debugPersistFork,
    coveredPresets: [...effective.coveredPresets],
    baseRevision: snapshot.revision
  };
}
function createResetDraft(snapshot) {
  return createDraft({ ...snapshot, value: snapshot.base });
}
function parseFinite(text) {
  const trimmed = text.trim();
  if (trimmed.length === 0) return void 0;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : void 0;
}
function parseWholeNumber(text, minimum) {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return void 0;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) && value >= minimum ? value : void 0;
}
function parseDraft(draft) {
  const thresholdRatio = parseFinite(draft.thresholdRatio);
  const headroomTokens = parseWholeNumber(draft.headroomTokens, 0);
  const maxCompressedTokens = parseWholeNumber(draft.maxCompressedTokens, 1);
  const errors = {};
  if (thresholdRatio === void 0 || thresholdRatio <= 0 || thresholdRatio > 1) errors.threshold = "invalidThreshold";
  if (headroomTokens === void 0) errors.headroom = "invalidHeadroom";
  if (maxCompressedTokens === void 0) errors.budget = "invalidBudget";
  if (draft.retainMode === "ratio") {
    const retainRatio = parseFinite(draft.retainRatio);
    if (retainRatio === void 0 || retainRatio < 0 || retainRatio >= 1) errors.retain = "invalidRetentionRatio";
    return {
      thresholdRatio: errors.threshold === void 0 ? thresholdRatio : void 0,
      headroomTokens,
      retainRatio: errors.retain === void 0 ? retainRatio : void 0,
      retainTokens: void 0,
      maxCompressedTokens,
      errors
    };
  }
  const retainTokens = parseWholeNumber(draft.retainTokens, 0);
  if (retainTokens === void 0) errors.retain = "invalidRetentionTokens";
  return {
    thresholdRatio: errors.threshold === void 0 ? thresholdRatio : void 0,
    headroomTokens,
    retainRatio: void 0,
    retainTokens,
    maxCompressedTokens,
    errors
  };
}
function draftMatchesSnapshot(draft, snapshot) {
  const parsed = parseDraft(draft);
  if (Object.keys(parsed.errors).length > 0) return false;
  const effective = readEffective(snapshot);
  const ratioText = parseFinite(draft.retainRatio);
  const tokenText = draft.retainTokens.trim();
  const tokenValue = tokenText.length === 0 ? void 0 : parseWholeNumber(draft.retainTokens, 0);
  const ratioMatches = ratioText === effective.retainRatio;
  const tokensMatch = tokenText.length === 0 ? effective.retainTokens === void 0 : tokenValue === effective.retainTokens;
  return parsed.thresholdRatio === effective.thresholdRatio && parsed.headroomTokens === effective.headroomTokens && parsed.maxCompressedTokens === effective.maxCompressedTokens && draft.debugPersistFork === effective.debugPersistFork && draft.retainMode === effective.retainMode && ratioMatches && tokensMatch && samePresetCoverage(draft.coveredPresets, effective.coveredPresets);
}
function buildOps(draft, parsed, snapshot) {
  const lockedRetention = retentionLock(snapshot);
  if (lockedRetention !== void 0 && lockedRetention !== draft.retainMode) return [];
  if (parsed.thresholdRatio === void 0 || parsed.headroomTokens === void 0 || parsed.maxCompressedTokens === void 0 || (draft.retainMode === "ratio" ? parsed.retainRatio === void 0 : parsed.retainTokens === void 0)) return [];
  const effective = readEffective(snapshot);
  const value = snapshot.value ?? {};
  const user = snapshot.user;
  const ops = [];
  if (parsed.thresholdRatio !== effective.thresholdRatio) {
    ops.push({ op: "set", path: ["thresholdRatio"], value: parsed.thresholdRatio });
  }
  if (parsed.headroomTokens !== effective.headroomTokens) {
    ops.push({ op: "set", path: ["headroomTokens"], value: parsed.headroomTokens });
  }
  if (parsed.maxCompressedTokens !== effective.maxCompressedTokens) {
    ops.push({ op: "set", path: ["maxCompressedTokens"], value: parsed.maxCompressedTokens });
  }
  if (draft.debugPersistFork !== effective.debugPersistFork) {
    ops.push({ op: "set", path: ["debugPersistFork"], value: draft.debugPersistFork });
  }
  if (!samePresetCoverage(draft.coveredPresets, effective.coveredPresets)) {
    ops.push({
      op: "set",
      path: ["coveredPresets"],
      value: [...new Set(draft.coveredPresets)].sort()
    });
  }
  if (draft.retainMode === "tokens") {
    if (value.retainRatio !== void 0 || hasOwn(user, "retainRatio")) {
      ops.push({ op: "unset", path: ["retainRatio"] });
    }
    if (parsed.retainTokens !== effective.retainTokens) {
      ops.push({ op: "set", path: ["retainTokens"], value: parsed.retainTokens });
    }
  } else {
    if (value.retainTokens !== void 0 || hasOwn(user, "retainTokens")) {
      ops.push({ op: "unset", path: ["retainTokens"] });
    }
    if (parsed.retainRatio !== effective.retainRatio) {
      ops.push({ op: "set", path: ["retainRatio"], value: parsed.retainRatio });
    }
  }
  return ops;
}
export {
  ALL_UNSET_OPS,
  CONFIG_KEYS,
  DEFAULTS,
  buildOps,
  createDraft,
  createResetDraft,
  draftMatchesSnapshot,
  formatCount,
  formatPercent,
  hasOwn,
  parseDraft,
  readEffective,
  retentionLock,
  samePresetCoverage
};
