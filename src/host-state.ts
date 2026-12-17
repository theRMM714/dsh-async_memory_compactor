import { Context } from '@deepseek-ai/cordis'
import type { ConfigSource } from './config.js'
import { DEFAULT_COVERED_PRESETS } from './presets.js'

interface HostState {
  readonly owner: object
  readonly config: ConfigSource
  readonly coveredPresets: readonly string[]
}

const hostStates = new WeakMap<Context, HostState>()
const coverageListeners = new Set<() => void>()

/** Publish the root compactor's live config for preset-scoped instances. */
export function publishHostState(
  root: Context,
  owner: object,
  config: ConfigSource,
  coveredPresets: readonly string[],
): void {
  hostStates.set(root, { owner, config, coveredPresets })
  notifyCoverage()
}

export function readHostConfig(ctx: Context): ConfigSource | undefined {
  return hostStates.get(ctx[Context.root])?.config
}

export function clearHostConfig(root: Context, owner: object): void {
  if (hostStates.get(root)?.owner !== owner) return
  hostStates.delete(root)
  notifyCoverage()
}

export function getCoveredPresets(ctx: Context): readonly string[] {
  return hostStates.get(ctx[Context.root])?.coveredPresets ?? DEFAULT_COVERED_PRESETS
}

export function subscribeCoverage(listener: () => void): () => void {
  coverageListeners.add(listener)
  return () => { coverageListeners.delete(listener) }
}

export function publishCoveredPresets(root: Context, owner: object, coveredPresets: readonly string[]): void {
  const current = hostStates.get(root)
  if (current?.owner !== owner) return
  hostStates.set(root, { ...current, coveredPresets })
  notifyCoverage()
}

function notifyCoverage(): void {
  for (const listener of [...coverageListeners]) listener()
}
