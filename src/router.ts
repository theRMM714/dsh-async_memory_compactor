import z from '@deepseek-ai/schemastery'
import type { Context, Fiber } from '@deepseek-ai/cordis'
import BasicCompactionEngine from '@deepseek-ai/dsh-compaction-basic'
import AsyncMemoryCompactor from './index.js'
import { getCoveredPresets, subscribeCoverage } from './host-state.js'

export const Config = z.object({
  presetId: z.string().pattern(/^[a-z0-9][a-z0-9-]*$/).required(),
})

export interface PresetRouterConfig {
  readonly presetId: string
}

type ProviderMode = 'async' | 'native'

/**
 * One compaction-group adapter for every shipped preset. Only the selected
 * provider is mounted in that preset's isolated realm; every other preset keeps
 * DSH's own compaction backend and policy.
 */
export default class PresetCompactionRouter {
  static Config = Config

  private readonly ctx: Context
  private readonly presetId: string
  private desired: ProviderMode
  private active: ProviderMode | undefined
  private child: Fiber | undefined
  private queue: Promise<void> = Promise.resolve()
  private disposed = false

  constructor(ctx: Context, config: PresetRouterConfig) {
    this.ctx = ctx
    this.presetId = config.presetId
    this.desired = this.readDesired()
    ctx.effect(() => {
      const stop = subscribeCoverage(() => this.refresh())
      this.sync()
      return async () => {
        this.disposed = true
        stop()
        await this.queue
        await this.disposeChild()
      }
    }, 'async-memory-compactor preset provider selection')
  }

  private readDesired(): ProviderMode {
    return getCoveredPresets(this.ctx).includes(this.presetId) ? 'async' : 'native'
  }

  private refresh(): void {
    if (this.disposed) return
    const desired = this.readDesired()
    if (desired === this.desired) return
    this.desired = desired
    this.sync()
  }

  private sync(): void {
    if (this.disposed) return
    this.queue = this.queue
      .then(async () => {
        if (this.disposed) return
        while (this.active !== this.desired) {
          const desired = this.desired
          await this.disposeChild()
          if (this.disposed) return
          await this.mountProvider(desired)
        }
      })
      .catch((error: unknown) => {
        this.ctx.logger.warn(
          `async-memory-compactor: failed to select the compactor for preset ${this.presetId}: `
          + (error instanceof Error ? error.message : String(error)),
        )
      })
  }

  private async disposeChild(): Promise<void> {
    const child = this.child
    this.child = undefined
    this.active = undefined
    if (child !== undefined) await child.dispose()
  }

  private async mountProvider(mode: ProviderMode): Promise<void> {
    if (this.disposed) return
    const provider = mode === 'async' ? AsyncMemoryCompactor : BasicCompactionEngine
    const fiber = this.ctx.plugin(provider, {})
    this.child = fiber
    try {
      await fiber
    } catch (error: unknown) {
      if (this.child === fiber) {
        this.child = undefined
        this.active = undefined
      }
      await fiber.dispose().catch(() => {})
      throw error
    }
    if (this.child !== fiber) {
      await fiber.dispose().catch(() => {})
      return
    }
    this.active = mode
  }
}
