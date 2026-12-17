export interface AgentPresetRow {
  readonly id: string
  readonly name?: string
  readonly description?: string
  readonly isDefault?: boolean
  readonly broken?: string
}

export interface AgentPresetDocument {
  readonly name?: string
  readonly description?: string
  readonly content: string
}

export type RemoteResult<T> = {
  readonly ok: true
  readonly value: T
} | {
  readonly ok: false
  readonly error: { readonly message: string }
}

export interface AgentPresetRemote {
  list(): Promise<RemoteResult<{ readonly presets: readonly AgentPresetRow[] }>>
  read(id: string): Promise<RemoteResult<AgentPresetDocument>>
}

export interface PresetOption {
  readonly id: string
  readonly label: string
  readonly description?: string
  readonly problem?: 'broken' | 'unsupported'
}

export const ROUTER_MODULE = 'dsh-async-memory-compactor/router'

export function supportsAsyncCompaction(document: AgentPresetDocument): boolean {
  return document.content.includes(ROUTER_MODULE)
}

export async function loadPresetOptions(remote: AgentPresetRemote): Promise<PresetOption[]> {
  const listed = await remote.list()
  if (!listed.ok) throw new Error(listed.error.message)
  return Promise.all(listed.value.presets.map(async (row) => {
    let problem: PresetOption['problem'] = row.broken === undefined ? undefined : 'broken'
    if (problem === undefined) {
      try {
        const document = await remote.read(row.id)
        if (!document.ok || !supportsAsyncCompaction(document.value)) problem = 'unsupported'
      } catch {
        problem = 'unsupported'
      }
    }
    return {
      id: row.id,
      label: row.name?.trim() || row.id,
      ...(row.description === undefined ? {} : { description: row.description }),
      ...(problem === undefined ? {} : { problem }),
    }
  }))
}
