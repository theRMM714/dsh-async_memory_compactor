import { useCallback, useEffect, useId, useMemo, useState, useSyncExternalStore } from 'react'
import {
  ALL_UNSET_OPS,
  CONFIG_KEYS,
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
} from './model'
import type { ConfigForm, ConfigFormSnapshot, Draft } from './model'
import { loadPresetOptions } from './presets'
import type { AgentPresetRemote, PresetOption } from './presets'

const SETTINGS_NS = 'settings.asyncMemoryCompactor'
const SECTION_ID = 'async-memory-compactor'
const CONFIG_ENTRY = 'async-memory-compactor'

type TranslationVars = Record<string, string | number>
type Translate = (key: string, vars?: TranslationVars) => string
type Dictionary = Record<string, string>

const en: Dictionary = {
  nav: 'Async memory compaction',
  title: 'Async memory compaction',
  intro: 'Compact older history in the background so long tasks can keep going. These settings apply to the host compactor and every covered agent preset.',
  previewLabel: 'Current draft',
  previewThreshold: 'Trigger ratio',
  previewRetain: 'Retained tail',
  previewBudget: 'Checkpoint limit',
  previewTokens: '{value} tokens',
  autoGroup: 'Automatic compaction',
  thresholdLabel: 'Trigger ratio (0–1)',
  thresholdHint: 'Start background compaction when context reaches this fraction of the model window.',
  headroomLabel: 'Extra headroom',
  headroomHint: 'Tokens kept free beyond the output reserve. Large values disable automatic compaction for small windows.',
  keepGroup: 'Retention and budget',
  retainLabel: 'Retained tail',
  retainModeLabel: 'Retention mode',
  retainRatioOption: 'Ratio',
  retainTokensOption: 'Fixed tokens',
  retainRatioLabel: 'Retained ratio (0–1)',
  retainRatioHint: 'Keep this fraction of the usable window (W − O).',
  retainTokensLabel: 'Retained tokens',
  retainTokensHint: 'Keep this many tokens at the end of the conversation.',
  tokenPlaceholder: 'e.g. 8192',
  budgetLabel: 'Checkpoint limit',
  budgetHint: 'Maximum estimated tokens in the compacted checkpoint message.',
  debugGroup: 'Debugging',
  debugLabel: 'Persist memory child sessions',
  debugHint: 'Writes the full inherited child log to disk. Debug children are hidden from lists and cannot be removed from the current UI. Use only while investigating.',
  costNote: 'Compaction adds model requests and sends the compacted prefix to the current provider.',
  save: 'Save',
  saving: 'Saving…',
  discard: 'Discard',
  reset: 'Restore defaults',
  saved: 'Saved',
  defaultsRestored: 'Defaults restored',
  saveFailed: 'The settings could not be saved. They may be overridden by another configuration layer; try again or review the profile configuration.',
  resetPending: 'Save to remove this plugin\'s stored overrides and restore inherited defaults.',
  conflict: 'Settings changed elsewhere. Discard your edits to load the latest values.',
  loading: 'Loading settings…',
  unavailable: 'These settings are not available because the plugin is not loaded.',
  readOnly: 'These settings are read-only in this deployment.',
  invalidThreshold: 'Enter a number greater than 0 and at most 1.',
  invalidHeadroom: 'Enter a whole number of 0 or more.',
  invalidRetentionRatio: 'Enter a number from 0 up to but not including 1.',
  invalidRetentionTokens: 'Enter a whole number of 0 or more.',
  invalidBudget: 'Enter a whole number greater than 0.',
  retentionConflict: 'The stored config sets both a ratio and a fixed token count. Choose one mode and save.',
  retentionLockedRatio: 'A lower configuration layer sets the retained ratio; this page cannot switch to fixed tokens.',
  retentionLockedTokens: 'A lower configuration layer sets fixed retained tokens; this page cannot switch to ratio.',
  tokens: 'tokens',
  coverageGroup: 'Covered presets',
  coverageHint: 'Choose which presets use asynchronous memory compaction. Unselected presets keep DSH’s original compaction; the host compactor always stays enabled. Saving a changed selection switches the backend in place and may cancel in-progress compaction.',
  coverageLoading: 'Loading presets…',
  coverageLoadFailed: 'Could not load the preset list.',
  coverageRetry: 'Retry',
  coverageEmpty: 'No agent presets are available.',
  coverageBroken: 'This preset is currently unavailable.',
  coverageUnsupported: 'This plugin version is not wired into this preset.',
  coverageMissing: 'The saved selection also contains unavailable presets: {ids}',
  coverageRemoveMissing: 'Remove unavailable entries',
}

const zh: Dictionary = {
  nav: '异步记忆压缩',
  title: '异步记忆压缩',
  intro: '在后台整理旧上下文，让长任务持续运行。这些设置作用于 Host 压缩器和所有已覆盖的 Agent 预设。',
  previewLabel: '当前草稿',
  previewThreshold: '触发比例',
  previewRetain: '保留尾部',
  previewBudget: '检查点上限',
  previewTokens: '{value} tokens',
  autoGroup: '自动压缩',
  thresholdLabel: '触发比例（0–1）',
  thresholdHint: '上下文达到模型窗口的这一比例时开始后台整理。',
  headroomLabel: '额外余量',
  headroomHint: '在输出预留之外再保留的 token 数。对较小窗口设置过大时，自动压缩不会启用。',
  keepGroup: '保留与预算',
  retainLabel: '保留尾部',
  retainModeLabel: '保留方式',
  retainRatioOption: '按比例',
  retainTokensOption: '固定 token',
  retainRatioLabel: '保留比例（0–1）',
  retainRatioHint: '保留可用窗口（W − O）的这一比例。',
  retainTokensLabel: '保留 token 数',
  retainTokensHint: '在对话末尾保留固定数量的 token。',
  tokenPlaceholder: '例如 8192',
  budgetLabel: '检查点上限',
  budgetHint: '压缩后的 checkpoint 消息允许的最大估算 token 数。',
  debugGroup: '调试',
  debugLabel: '落盘记忆子会话',
  debugHint: '将完整继承日志写入磁盘。调试子会话不会出现在列表中，当前界面也无法删除；仅建议排查时临时开启。',
  costNote: '每次压缩都会增加模型请求，并把被压缩的前缀发送给当前模型服务商。',
  save: '保存',
  saving: '保存中…',
  discard: '放弃修改',
  reset: '恢复默认值',
  saved: '已保存',
  defaultsRestored: '已恢复默认值',
  saveFailed: '保存失败。设置可能被更高的配置层覆盖；请重试或检查 profile 配置。',
  resetPending: '保存后将移除本插件的已保存覆盖并恢复继承的默认值。',
  conflict: '设置已在别处更新。请放弃修改以载入最新值。',
  loading: '正在读取设置…',
  unavailable: '插件当前未加载，无法读取这些设置。',
  readOnly: '当前部署的设置为只读。',
  invalidThreshold: '请输入大于 0 且不超过 1 的数字。',
  invalidHeadroom: '请输入大于等于 0 的整数。',
  invalidRetentionRatio: '请输入大于等于 0 且小于 1 的数字。',
  invalidRetentionTokens: '请输入大于等于 0 的整数。',
  invalidBudget: '请输入大于 0 的整数。',
  retentionConflict: '当前配置同时包含按比例和固定 token 两种保留方式，请选择一种后保存。',
  retentionLockedRatio: '保留比例由下层配置提供，当前页面无法切换到固定 token。',
  retentionLockedTokens: '固定 token 的保留方式由下层配置提供，当前页面无法切换到按比例。',
  tokens: 'tokens',
  coverageGroup: '覆盖的预设',
  coverageHint: '选择哪些预设使用异步记忆压缩。未选中的预设沿用 DSH 原有压缩；Host 压缩器始终启用。保存后覆盖变化会立即切换后端，进行中的压缩可能被取消。',
  coverageLoading: '正在读取预设列表…',
  coverageLoadFailed: '无法读取预设列表。',
  coverageRetry: '重试',
  coverageEmpty: '当前没有可用的 Agent 预设。',
  coverageBroken: '此预设当前不可用。',
  coverageUnsupported: '当前插件版本未接入此预设。',
  coverageMissing: '已保存的选择还包含当前不可用的预设：{ids}',
  coverageRemoveMissing: '移除不可用项',
}

const DICTIONARIES: Record<string, Dictionary> = {
  en,
  zh,
  ja: en,
  es: en,
  fr: en,
  de: en,
  ru: en,
  pt: en,
}

type Notice = { kind: 'success' | 'error'; key: string }
type PresetListState =
  | { status: 'loading' | 'error'; options: [] }
  | { status: 'ready'; options: PresetOption[] }

function useConfigForm(form: ConfigForm): ConfigFormSnapshot {
  const subscribe = useCallback((listener: () => void) => form.subscribe(listener), [form])
  const getSnapshot = useCallback(() => form.getSnapshot(), [form])
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

interface SectionProps {
  t?: Translate
}

interface SettingsIconProps {
  size: number
  active: boolean
}

function SettingsIcon({ size, active }: SettingsIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      style={{ color: active ? 'var(--dsw-alias-brand-primary)' : 'currentColor' }}
    >
      <rect x="2" y="3" width="12" height="2" rx="1" fill="currentColor" opacity="0.45" />
      <rect x="4" y="7" width="8" height="2" rx="1" fill="currentColor" />
      <rect x="2" y="11" width="12" height="2" rx="1" fill="currentColor" opacity="0.45" />
    </svg>
  )
}

const CSS = `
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
`

function CompactionSettings({ form, t, remote }: { form: ConfigForm; t: Translate; remote: AgentPresetRemote }) {
  const snapshot = useConfigForm(form)
  const prefix = `amc-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const [draft, setDraft] = useState<Draft | null>(() => (
    snapshot.status === 'ready' ? createDraft(snapshot) : null
  ))
  const [conflicted, setConflicted] = useState(false)
  const [saving, setSaving] = useState(false)
  const [resetPending, setResetPending] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [presetState, setPresetState] = useState<PresetListState>({ status: 'loading', options: [] })
  const [presetReload, setPresetReload] = useState(0)

  useEffect(() => {
    let cancelled = false
    setPresetState({ status: 'loading', options: [] })
    void loadPresetOptions(remote)
      .then((options) => {
        if (!cancelled) setPresetState({ status: 'ready', options })
      })
      .catch(() => {
        if (!cancelled) setPresetState({ status: 'error', options: [] })
      })
    return () => { cancelled = true }
  }, [remote, presetReload])

  useEffect(() => {
    if (snapshot.status !== 'ready') return
    if (draft === null) {
      setDraft(createDraft(snapshot))
      setConflicted(false)
      return
    }
    if (snapshot.revision === draft.baseRevision || saving) return
    if (resetPending) {
      setConflicted(true)
      return
    }
    if (!conflicted && draftMatchesSnapshot(draft, snapshot)) {
      setDraft(createDraft(snapshot))
      setConflicted(false)
    } else {
      setConflicted(true)
    }
  }, [snapshot, draft, saving, conflicted, resetPending])

  const parsed = useMemo(() => draft === null ? null : parseDraft(draft), [draft])
  const effective = useMemo(() => snapshot.status === 'ready' ? readEffective(snapshot) : null, [snapshot])
  const ops = useMemo(
    () => draft === null || parsed === null || snapshot.status !== 'ready' ? [] : buildOps(draft, parsed, snapshot),
    [draft, parsed, snapshot],
  )
  const pendingOps = resetPending ? ALL_UNSET_OPS : ops
  const retentionLocked = snapshot.status === 'ready' ? retentionLock(snapshot) : undefined
  const hasErrors = parsed !== null && Object.keys(parsed.errors).length > 0
  const hasOverrides = snapshot.status === 'ready'
    && CONFIG_KEYS.some(key => hasOwn(snapshot.user, key))
  const dirty = snapshot.status === 'ready'
    && draft !== null
    && !draftMatchesSnapshot(draft, snapshot)
  const canSave = snapshot.status === 'ready'
    && snapshot.writable
    && draft !== null
    && parsed !== null
    && !hasErrors
    && !conflicted
    && !saving
    && pendingOps.length > 0
  const canDiscard = snapshot.status === 'ready'
    && draft !== null
    && !saving
    && (dirty || hasErrors || conflicted || resetPending)
  const canReset = snapshot.status === 'ready'
    && snapshot.writable
    && !saving
    && !conflicted
    && !hasErrors
    && ops.length === 0
    && !dirty
    && hasOverrides
    && !resetPending

  const edit = (patch: Partial<Draft>) => {
    if (draft === null || saving || resetPending) return
    setDraft({ ...draft, ...patch })
    setNotice(null)
  }

  const save = async () => {
    if (!canSave || draft === null) return
    const wasReset = resetPending
    setSaving(true)
    setNotice(null)
    try {
      const ok = await form.mutate(pendingOps, draft.baseRevision)
      const latest = form.getSnapshot()
      if (ok) {
        setResetPending(false)
        setNotice({ kind: 'success', key: wasReset ? 'defaultsRestored' : 'saved' })
        setConflicted(false)
        if (latest.status === 'ready') setDraft(createDraft(latest))
      } else {
        setNotice({ kind: 'error', key: 'saveFailed' })
        if (latest.status === 'ready' && latest.revision !== draft.baseRevision) setConflicted(true)
      }
    } catch {
      setNotice({ kind: 'error', key: 'saveFailed' })
    } finally {
      setSaving(false)
    }
  }

  const beginReset = () => {
    if (!canReset || snapshot.status !== 'ready') return
    setResetPending(true)
    setDraft(createResetDraft(snapshot))
    setNotice(null)
  }

  const discard = () => {
    if (!canDiscard) return
    setDraft(createDraft(snapshot))
    setResetPending(false)
    setConflicted(false)
    setNotice(null)
  }

  const thresholdError = parsed?.errors.threshold
  const headroomError = parsed?.errors.headroom
  const retainError = parsed?.errors.retain
  const budgetError = parsed?.errors.budget
  const hasBothRetentions = snapshot.status === 'ready'
    && typeof snapshot.value?.retainRatio === 'number'
    && typeof snapshot.value?.retainTokens === 'number'
  const notWritable = !snapshot.writable
  const busy = saving || resetPending
  const disabled = notWritable || busy
  const noticeView: { kind: 'success' | 'error' | 'info'; key: string } | null = conflicted
    ? { kind: 'error', key: 'conflict' }
    : notice ?? (resetPending ? { kind: 'info', key: 'resetPending' } : null)

  const previewThreshold = parsed?.thresholdRatio !== undefined ? formatPercent(parsed.thresholdRatio) : '—'
  const previewRetention = draft === null
    ? '—'
    : draft.retainMode === 'ratio'
      ? (parsed?.retainRatio !== undefined ? formatPercent(parsed.retainRatio) : '—')
      : (parsed?.retainTokens !== undefined ? t('previewTokens', { value: formatCount(parsed.retainTokens) }) : '—')
  const previewBudget = parsed?.maxCompressedTokens !== undefined
    ? t('previewTokens', { value: formatCount(parsed.maxCompressedTokens) })
    : '—'

  const coverageIds = draft?.coveredPresets ?? []
  const coverageOptions = presetState.status === 'ready' ? presetState.options : []
  const knownCoverageIds = new Set(coverageOptions.map(option => option.id))
  const missingCoverage = presetState.status === 'ready'
    ? coverageIds.filter(id => !knownCoverageIds.has(id))
    : []
  const setPresetCovered = (id: string, checked: boolean): void => {
    const next = new Set(coverageIds)
    if (checked) next.add(id)
    else next.delete(id)
    edit({ coveredPresets: [...next] })
  }
  const removeMissingCoverage = (): void => {
    const missing = new Set(missingCoverage)
    edit({ coveredPresets: coverageIds.filter(id => !missing.has(id)) })
  }

  const describedBy = (hintId: string, errorId?: string, extraId?: string): string => (
    [hintId, errorId, extraId].filter(Boolean).join(' ')
  )

  return (
    <section className="amc-page" aria-labelledby={`${prefix}-title`}>
      <style>{CSS}</style>
      <header className="amc-head">
        <h2 className="amc-title" id={`${prefix}-title`}>{t('title')}</h2>
        <p className="amc-intro">{t('intro')}</p>
      </header>
      {snapshot.status !== 'ready' || draft === null ? (
        <p className="amc-status" role="status">
          {t(snapshot.status === 'loading' ? 'loading' : 'unavailable')}
        </p>
      ) : (
        <>
          <div className="amc-preview" role="group" aria-label={t('previewLabel')}>
            <span className="amc-previewLabel">{t('previewLabel')}</span>
            <div className="amc-metrics">
              <div className="amc-metric">
                <span className="amc-metricLabel">{t('previewThreshold')}</span>
                <span className="amc-metricValue">{previewThreshold}</span>
              </div>
              <div className="amc-metric">
                <span className="amc-metricLabel">{t('previewRetain')}</span>
                <span className="amc-metricValue">{previewRetention}</span>
              </div>
              <div className="amc-metric">
                <span className="amc-metricLabel">{t('previewBudget')}</span>
                <span className="amc-metricValue">{previewBudget}</span>
              </div>
            </div>
          </div>
          {snapshot.writable ? null : <p className="amc-readonly" role="status">{t('readOnly')}</p>}
          <form
            className="amc-form"
            aria-busy={saving}
            onSubmit={(event) => {
              event.preventDefault()
              void save()
            }}
          >
            <section className="amc-group" aria-labelledby={`${prefix}-coverage-title`}>
              <h3 className="amc-groupTitle" id={`${prefix}-coverage-title`}>{t('coverageGroup')}</h3>
              <p className="amc-hint" id={`${prefix}-coverage-hint`}>{t('coverageHint')}</p>
              {presetState.status === 'loading' ? (
                <p className="amc-note amc-coverageState" role="status">{t('coverageLoading')}</p>
              ) : presetState.status === 'error' ? (
                <p className="amc-coverageError" role="alert">
                  <span>{t('coverageLoadFailed')}</span>
                  <button
                    type="button"
                    className="amc-linkButton"
                    onClick={() => setPresetReload(value => value + 1)}
                    disabled={disabled}
                  >
                    {t('coverageRetry')}
                  </button>
                </p>
              ) : coverageOptions.length === 0 ? (
                <p className="amc-note amc-coverageState">{t('coverageEmpty')}</p>
              ) : (
                <div
                  className="amc-presetList"
                  role="group"
                  aria-labelledby={`${prefix}-coverage-title`}
                  aria-describedby={`${prefix}-coverage-hint`}
                >
                  {coverageOptions.map((option) => {
                    const checked = coverageIds.includes(option.id)
                    const optionDisabled = disabled || (option.problem !== undefined && !checked)
                    return (
                      <label key={option.id} className="amc-presetOption">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={optionDisabled}
                          onChange={(event) => setPresetCovered(option.id, event.target.checked)}
                        />
                        <span className="amc-presetText">
                          <span className="amc-presetNameRow">
                            <span className="amc-presetName">{option.label}</span>
                            {option.label === option.id ? null : (
                              <span className="amc-presetId">{option.id}</span>
                            )}
                          </span>
                          {option.description === undefined ? null : (
                            <span className="amc-presetDescription">{option.description}</span>
                          )}
                          {option.problem === undefined ? null : (
                            <span className="amc-presetProblem">
                              {t(option.problem === 'broken' ? 'coverageBroken' : 'coverageUnsupported')}
                            </span>
                          )}
                        </span>
                      </label>
                    )
                  })}
                </div>
              )}
              {missingCoverage.length === 0 ? null : (
                <p className="amc-presetMissing" role="note">
                  <span>{t('coverageMissing', { ids: missingCoverage.join(', ') })}</span>
                  <button
                    type="button"
                    className="amc-linkButton"
                    onClick={removeMissingCoverage}
                    disabled={disabled}
                  >
                    {t('coverageRemoveMissing')}
                  </button>
                </p>
              )}
            </section>
            <section className="amc-group" aria-labelledby={`${prefix}-auto-title`}>
              <h3 className="amc-groupTitle" id={`${prefix}-auto-title`}>{t('autoGroup')}</h3>
              <div className="amc-fields">
                <div className="amc-row">
                  <div className="amc-rowMain">
                    <label className="amc-label" htmlFor={`${prefix}-threshold`}>{t('thresholdLabel')}</label>
                    <p className="amc-hint" id={`${prefix}-threshold-hint`}>{t('thresholdHint')}</p>
                  </div>
                  <div className="amc-control">
                    <div className={[
                      'amc-input',
                      thresholdError === undefined ? undefined : 'amc-input--invalid',
                      disabled ? 'amc-input--disabled' : undefined,
                    ].filter(Boolean).join(' ')}>
                      <input
                        id={`${prefix}-threshold`}
                        type="text"
                        inputMode="decimal"
                        autoComplete="off"
                        spellCheck={false}
                        value={draft.thresholdRatio}
                        disabled={notWritable}
                        readOnly={busy}
                        aria-invalid={thresholdError !== undefined}
                        aria-describedby={describedBy(
                          `${prefix}-threshold-hint`,
                          thresholdError === undefined ? undefined : `${prefix}-threshold-error`,
                        )}
                        onChange={(event) => edit({ thresholdRatio: event.target.value })}
                      />
                    </div>
                    {thresholdError === undefined ? null : (
                      <p className="amc-error" id={`${prefix}-threshold-error`} role="alert">{t(thresholdError)}</p>
                    )}
                  </div>
                </div>
                <div className="amc-row">
                  <div className="amc-rowMain">
                    <label className="amc-label" htmlFor={`${prefix}-headroom`}>{t('headroomLabel')}</label>
                    <p className="amc-hint" id={`${prefix}-headroom-hint`}>{t('headroomHint')}</p>
                  </div>
                  <div className="amc-control">
                    <div className={[
                      'amc-input',
                      headroomError === undefined ? undefined : 'amc-input--invalid',
                      disabled ? 'amc-input--disabled' : undefined,
                    ].filter(Boolean).join(' ')}>
                      <input
                        id={`${prefix}-headroom`}
                        type="text"
                        inputMode="numeric"
                        autoComplete="off"
                        spellCheck={false}
                        value={draft.headroomTokens}
                        disabled={notWritable}
                        readOnly={busy}
                        aria-invalid={headroomError !== undefined}
                        aria-describedby={describedBy(
                          `${prefix}-headroom-hint`,
                          headroomError === undefined ? undefined : `${prefix}-headroom-error`,
                        )}
                        onChange={(event) => edit({ headroomTokens: event.target.value })}
                      />
                      <span className="amc-suffix" aria-hidden="true">{t('tokens')}</span>
                    </div>
                    {headroomError === undefined ? null : (
                      <p className="amc-error" id={`${prefix}-headroom-error`} role="alert">{t(headroomError)}</p>
                    )}
                  </div>
                </div>
              </div>
            </section>

            <section className="amc-group" aria-labelledby={`${prefix}-keep-title`}>
              <h3 className="amc-groupTitle" id={`${prefix}-keep-title`}>{t('keepGroup')}</h3>
              <div className="amc-fields">
                <div className="amc-row">
                  <div className="amc-rowMain">
                    <span className="amc-label" id={`${prefix}-retain-label`}>{t('retainLabel')}</span>
                    <p className="amc-hint" id={`${prefix}-retain-hint`}>
                      {retentionLocked === 'ratio'
                        ? t('retentionLockedRatio')
                        : retentionLocked === 'tokens'
                          ? t('retentionLockedTokens')
                          : draft.retainMode === 'ratio' ? t('retainRatioHint') : t('retainTokensHint')}
                    </p>
                  </div>
                  <div className="amc-control">
                    <div className="amc-segment" role="radiogroup" aria-label={t('retainModeLabel')}>
                      {(['ratio', 'tokens'] as const).map(mode => (
                        <label
                          key={mode}
                          className={[
                            'amc-segmentOption',
                            draft.retainMode === mode ? 'amc-segmentOption--active' : undefined,
                          ].filter(Boolean).join(' ')}
                        >
                          <input
                            type="radio"
                            name={`${prefix}-retain-mode`}
                            value={mode}
                            checked={draft.retainMode === mode}
                            disabled={disabled || (retentionLocked !== undefined && retentionLocked !== mode)}
                            onChange={() => edit({ retainMode: mode })}
                          />
                          <span>{t(mode === 'ratio' ? 'retainRatioOption' : 'retainTokensOption')}</span>
                        </label>
                      ))}
                    </div>
                    <label className="amc-srOnly" htmlFor={`${prefix}-retain-value`}>
                      {draft.retainMode === 'ratio' ? t('retainRatioLabel') : t('retainTokensLabel')}
                    </label>
                    <div className={[
                      'amc-input',
                      retainError === undefined && !hasBothRetentions ? undefined : 'amc-input--invalid',
                      disabled ? 'amc-input--disabled' : undefined,
                    ].filter(Boolean).join(' ')}>
                      <input
                        id={`${prefix}-retain-value`}
                        type="text"
                        inputMode={draft.retainMode === 'ratio' ? 'decimal' : 'numeric'}
                        autoComplete="off"
                        spellCheck={false}
                        value={draft.retainMode === 'ratio' ? draft.retainRatio : draft.retainTokens}
                        placeholder={draft.retainMode === 'tokens' ? t('tokenPlaceholder') : undefined}
                        disabled={notWritable}
                        readOnly={busy}
                        aria-invalid={retainError !== undefined || hasBothRetentions}
                        aria-describedby={describedBy(
                          `${prefix}-retain-hint`,
                          retainError === undefined ? undefined : `${prefix}-retain-error`,
                          hasBothRetentions ? `${prefix}-retention-conflict` : undefined,
                        )}
                        onChange={(event) => edit(draft.retainMode === 'ratio'
                          ? { retainRatio: event.target.value }
                          : { retainTokens: event.target.value })}
                      />
                      {draft.retainMode === 'tokens' ? (
                        <span className="amc-suffix" aria-hidden="true">{t('tokens')}</span>
                      ) : null}
                    </div>
                    {retainError === undefined ? null : (
                      <p className="amc-error" id={`${prefix}-retain-error`} role="alert">{t(retainError)}</p>
                    )}
                    {hasBothRetentions ? (
                      <p className="amc-error" id={`${prefix}-retention-conflict`} role="alert">
                        {t('retentionConflict')}
                      </p>
                    ) : null}
                  </div>
                </div>
                <div className="amc-row">
                  <div className="amc-rowMain">
                    <label className="amc-label" htmlFor={`${prefix}-budget`}>{t('budgetLabel')}</label>
                    <p className="amc-hint" id={`${prefix}-budget-hint`}>{t('budgetHint')}</p>
                  </div>
                  <div className="amc-control">
                    <div className={[
                      'amc-input',
                      budgetError === undefined ? undefined : 'amc-input--invalid',
                      disabled ? 'amc-input--disabled' : undefined,
                    ].filter(Boolean).join(' ')}>
                      <input
                        id={`${prefix}-budget`}
                        type="text"
                        inputMode="numeric"
                        autoComplete="off"
                        spellCheck={false}
                        value={draft.maxCompressedTokens}
                        disabled={notWritable}
                        readOnly={busy}
                        aria-invalid={budgetError !== undefined}
                        aria-describedby={describedBy(
                          `${prefix}-budget-hint`,
                          budgetError === undefined ? undefined : `${prefix}-budget-error`,
                        )}
                        onChange={(event) => edit({ maxCompressedTokens: event.target.value })}
                      />
                      <span className="amc-suffix" aria-hidden="true">{t('tokens')}</span>
                    </div>
                    {budgetError === undefined ? null : (
                      <p className="amc-error" id={`${prefix}-budget-error`} role="alert">{t(budgetError)}</p>
                    )}
                  </div>
                </div>
              </div>
            </section>

            <section className="amc-group" aria-labelledby={`${prefix}-debug-title`}>
              <h3 className="amc-groupTitle" id={`${prefix}-debug-title`}>{t('debugGroup')}</h3>
              <div className="amc-fields">
                <div className="amc-row">
                  <div className="amc-rowMain">
                    <span className="amc-label" id={`${prefix}-debug-label`}>{t('debugLabel')}</span>
                    <p className="amc-hint" id={`${prefix}-debug-hint`}>{t('debugHint')}</p>
                  </div>
                  <div className="amc-control">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={draft.debugPersistFork}
                      aria-labelledby={`${prefix}-debug-label`}
                      aria-describedby={`${prefix}-debug-hint`}
                      className={[
                        'amc-switch',
                        draft.debugPersistFork ? 'amc-switch--on' : undefined,
                      ].filter(Boolean).join(' ')}
                      disabled={disabled}
                      onClick={() => edit({ debugPersistFork: !draft.debugPersistFork })}
                    >
                      <span className="amc-thumb" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            </section>

            <p className="amc-note">{t('costNote')}</p>

            <div className="amc-footer">
              <div
                className={[
                  'amc-status',
                  noticeView === null ? undefined : `amc-status--${noticeView.kind}`,
                ].filter(Boolean).join(' ')}
                role={noticeView?.kind === 'error' ? 'alert' : 'status'}
              >
                {noticeView === null ? '' : t(noticeView.key)}
              </div>
              <div className="amc-actions">
                <button type="button" className="amc-button amc-button--quiet" aria-disabled={!canReset} onClick={beginReset}>
                  {t('reset')}
                </button>
                <button type="button" className="amc-button amc-button--outline" aria-disabled={!canDiscard} onClick={discard}>
                  {t('discard')}
                </button>
                <button type="submit" className="amc-button amc-button--primary" aria-disabled={!canSave}>
                  {saving ? t('saving') : t('save')}
                </button>
              </div>
            </div>
          </form>
        </>
      )}
    </section>
  )
}

interface LocaleService {
  register(namespace: string, dictionaries: Record<string, Dictionary>): () => void
  bind(namespace: string): Translate
}

interface SlotDisposer {
  (): void
}

interface SlotsService {
  inject(key: string, callback: () => SlotDisposer): () => void
  register(options: Record<string, unknown>, component: unknown): SlotDisposer
}

interface ConfigFormsService {
  get<T>(entryId: string): T
  whileServed(namespaces: readonly string[], register: () => SlotDisposer): () => void
}

interface ClientContext {
  effect(callback: () => (() => void) | void, label?: string): void
  locale: LocaleService
  slots: SlotsService
  configForms: ConfigFormsService
  remote: { agentPresets: AgentPresetRemote }
}

export const inject = ['slots', 'locale', 'configForms', 'remote', 'remote.agentPresets']

export function apply(ctx: ClientContext): void {
  const t = ctx.locale.bind(SETTINGS_NS)
  const remote = ctx.remote.agentPresets
  ctx.effect(
    () => ctx.locale.register(SETTINGS_NS, DICTIONARIES),
    'async-memory-compactor settings: locale',
  )
  ctx.effect(() => ctx.configForms.whileServed([CONFIG_ENTRY], () => {
    const form = ctx.configForms.get<ConfigForm>(CONFIG_ENTRY)
    const Page = (props: SectionProps) => (
      <CompactionSettings form={form} t={props.t ?? t} remote={remote} />
    )
    const disposeSection = ctx.slots.inject('settings.section', () => ctx.slots.register({
      name: 'settings.section',
      id: SECTION_ID,
      order: 30,
      label: () => t('nav'),
      locale: SETTINGS_NS,
    }, Page))
    const disposeIcon = ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
      name: 'settings.section.icon',
      id: SECTION_ID,
      order: 30,
    }, SettingsIcon))
    return () => {
      disposeSection()
      disposeIcon()
    }
  }), 'async-memory-compactor settings: page')
}
