window.__ModuleLoader__.load({
  id: "dsh-async-memory-compactor",
  factory(require) {
    "use strict";
    var module = { exports: {} };
    var exports = module.exports;
"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/client/index.tsx
var index_exports = {};
__export(index_exports, {
  apply: () => apply,
  inject: () => inject
});
module.exports = __toCommonJS(index_exports);
var import_react = require("react");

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

// src/client/presets.ts
var ROUTER_MODULE = "dsh-async-memory-compactor/router";
function supportsAsyncCompaction(document) {
  return document.content.includes(ROUTER_MODULE);
}
async function loadPresetOptions(remote) {
  const listed = await remote.list();
  if (!listed.ok) throw new Error(listed.error.message);
  return Promise.all(listed.value.presets.map(async (row) => {
    let problem = row.broken === void 0 ? void 0 : "broken";
    if (problem === void 0) {
      try {
        const document = await remote.read(row.id);
        if (!document.ok || !supportsAsyncCompaction(document.value)) problem = "unsupported";
      } catch {
        problem = "unsupported";
      }
    }
    return {
      id: row.id,
      label: row.name?.trim() || row.id,
      ...row.description === void 0 ? {} : { description: row.description },
      ...problem === void 0 ? {} : { problem }
    };
  }));
}

// src/client/index.tsx
var import_jsx_runtime = require("react/jsx-runtime");
var SETTINGS_NS = "settings.asyncMemoryCompactor";
var SECTION_ID = "async-memory-compactor";
var CONFIG_ENTRY = "async-memory-compactor";
var en = {
  nav: "Async memory compaction",
  title: "Async memory compaction",
  intro: "Compact older history in the background so long tasks can keep going. These settings apply to the host compactor and every covered agent preset.",
  previewLabel: "Current draft",
  previewThreshold: "Trigger ratio",
  previewRetain: "Retained tail",
  previewBudget: "Checkpoint limit",
  previewTokens: "{value} tokens",
  autoGroup: "Automatic compaction",
  thresholdLabel: "Trigger ratio (0\u20131)",
  thresholdHint: "Start background compaction when context reaches this fraction of the model window.",
  headroomLabel: "Extra headroom",
  headroomHint: "Tokens kept free beyond the output reserve. Large values disable automatic compaction for small windows.",
  keepGroup: "Retention and budget",
  retainLabel: "Retained tail",
  retainModeLabel: "Retention mode",
  retainRatioOption: "Ratio",
  retainTokensOption: "Fixed tokens",
  retainRatioLabel: "Retained ratio (0\u20131)",
  retainRatioHint: "Keep this fraction of the usable window (W \u2212 O).",
  retainTokensLabel: "Retained tokens",
  retainTokensHint: "Keep this many tokens at the end of the conversation.",
  tokenPlaceholder: "e.g. 8192",
  budgetLabel: "Checkpoint limit",
  budgetHint: "Maximum estimated tokens in the compacted checkpoint message.",
  debugGroup: "Debugging",
  debugLabel: "Persist memory child sessions",
  debugHint: "Writes the full inherited child log to disk. Debug children are hidden from lists and cannot be removed from the current UI. Use only while investigating.",
  costNote: "Compaction adds model requests and sends the compacted prefix to the current provider.",
  save: "Save",
  saving: "Saving\u2026",
  discard: "Discard",
  reset: "Restore defaults",
  saved: "Saved",
  defaultsRestored: "Defaults restored",
  saveFailed: "The settings could not be saved. They may be overridden by another configuration layer; try again or review the profile configuration.",
  resetPending: "Save to remove this plugin's stored overrides and restore inherited defaults.",
  conflict: "Settings changed elsewhere. Discard your edits to load the latest values.",
  loading: "Loading settings\u2026",
  unavailable: "These settings are not available because the plugin is not loaded.",
  readOnly: "These settings are read-only in this deployment.",
  invalidThreshold: "Enter a number greater than 0 and at most 1.",
  invalidHeadroom: "Enter a whole number of 0 or more.",
  invalidRetentionRatio: "Enter a number from 0 up to but not including 1.",
  invalidRetentionTokens: "Enter a whole number of 0 or more.",
  invalidBudget: "Enter a whole number greater than 0.",
  retentionConflict: "The stored config sets both a ratio and a fixed token count. Choose one mode and save.",
  retentionLockedRatio: "A lower configuration layer sets the retained ratio; this page cannot switch to fixed tokens.",
  retentionLockedTokens: "A lower configuration layer sets fixed retained tokens; this page cannot switch to ratio.",
  tokens: "tokens",
  coverageGroup: "Covered presets",
  coverageHint: "Choose which presets use asynchronous memory compaction. Unselected presets keep DSH\u2019s original compaction; the host compactor always stays enabled. Saving a changed selection switches the backend in place and may cancel in-progress compaction.",
  coverageLoading: "Loading presets\u2026",
  coverageLoadFailed: "Could not load the preset list.",
  coverageRetry: "Retry",
  coverageEmpty: "No agent presets are available.",
  coverageBroken: "This preset is currently unavailable.",
  coverageUnsupported: "This plugin version is not wired into this preset.",
  coverageMissing: "The saved selection also contains unavailable presets: {ids}",
  coverageRemoveMissing: "Remove unavailable entries"
};
var zh = {
  nav: "\u5F02\u6B65\u8BB0\u5FC6\u538B\u7F29",
  title: "\u5F02\u6B65\u8BB0\u5FC6\u538B\u7F29",
  intro: "\u5728\u540E\u53F0\u6574\u7406\u65E7\u4E0A\u4E0B\u6587\uFF0C\u8BA9\u957F\u4EFB\u52A1\u6301\u7EED\u8FD0\u884C\u3002\u8FD9\u4E9B\u8BBE\u7F6E\u4F5C\u7528\u4E8E Host \u538B\u7F29\u5668\u548C\u6240\u6709\u5DF2\u8986\u76D6\u7684 Agent \u9884\u8BBE\u3002",
  previewLabel: "\u5F53\u524D\u8349\u7A3F",
  previewThreshold: "\u89E6\u53D1\u6BD4\u4F8B",
  previewRetain: "\u4FDD\u7559\u5C3E\u90E8",
  previewBudget: "\u68C0\u67E5\u70B9\u4E0A\u9650",
  previewTokens: "{value} tokens",
  autoGroup: "\u81EA\u52A8\u538B\u7F29",
  thresholdLabel: "\u89E6\u53D1\u6BD4\u4F8B\uFF080\u20131\uFF09",
  thresholdHint: "\u4E0A\u4E0B\u6587\u8FBE\u5230\u6A21\u578B\u7A97\u53E3\u7684\u8FD9\u4E00\u6BD4\u4F8B\u65F6\u5F00\u59CB\u540E\u53F0\u6574\u7406\u3002",
  headroomLabel: "\u989D\u5916\u4F59\u91CF",
  headroomHint: "\u5728\u8F93\u51FA\u9884\u7559\u4E4B\u5916\u518D\u4FDD\u7559\u7684 token \u6570\u3002\u5BF9\u8F83\u5C0F\u7A97\u53E3\u8BBE\u7F6E\u8FC7\u5927\u65F6\uFF0C\u81EA\u52A8\u538B\u7F29\u4E0D\u4F1A\u542F\u7528\u3002",
  keepGroup: "\u4FDD\u7559\u4E0E\u9884\u7B97",
  retainLabel: "\u4FDD\u7559\u5C3E\u90E8",
  retainModeLabel: "\u4FDD\u7559\u65B9\u5F0F",
  retainRatioOption: "\u6309\u6BD4\u4F8B",
  retainTokensOption: "\u56FA\u5B9A token",
  retainRatioLabel: "\u4FDD\u7559\u6BD4\u4F8B\uFF080\u20131\uFF09",
  retainRatioHint: "\u4FDD\u7559\u53EF\u7528\u7A97\u53E3\uFF08W \u2212 O\uFF09\u7684\u8FD9\u4E00\u6BD4\u4F8B\u3002",
  retainTokensLabel: "\u4FDD\u7559 token \u6570",
  retainTokensHint: "\u5728\u5BF9\u8BDD\u672B\u5C3E\u4FDD\u7559\u56FA\u5B9A\u6570\u91CF\u7684 token\u3002",
  tokenPlaceholder: "\u4F8B\u5982 8192",
  budgetLabel: "\u68C0\u67E5\u70B9\u4E0A\u9650",
  budgetHint: "\u538B\u7F29\u540E\u7684 checkpoint \u6D88\u606F\u5141\u8BB8\u7684\u6700\u5927\u4F30\u7B97 token \u6570\u3002",
  debugGroup: "\u8C03\u8BD5",
  debugLabel: "\u843D\u76D8\u8BB0\u5FC6\u5B50\u4F1A\u8BDD",
  debugHint: "\u5C06\u5B8C\u6574\u7EE7\u627F\u65E5\u5FD7\u5199\u5165\u78C1\u76D8\u3002\u8C03\u8BD5\u5B50\u4F1A\u8BDD\u4E0D\u4F1A\u51FA\u73B0\u5728\u5217\u8868\u4E2D\uFF0C\u5F53\u524D\u754C\u9762\u4E5F\u65E0\u6CD5\u5220\u9664\uFF1B\u4EC5\u5EFA\u8BAE\u6392\u67E5\u65F6\u4E34\u65F6\u5F00\u542F\u3002",
  costNote: "\u6BCF\u6B21\u538B\u7F29\u90FD\u4F1A\u589E\u52A0\u6A21\u578B\u8BF7\u6C42\uFF0C\u5E76\u628A\u88AB\u538B\u7F29\u7684\u524D\u7F00\u53D1\u9001\u7ED9\u5F53\u524D\u6A21\u578B\u670D\u52A1\u5546\u3002",
  save: "\u4FDD\u5B58",
  saving: "\u4FDD\u5B58\u4E2D\u2026",
  discard: "\u653E\u5F03\u4FEE\u6539",
  reset: "\u6062\u590D\u9ED8\u8BA4\u503C",
  saved: "\u5DF2\u4FDD\u5B58",
  defaultsRestored: "\u5DF2\u6062\u590D\u9ED8\u8BA4\u503C",
  saveFailed: "\u4FDD\u5B58\u5931\u8D25\u3002\u8BBE\u7F6E\u53EF\u80FD\u88AB\u66F4\u9AD8\u7684\u914D\u7F6E\u5C42\u8986\u76D6\uFF1B\u8BF7\u91CD\u8BD5\u6216\u68C0\u67E5 profile \u914D\u7F6E\u3002",
  resetPending: "\u4FDD\u5B58\u540E\u5C06\u79FB\u9664\u672C\u63D2\u4EF6\u7684\u5DF2\u4FDD\u5B58\u8986\u76D6\u5E76\u6062\u590D\u7EE7\u627F\u7684\u9ED8\u8BA4\u503C\u3002",
  conflict: "\u8BBE\u7F6E\u5DF2\u5728\u522B\u5904\u66F4\u65B0\u3002\u8BF7\u653E\u5F03\u4FEE\u6539\u4EE5\u8F7D\u5165\u6700\u65B0\u503C\u3002",
  loading: "\u6B63\u5728\u8BFB\u53D6\u8BBE\u7F6E\u2026",
  unavailable: "\u63D2\u4EF6\u5F53\u524D\u672A\u52A0\u8F7D\uFF0C\u65E0\u6CD5\u8BFB\u53D6\u8FD9\u4E9B\u8BBE\u7F6E\u3002",
  readOnly: "\u5F53\u524D\u90E8\u7F72\u7684\u8BBE\u7F6E\u4E3A\u53EA\u8BFB\u3002",
  invalidThreshold: "\u8BF7\u8F93\u5165\u5927\u4E8E 0 \u4E14\u4E0D\u8D85\u8FC7 1 \u7684\u6570\u5B57\u3002",
  invalidHeadroom: "\u8BF7\u8F93\u5165\u5927\u4E8E\u7B49\u4E8E 0 \u7684\u6574\u6570\u3002",
  invalidRetentionRatio: "\u8BF7\u8F93\u5165\u5927\u4E8E\u7B49\u4E8E 0 \u4E14\u5C0F\u4E8E 1 \u7684\u6570\u5B57\u3002",
  invalidRetentionTokens: "\u8BF7\u8F93\u5165\u5927\u4E8E\u7B49\u4E8E 0 \u7684\u6574\u6570\u3002",
  invalidBudget: "\u8BF7\u8F93\u5165\u5927\u4E8E 0 \u7684\u6574\u6570\u3002",
  retentionConflict: "\u5F53\u524D\u914D\u7F6E\u540C\u65F6\u5305\u542B\u6309\u6BD4\u4F8B\u548C\u56FA\u5B9A token \u4E24\u79CD\u4FDD\u7559\u65B9\u5F0F\uFF0C\u8BF7\u9009\u62E9\u4E00\u79CD\u540E\u4FDD\u5B58\u3002",
  retentionLockedRatio: "\u4FDD\u7559\u6BD4\u4F8B\u7531\u4E0B\u5C42\u914D\u7F6E\u63D0\u4F9B\uFF0C\u5F53\u524D\u9875\u9762\u65E0\u6CD5\u5207\u6362\u5230\u56FA\u5B9A token\u3002",
  retentionLockedTokens: "\u56FA\u5B9A token \u7684\u4FDD\u7559\u65B9\u5F0F\u7531\u4E0B\u5C42\u914D\u7F6E\u63D0\u4F9B\uFF0C\u5F53\u524D\u9875\u9762\u65E0\u6CD5\u5207\u6362\u5230\u6309\u6BD4\u4F8B\u3002",
  tokens: "tokens",
  coverageGroup: "\u8986\u76D6\u7684\u9884\u8BBE",
  coverageHint: "\u9009\u62E9\u54EA\u4E9B\u9884\u8BBE\u4F7F\u7528\u5F02\u6B65\u8BB0\u5FC6\u538B\u7F29\u3002\u672A\u9009\u4E2D\u7684\u9884\u8BBE\u6CBF\u7528 DSH \u539F\u6709\u538B\u7F29\uFF1BHost \u538B\u7F29\u5668\u59CB\u7EC8\u542F\u7528\u3002\u4FDD\u5B58\u540E\u8986\u76D6\u53D8\u5316\u4F1A\u7ACB\u5373\u5207\u6362\u540E\u7AEF\uFF0C\u8FDB\u884C\u4E2D\u7684\u538B\u7F29\u53EF\u80FD\u88AB\u53D6\u6D88\u3002",
  coverageLoading: "\u6B63\u5728\u8BFB\u53D6\u9884\u8BBE\u5217\u8868\u2026",
  coverageLoadFailed: "\u65E0\u6CD5\u8BFB\u53D6\u9884\u8BBE\u5217\u8868\u3002",
  coverageRetry: "\u91CD\u8BD5",
  coverageEmpty: "\u5F53\u524D\u6CA1\u6709\u53EF\u7528\u7684 Agent \u9884\u8BBE\u3002",
  coverageBroken: "\u6B64\u9884\u8BBE\u5F53\u524D\u4E0D\u53EF\u7528\u3002",
  coverageUnsupported: "\u5F53\u524D\u63D2\u4EF6\u7248\u672C\u672A\u63A5\u5165\u6B64\u9884\u8BBE\u3002",
  coverageMissing: "\u5DF2\u4FDD\u5B58\u7684\u9009\u62E9\u8FD8\u5305\u542B\u5F53\u524D\u4E0D\u53EF\u7528\u7684\u9884\u8BBE\uFF1A{ids}",
  coverageRemoveMissing: "\u79FB\u9664\u4E0D\u53EF\u7528\u9879"
};
var DICTIONARIES = {
  en,
  zh,
  ja: en,
  es: en,
  fr: en,
  de: en,
  ru: en,
  pt: en
};
function useConfigForm(form) {
  const subscribe = (0, import_react.useCallback)((listener) => form.subscribe(listener), [form]);
  const getSnapshot = (0, import_react.useCallback)(() => form.getSnapshot(), [form]);
  return (0, import_react.useSyncExternalStore)(subscribe, getSnapshot, getSnapshot);
}
function SettingsIcon({ size, active }) {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 16 16",
      fill: "none",
      "aria-hidden": "true",
      style: { color: active ? "var(--dsw-alias-brand-primary)" : "currentColor" },
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("rect", { x: "2", y: "3", width: "12", height: "2", rx: "1", fill: "currentColor", opacity: "0.45" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("rect", { x: "4", y: "7", width: "8", height: "2", rx: "1", fill: "currentColor" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("rect", { x: "2", y: "11", width: "12", height: "2", rx: "1", fill: "currentColor", opacity: "0.45" })
      ]
    }
  );
}
var CSS = `
.amc-page {
  display: flex;
  flex-direction: column;
  gap: 24px;
  max-width: 720px;
  min-width: 0;
  color: var(--dsw-alias-label-primary);
}
.amc-head { display: flex; flex-direction: column; gap: 8px; }
.amc-title { margin: 0; font-size: 16px; font-weight: 500; line-height: 24px; }
.amc-intro { margin: 0; max-width: 68ch; color: var(--dsw-alias-label-secondary); font-size: 14px; line-height: 22px; }
.amc-preview {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-left: 2px solid var(--dsw-alias-brand-primary);
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-bg-layer-1);
}
.amc-previewLabel { color: var(--dsw-alias-label-secondary); font-size: 12px; font-weight: 500; line-height: 18px; }
.amc-metrics { display: flex; flex-wrap: wrap; gap: 12px 24px; }
.amc-metric { display: flex; flex-direction: column; gap: 2px; min-width: 88px; }
.amc-metricLabel { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.amc-metricValue { color: var(--dsw-alias-label-primary); font-size: 14px; font-weight: 500; line-height: 22px; font-variant-numeric: tabular-nums; }
.amc-form { display: flex; flex-direction: column; gap: 24px; min-width: 0; }
.amc-group { display: flex; flex-direction: column; min-width: 0; }
.amc-groupTitle { margin: 0 0 8px; color: var(--dsw-alias-label-primary); font-size: 13px; font-weight: 600; line-height: 20px; }
.amc-fields { display: flex; flex-direction: column; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.amc-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(160px, 200px);
  align-items: start;
  gap: 8px 24px;
  padding: 16px 0;
  border-bottom: 0.5px solid var(--dsw-alias-border-l2);
}
.amc-rowMain { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.amc-label { color: var(--dsw-alias-label-primary); font-size: 13px; font-weight: 500; line-height: 20px; }
.amc-hint { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.amc-control { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; width: 100%; min-width: 0; }
.amc-input {
  display: flex;
  align-items: center;
  gap: 6px;
  box-sizing: border-box;
  width: 100%;
  height: 34px;
  padding: 0 10px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-base);
  transition: border-color .12s;
}
.amc-input:focus-within { border-color: var(--dsw-alias-brand-primary); outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 1px; }
.amc-input input {
  flex: 1 1 auto;
  min-width: 0;
  width: 100%;
  height: 100%;
  padding: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
  line-height: 20px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.amc-input input::placeholder { color: var(--dsw-alias-label-secondary); opacity: 1; }
.amc-input--invalid { border-color: var(--dsw-alias-state-error-primary); }
.amc-input--disabled { opacity: .65; }
.amc-suffix { flex: none; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.amc-error { margin: 0; color: var(--dsw-alias-label-primary); font-size: 12px; line-height: 18px; text-align: right; }
.amc-error::before { content: ''; display: inline-block; width: 6px; height: 6px; margin-right: 6px; border-radius: 50%; background: var(--dsw-alias-state-error-primary); vertical-align: 2px; }
.amc-segment {
  display: inline-flex;
  gap: 4px;
  align-self: flex-end;
  padding: 2px;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-2);
}
.amc-segmentOption {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 5px 10px;
  border: 1px solid transparent;
  border-radius: var(--dsw-radius-sm);
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  font-weight: 500;
  line-height: 18px;
  cursor: pointer;
  user-select: none;
  transition: background-color .12s, border-color .12s, color .12s;
}
.amc-segmentOption input {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: 0;
  opacity: 0;
}
.amc-segmentOption--active { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); }
.amc-segmentOption:has(input:disabled) { opacity: .65; }
.amc-segmentOption:has(input:focus-visible) { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 2px; }
.amc-switch {
  position: relative;
  flex: none;
  box-sizing: border-box;
  width: 40px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: var(--dsw-alias-label-secondary);
  cursor: pointer;
  transition: background-color .12s;
}
.amc-switch--on { background: var(--dsw-alias-brand-primary); }
.amc-thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--dsw-alias-bg-base);
  transition: transform .12s;
}
.amc-switch--on .amc-thumb { transform: translateX(16px); }
.amc-switch:disabled { opacity: .55; cursor: default; }
.amc-note { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.amc-coverageState { margin: 8px 0 0; }
.amc-coverageError { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin: 8px 0 0; color: var(--dsw-alias-label-primary); font-size: 12px; font-weight: 500; line-height: 18px; }
.amc-coverageError::before { content: ''; flex: none; display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-state-error-primary); }
.amc-presetList { display: flex; flex-direction: column; margin-top: 8px; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.amc-presetOption { display: flex; align-items: flex-start; gap: 10px; padding: 12px 0; border-bottom: 0.5px solid var(--dsw-alias-border-l2); cursor: pointer; }
.amc-presetOption input { flex: none; box-sizing: border-box; width: 16px; height: 16px; margin: 2px 0 0; accent-color: var(--dsw-alias-brand-primary); cursor: inherit; }
.amc-presetOption:has(input:disabled) { opacity: .62; cursor: default; }
.amc-presetText { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.amc-presetNameRow { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; min-width: 0; }
.amc-presetName { color: var(--dsw-alias-label-primary); font-size: 13px; font-weight: 500; line-height: 20px; }
.amc-presetId { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.amc-presetDescription, .amc-presetProblem { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.amc-presetMissing { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; margin: 8px 0 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.amc-linkButton { padding: 0; border: 0; background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; font-weight: 500; line-height: 18px; text-decoration: underline; text-underline-offset: 2px; cursor: pointer; }
.amc-linkButton:disabled { opacity: .45; cursor: default; }
.amc-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-top: 16px;
  border-top: 0.5px solid var(--dsw-alias-border-l2);
}
.amc-status { flex: 1 1 200px; min-height: 18px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.amc-status--error { color: var(--dsw-alias-label-primary); font-weight: 500; }
.amc-status--error::before { content: ''; display: inline-block; width: 6px; height: 6px; margin-right: 6px; border-radius: 50%; background: var(--dsw-alias-state-error-primary); vertical-align: 2px; }
.amc-status--success { color: var(--dsw-alias-label-primary); font-weight: 500; }
.amc-actions { display: flex; flex: 0 0 auto; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; margin-left: auto; }
.amc-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  height: 34px;
  padding: 0 12px;
  border: 0.5px solid transparent;
  border-radius: var(--dsw-radius-md);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
  cursor: pointer;
  transition: background-color .12s, border-color .12s;
}
.amc-button--quiet { color: var(--dsw-alias-label-secondary); }
.amc-button--outline { border-color: var(--dsw-alias-border-l2); }
.amc-button--primary { border-color: var(--dsw-alias-label-primary); background: var(--dsw-alias-label-primary); color: var(--dsw-alias-bg-base); }
.amc-button:disabled, .amc-button[aria-disabled='true'] { opacity: .45; cursor: default; }
.amc-readonly { margin: 0; padding: 12px 16px; border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.amc-srOnly { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0; }
.amc-segmentOption:hover:not(:has(input:disabled)) { color: var(--dsw-alias-label-primary); }
.amc-page button:focus-visible, .amc-page input:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 2px; }
.amc-input input:focus-visible { outline: 0; }
@media (hover: hover) {
  .amc-button--quiet:hover:not(:disabled):not([aria-disabled='true']), .amc-button--outline:hover:not(:disabled):not([aria-disabled='true']) { background: var(--dsw-alias-bg-layer-2); }
  .amc-button--primary:hover:not(:disabled):not([aria-disabled='true']) { opacity: .9; }
  .amc-switch:hover:not(:disabled) { filter: brightness(1.05); }
}
@media (max-width: 560px) {
  .amc-row { grid-template-columns: minmax(0, 1fr); gap: 8px; }
  .amc-control { align-items: flex-start; }
  .amc-input { max-width: 240px; }
  .amc-error { text-align: left; }
  .amc-segment { align-self: flex-start; }
  .amc-actions { width: 100%; justify-content: flex-start; }
}
@media (prefers-reduced-motion: reduce) {
  .amc-input, .amc-switch, .amc-thumb, .amc-segmentOption, .amc-button { transition: none; }
}
`;
function CompactionSettings({ form, t, remote }) {
  const snapshot = useConfigForm(form);
  const prefix = `amc-${(0, import_react.useId)().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [draft, setDraft] = (0, import_react.useState)(() => snapshot.status === "ready" ? createDraft(snapshot) : null);
  const [conflicted, setConflicted] = (0, import_react.useState)(false);
  const [saving, setSaving] = (0, import_react.useState)(false);
  const [resetPending, setResetPending] = (0, import_react.useState)(false);
  const [notice, setNotice] = (0, import_react.useState)(null);
  const [presetState, setPresetState] = (0, import_react.useState)({ status: "loading", options: [] });
  const [presetReload, setPresetReload] = (0, import_react.useState)(0);
  (0, import_react.useEffect)(() => {
    let cancelled = false;
    setPresetState({ status: "loading", options: [] });
    void loadPresetOptions(remote).then((options) => {
      if (!cancelled) setPresetState({ status: "ready", options });
    }).catch(() => {
      if (!cancelled) setPresetState({ status: "error", options: [] });
    });
    return () => {
      cancelled = true;
    };
  }, [remote, presetReload]);
  (0, import_react.useEffect)(() => {
    if (snapshot.status !== "ready") return;
    if (draft === null) {
      setDraft(createDraft(snapshot));
      setConflicted(false);
      return;
    }
    if (snapshot.revision === draft.baseRevision || saving) return;
    if (resetPending) {
      setConflicted(true);
      return;
    }
    if (!conflicted && draftMatchesSnapshot(draft, snapshot)) {
      setDraft(createDraft(snapshot));
      setConflicted(false);
    } else {
      setConflicted(true);
    }
  }, [snapshot, draft, saving, conflicted, resetPending]);
  const parsed = (0, import_react.useMemo)(() => draft === null ? null : parseDraft(draft), [draft]);
  const effective = (0, import_react.useMemo)(() => snapshot.status === "ready" ? readEffective(snapshot) : null, [snapshot]);
  const ops = (0, import_react.useMemo)(
    () => draft === null || parsed === null || snapshot.status !== "ready" ? [] : buildOps(draft, parsed, snapshot),
    [draft, parsed, snapshot]
  );
  const pendingOps = resetPending ? ALL_UNSET_OPS : ops;
  const retentionLocked = snapshot.status === "ready" ? retentionLock(snapshot) : void 0;
  const hasErrors = parsed !== null && Object.keys(parsed.errors).length > 0;
  const hasOverrides = snapshot.status === "ready" && CONFIG_KEYS.some((key) => hasOwn(snapshot.user, key));
  const dirty = snapshot.status === "ready" && draft !== null && !draftMatchesSnapshot(draft, snapshot);
  const canSave = snapshot.status === "ready" && snapshot.writable && draft !== null && parsed !== null && !hasErrors && !conflicted && !saving && pendingOps.length > 0;
  const canDiscard = snapshot.status === "ready" && draft !== null && !saving && (dirty || hasErrors || conflicted || resetPending);
  const canReset = snapshot.status === "ready" && snapshot.writable && !saving && !conflicted && !hasErrors && ops.length === 0 && !dirty && hasOverrides && !resetPending;
  const edit = (patch) => {
    if (draft === null || saving || resetPending) return;
    setDraft({ ...draft, ...patch });
    setNotice(null);
  };
  const save = async () => {
    if (!canSave || draft === null) return;
    const wasReset = resetPending;
    setSaving(true);
    setNotice(null);
    try {
      const ok = await form.mutate(pendingOps, draft.baseRevision);
      const latest = form.getSnapshot();
      if (ok) {
        setResetPending(false);
        setNotice({ kind: "success", key: wasReset ? "defaultsRestored" : "saved" });
        setConflicted(false);
        if (latest.status === "ready") setDraft(createDraft(latest));
      } else {
        setNotice({ kind: "error", key: "saveFailed" });
        if (latest.status === "ready" && latest.revision !== draft.baseRevision) setConflicted(true);
      }
    } catch {
      setNotice({ kind: "error", key: "saveFailed" });
    } finally {
      setSaving(false);
    }
  };
  const beginReset = () => {
    if (!canReset || snapshot.status !== "ready") return;
    setResetPending(true);
    setDraft(createResetDraft(snapshot));
    setNotice(null);
  };
  const discard = () => {
    if (!canDiscard) return;
    setDraft(createDraft(snapshot));
    setResetPending(false);
    setConflicted(false);
    setNotice(null);
  };
  const thresholdError = parsed?.errors.threshold;
  const headroomError = parsed?.errors.headroom;
  const retainError = parsed?.errors.retain;
  const budgetError = parsed?.errors.budget;
  const hasBothRetentions = snapshot.status === "ready" && typeof snapshot.value?.retainRatio === "number" && typeof snapshot.value?.retainTokens === "number";
  const notWritable = !snapshot.writable;
  const busy = saving || resetPending;
  const disabled = notWritable || busy;
  const noticeView = conflicted ? { kind: "error", key: "conflict" } : notice ?? (resetPending ? { kind: "info", key: "resetPending" } : null);
  const previewThreshold = parsed?.thresholdRatio !== void 0 ? formatPercent(parsed.thresholdRatio) : "\u2014";
  const previewRetention = draft === null ? "\u2014" : draft.retainMode === "ratio" ? parsed?.retainRatio !== void 0 ? formatPercent(parsed.retainRatio) : "\u2014" : parsed?.retainTokens !== void 0 ? t("previewTokens", { value: formatCount(parsed.retainTokens) }) : "\u2014";
  const previewBudget = parsed?.maxCompressedTokens !== void 0 ? t("previewTokens", { value: formatCount(parsed.maxCompressedTokens) }) : "\u2014";
  const coverageIds = draft?.coveredPresets ?? [];
  const coverageOptions = presetState.status === "ready" ? presetState.options : [];
  const knownCoverageIds = new Set(coverageOptions.map((option) => option.id));
  const missingCoverage = presetState.status === "ready" ? coverageIds.filter((id) => !knownCoverageIds.has(id)) : [];
  const setPresetCovered = (id, checked) => {
    const next = new Set(coverageIds);
    if (checked) next.add(id);
    else next.delete(id);
    edit({ coveredPresets: [...next] });
  };
  const removeMissingCoverage = () => {
    const missing = new Set(missingCoverage);
    edit({ coveredPresets: coverageIds.filter((id) => !missing.has(id)) });
  };
  const describedBy = (hintId, errorId, extraId) => [hintId, errorId, extraId].filter(Boolean).join(" ");
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "amc-page", "aria-labelledby": `${prefix}-title`, children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("style", { children: CSS }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("header", { className: "amc-head", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", { className: "amc-title", id: `${prefix}-title`, children: t("title") }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "amc-intro", children: t("intro") })
    ] }),
    snapshot.status !== "ready" || draft === null ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "amc-status", role: "status", children: t(snapshot.status === "loading" ? "loading" : "unavailable") }) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "amc-preview", role: "group", "aria-label": t("previewLabel"), children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "amc-previewLabel", children: t("previewLabel") }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "amc-metrics", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "amc-metric", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "amc-metricLabel", children: t("previewThreshold") }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "amc-metricValue", children: previewThreshold })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "amc-metric", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "amc-metricLabel", children: t("previewRetain") }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "amc-metricValue", children: previewRetention })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "amc-metric", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "amc-metricLabel", children: t("previewBudget") }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "amc-metricValue", children: previewBudget })
          ] })
        ] })
      ] }),
      snapshot.writable ? null : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "amc-readonly", role: "status", children: t("readOnly") }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
        "form",
        {
          className: "amc-form",
          "aria-busy": saving,
          onSubmit: (event) => {
            event.preventDefault();
            void save();
          },
          children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "amc-group", "aria-labelledby": `${prefix}-coverage-title`, children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { className: "amc-groupTitle", id: `${prefix}-coverage-title`, children: t("coverageGroup") }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "amc-hint", id: `${prefix}-coverage-hint`, children: t("coverageHint") }),
              presetState.status === "loading" ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "amc-note amc-coverageState", role: "status", children: t("coverageLoading") }) : presetState.status === "error" ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", { className: "amc-coverageError", role: "alert", children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: t("coverageLoadFailed") }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                  "button",
                  {
                    type: "button",
                    className: "amc-linkButton",
                    onClick: () => setPresetReload((value) => value + 1),
                    disabled,
                    children: t("coverageRetry")
                  }
                )
              ] }) : coverageOptions.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "amc-note amc-coverageState", children: t("coverageEmpty") }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                "div",
                {
                  className: "amc-presetList",
                  role: "group",
                  "aria-labelledby": `${prefix}-coverage-title`,
                  "aria-describedby": `${prefix}-coverage-hint`,
                  children: coverageOptions.map((option) => {
                    const checked = coverageIds.includes(option.id);
                    const optionDisabled = disabled || option.problem !== void 0 && !checked;
                    return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { className: "amc-presetOption", children: [
                      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                        "input",
                        {
                          type: "checkbox",
                          checked,
                          disabled: optionDisabled,
                          onChange: (event) => setPresetCovered(option.id, event.target.checked)
                        }
                      ),
                      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "amc-presetText", children: [
                        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "amc-presetNameRow", children: [
                          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "amc-presetName", children: option.label }),
                          option.label === option.id ? null : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "amc-presetId", children: option.id })
                        ] }),
                        option.description === void 0 ? null : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "amc-presetDescription", children: option.description }),
                        option.problem === void 0 ? null : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "amc-presetProblem", children: t(option.problem === "broken" ? "coverageBroken" : "coverageUnsupported") })
                      ] })
                    ] }, option.id);
                  })
                }
              ),
              missingCoverage.length === 0 ? null : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", { className: "amc-presetMissing", role: "note", children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: t("coverageMissing", { ids: missingCoverage.join(", ") }) }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                  "button",
                  {
                    type: "button",
                    className: "amc-linkButton",
                    onClick: removeMissingCoverage,
                    disabled,
                    children: t("coverageRemoveMissing")
                  }
                )
              ] })
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "amc-group", "aria-labelledby": `${prefix}-auto-title`, children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { className: "amc-groupTitle", id: `${prefix}-auto-title`, children: t("autoGroup") }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "amc-fields", children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "amc-row", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "amc-rowMain", children: [
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { className: "amc-label", htmlFor: `${prefix}-threshold`, children: t("thresholdLabel") }),
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "amc-hint", id: `${prefix}-threshold-hint`, children: t("thresholdHint") })
                  ] }),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "amc-control", children: [
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: [
                      "amc-input",
                      thresholdError === void 0 ? void 0 : "amc-input--invalid",
                      disabled ? "amc-input--disabled" : void 0
                    ].filter(Boolean).join(" "), children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                      "input",
                      {
                        id: `${prefix}-threshold`,
                        type: "text",
                        inputMode: "decimal",
                        autoComplete: "off",
                        spellCheck: false,
                        value: draft.thresholdRatio,
                        disabled: notWritable,
                        readOnly: busy,
                        "aria-invalid": thresholdError !== void 0,
                        "aria-describedby": describedBy(
                          `${prefix}-threshold-hint`,
                          thresholdError === void 0 ? void 0 : `${prefix}-threshold-error`
                        ),
                        onChange: (event) => edit({ thresholdRatio: event.target.value })
                      }
                    ) }),
                    thresholdError === void 0 ? null : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "amc-error", id: `${prefix}-threshold-error`, role: "alert", children: t(thresholdError) })
                  ] })
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "amc-row", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "amc-rowMain", children: [
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { className: "amc-label", htmlFor: `${prefix}-headroom`, children: t("headroomLabel") }),
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "amc-hint", id: `${prefix}-headroom-hint`, children: t("headroomHint") })
                  ] }),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "amc-control", children: [
                    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: [
                      "amc-input",
                      headroomError === void 0 ? void 0 : "amc-input--invalid",
                      disabled ? "amc-input--disabled" : void 0
                    ].filter(Boolean).join(" "), children: [
                      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                        "input",
                        {
                          id: `${prefix}-headroom`,
                          type: "text",
                          inputMode: "numeric",
                          autoComplete: "off",
                          spellCheck: false,
                          value: draft.headroomTokens,
                          disabled: notWritable,
                          readOnly: busy,
                          "aria-invalid": headroomError !== void 0,
                          "aria-describedby": describedBy(
                            `${prefix}-headroom-hint`,
                            headroomError === void 0 ? void 0 : `${prefix}-headroom-error`
                          ),
                          onChange: (event) => edit({ headroomTokens: event.target.value })
                        }
                      ),
                      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "amc-suffix", "aria-hidden": "true", children: t("tokens") })
                    ] }),
                    headroomError === void 0 ? null : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "amc-error", id: `${prefix}-headroom-error`, role: "alert", children: t(headroomError) })
                  ] })
                ] })
              ] })
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "amc-group", "aria-labelledby": `${prefix}-keep-title`, children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { className: "amc-groupTitle", id: `${prefix}-keep-title`, children: t("keepGroup") }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "amc-fields", children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "amc-row", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "amc-rowMain", children: [
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "amc-label", id: `${prefix}-retain-label`, children: t("retainLabel") }),
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "amc-hint", id: `${prefix}-retain-hint`, children: retentionLocked === "ratio" ? t("retentionLockedRatio") : retentionLocked === "tokens" ? t("retentionLockedTokens") : draft.retainMode === "ratio" ? t("retainRatioHint") : t("retainTokensHint") })
                  ] }),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "amc-control", children: [
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "amc-segment", role: "radiogroup", "aria-label": t("retainModeLabel"), children: ["ratio", "tokens"].map((mode) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
                      "label",
                      {
                        className: [
                          "amc-segmentOption",
                          draft.retainMode === mode ? "amc-segmentOption--active" : void 0
                        ].filter(Boolean).join(" "),
                        children: [
                          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                            "input",
                            {
                              type: "radio",
                              name: `${prefix}-retain-mode`,
                              value: mode,
                              checked: draft.retainMode === mode,
                              disabled: disabled || retentionLocked !== void 0 && retentionLocked !== mode,
                              onChange: () => edit({ retainMode: mode })
                            }
                          ),
                          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: t(mode === "ratio" ? "retainRatioOption" : "retainTokensOption") })
                        ]
                      },
                      mode
                    )) }),
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { className: "amc-srOnly", htmlFor: `${prefix}-retain-value`, children: draft.retainMode === "ratio" ? t("retainRatioLabel") : t("retainTokensLabel") }),
                    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: [
                      "amc-input",
                      retainError === void 0 && !hasBothRetentions ? void 0 : "amc-input--invalid",
                      disabled ? "amc-input--disabled" : void 0
                    ].filter(Boolean).join(" "), children: [
                      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                        "input",
                        {
                          id: `${prefix}-retain-value`,
                          type: "text",
                          inputMode: draft.retainMode === "ratio" ? "decimal" : "numeric",
                          autoComplete: "off",
                          spellCheck: false,
                          value: draft.retainMode === "ratio" ? draft.retainRatio : draft.retainTokens,
                          placeholder: draft.retainMode === "tokens" ? t("tokenPlaceholder") : void 0,
                          disabled: notWritable,
                          readOnly: busy,
                          "aria-invalid": retainError !== void 0 || hasBothRetentions,
                          "aria-describedby": describedBy(
                            `${prefix}-retain-hint`,
                            retainError === void 0 ? void 0 : `${prefix}-retain-error`,
                            hasBothRetentions ? `${prefix}-retention-conflict` : void 0
                          ),
                          onChange: (event) => edit(draft.retainMode === "ratio" ? { retainRatio: event.target.value } : { retainTokens: event.target.value })
                        }
                      ),
                      draft.retainMode === "tokens" ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "amc-suffix", "aria-hidden": "true", children: t("tokens") }) : null
                    ] }),
                    retainError === void 0 ? null : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "amc-error", id: `${prefix}-retain-error`, role: "alert", children: t(retainError) }),
                    hasBothRetentions ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "amc-error", id: `${prefix}-retention-conflict`, role: "alert", children: t("retentionConflict") }) : null
                  ] })
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "amc-row", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "amc-rowMain", children: [
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { className: "amc-label", htmlFor: `${prefix}-budget`, children: t("budgetLabel") }),
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "amc-hint", id: `${prefix}-budget-hint`, children: t("budgetHint") })
                  ] }),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "amc-control", children: [
                    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: [
                      "amc-input",
                      budgetError === void 0 ? void 0 : "amc-input--invalid",
                      disabled ? "amc-input--disabled" : void 0
                    ].filter(Boolean).join(" "), children: [
                      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                        "input",
                        {
                          id: `${prefix}-budget`,
                          type: "text",
                          inputMode: "numeric",
                          autoComplete: "off",
                          spellCheck: false,
                          value: draft.maxCompressedTokens,
                          disabled: notWritable,
                          readOnly: busy,
                          "aria-invalid": budgetError !== void 0,
                          "aria-describedby": describedBy(
                            `${prefix}-budget-hint`,
                            budgetError === void 0 ? void 0 : `${prefix}-budget-error`
                          ),
                          onChange: (event) => edit({ maxCompressedTokens: event.target.value })
                        }
                      ),
                      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "amc-suffix", "aria-hidden": "true", children: t("tokens") })
                    ] }),
                    budgetError === void 0 ? null : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "amc-error", id: `${prefix}-budget-error`, role: "alert", children: t(budgetError) })
                  ] })
                ] })
              ] })
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "amc-group", "aria-labelledby": `${prefix}-debug-title`, children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { className: "amc-groupTitle", id: `${prefix}-debug-title`, children: t("debugGroup") }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "amc-fields", children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "amc-row", children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "amc-rowMain", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "amc-label", id: `${prefix}-debug-label`, children: t("debugLabel") }),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "amc-hint", id: `${prefix}-debug-hint`, children: t("debugHint") })
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "amc-control", children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                  "button",
                  {
                    type: "button",
                    role: "switch",
                    "aria-checked": draft.debugPersistFork,
                    "aria-labelledby": `${prefix}-debug-label`,
                    "aria-describedby": `${prefix}-debug-hint`,
                    className: [
                      "amc-switch",
                      draft.debugPersistFork ? "amc-switch--on" : void 0
                    ].filter(Boolean).join(" "),
                    disabled,
                    onClick: () => edit({ debugPersistFork: !draft.debugPersistFork }),
                    children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "amc-thumb", "aria-hidden": "true" })
                  }
                ) })
              ] }) })
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "amc-note", children: t("costNote") }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "amc-footer", children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                "div",
                {
                  className: [
                    "amc-status",
                    noticeView === null ? void 0 : `amc-status--${noticeView.kind}`
                  ].filter(Boolean).join(" "),
                  role: noticeView?.kind === "error" ? "alert" : "status",
                  children: noticeView === null ? "" : t(noticeView.key)
                }
              ),
              /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "amc-actions", children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "amc-button amc-button--quiet", "aria-disabled": !canReset, onClick: beginReset, children: t("reset") }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "amc-button amc-button--outline", "aria-disabled": !canDiscard, onClick: discard, children: t("discard") }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "submit", className: "amc-button amc-button--primary", "aria-disabled": !canSave, children: saving ? t("saving") : t("save") })
              ] })
            ] })
          ]
        }
      )
    ] })
  ] });
}
var inject = ["slots", "locale", "configForms", "remote", "remote.agentPresets"];
function apply(ctx) {
  const t = ctx.locale.bind(SETTINGS_NS);
  const remote = ctx.remote.agentPresets;
  ctx.effect(
    () => ctx.locale.register(SETTINGS_NS, DICTIONARIES),
    "async-memory-compactor settings: locale"
  );
  ctx.effect(() => ctx.configForms.whileServed([CONFIG_ENTRY], () => {
    const form = ctx.configForms.get(CONFIG_ENTRY);
    const Page = (props) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(CompactionSettings, { form, t: props.t ?? t, remote });
    const disposeSection = ctx.slots.inject("settings.section", () => ctx.slots.register({
      name: "settings.section",
      id: SECTION_ID,
      order: 30,
      label: () => t("nav"),
      locale: SETTINGS_NS
    }, Page));
    const disposeIcon = ctx.slots.inject("settings.section.icon", () => ctx.slots.register({
      name: "settings.section.icon",
      id: SECTION_ID,
      order: 30
    }, SettingsIcon));
    return () => {
      disposeSection();
      disposeIcon();
    };
  }), "async-memory-compactor settings: page");
}

    return module.exports;
  },
});
