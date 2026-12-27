import type {} from '@deepseek-ai/dsh-llm/types'

declare module '@deepseek-ai/dsh-llm/types' {
  interface MessageSourceMap {
    'async-memory-compactor': {
      kind: 'async-memory-compactor'
    }
  }
}

export interface AsyncMemoryCompactorConfig {
  thresholdRatio?: number
  headroomTokens?: number
  retainRatio?: number
  retainTokens?: number
  maxCompressedTokens?: number
  debugPersistFork?: boolean
  coveredPresets?: readonly string[]
}

export interface ResolvedConfig {
  readonly thresholdRatio: number
  readonly headroomTokens: number
  readonly retainRatio: number | undefined
  readonly retainTokens: number | undefined
  readonly maxCompressedTokens: number
  readonly debugPersistFork: boolean
  readonly coveredPresets: readonly string[]
}
