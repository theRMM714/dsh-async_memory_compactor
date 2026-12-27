import {
  toolPairingBalancedAfter,
  toolPairingBalancedBefore,
} from '@deepseek-ai/dsh-compaction'
import type { Session, SessionEvent, SessionSeq } from '@deepseek-ai/dsh-session'
import { SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { TokenMeasurement } from '@deepseek-ai/dsh-token-meter'

export interface SelectedRange {
  readonly start: SessionSeq
  readonly end: SessionSeq
  readonly startIndex: number
  readonly endIndex: number
  /** Current surface nodes in the replaced range, in surface order. */
  readonly shadowedSeqs: readonly SessionSeq[]
  /** Route-priced tokens of the replaced range. */
  readonly routeTokens: number
  /** Fixed-heuristic tokens of the replaced range, for the compaction shadow price. */
  readonly heuristicTokens: number
  /** Surface nodes copied into the memory child, in model order. */
  readonly seedSurfaceSeqs: readonly SessionSeq[]
  readonly systemHead: boolean
}

/** Read whether the first surface node is the protected initial system message. */
export async function readSystemHead(session: Session): Promise<boolean> {
  const head = session.surface.nodes[0]
  if (head === undefined) return false
  const [event] = await session.readEvents(SessionLogOffset(head), SessionLogOffset(head + 1))
  return event?.type === 'system/message'
}

function aligned(
  session: Session,
  measurement: TokenMeasurement,
): boolean {
  const surface = session.surface.nodes
  if (measurement.nodes.length !== surface.length) return false
  return surface.every((seq, index) => measurement.nodes[index]?.seq === seq)
}

function rangeOf(
  session: Session,
  measurement: TokenMeasurement,
  startIndex: number,
  endIndex: number,
  seedSurfaceSeqs: readonly SessionSeq[],
  systemHead: boolean,
): SelectedRange {
  const nodes = session.surface.nodes
  const shadowedSeqs = nodes.slice(startIndex, endIndex + 1)
  const selected = measurement.nodes.slice(startIndex, endIndex + 1)
  let routeTokens = 0
  let heuristicTokens = 0
  for (const node of selected) {
    routeTokens += node.tokens
    heuristicTokens += node.heuristicTokens
  }
  return {
    start: shadowedSeqs[0]!,
    end: shadowedSeqs.at(-1)!,
    startIndex,
    endIndex,
    shadowedSeqs,
    routeTokens,
    heuristicTokens,
    seedSurfaceSeqs,
    systemHead,
  }
}

/** Whether `seq` exists on the current surface and both cuts around it are balanced. */
function balancedEdges(session: Session, start: SessionSeq, end: SessionSeq): boolean {
  return toolPairingBalancedBefore(session, start) && toolPairingBalancedAfter(session, end)
}

function balancedKeepStart(
  session: Session,
  nodes: TokenMeasurement['nodes'],
  keepFromIndex: number,
): boolean {
  if (keepFromIndex >= nodes.length) {
    const last = nodes.at(-1)
    return last === undefined || toolPairingBalancedAfter(session, last.seq)
  }
  return toolPairingBalancedBefore(session, nodes[keepFromIndex]!.seq)
}

/**
 * Select the old prefix to compact while retaining the newest token budget.
 * Mirrors the compaction contract: the initial system head is excluded, both
 * edges stay tool-pair balanced, and the retained tail is kept verbatim.
 */
export function selectRange(
  session: Session,
  measurement: TokenMeasurement,
  retainTokens: number,
  systemHead: boolean,
): SelectedRange | null {
  if (!aligned(session, measurement)) {
    throw new Error('async-memory-compactor: token measurement does not match the current session surface')
  }
  const nodes = measurement.nodes
  if (nodes.length === 0) return null

  const firstIndex = systemHead ? 1 : 0
  let keepFromIndex = nodes.length
  if (retainTokens > 0) {
    let accumulated = 0
    for (let index = nodes.length - 1; index >= firstIndex; index -= 1) {
      accumulated += nodes[index]!.tokens
      keepFromIndex = index
      if (accumulated >= retainTokens) break
    }
  }
  if (keepFromIndex <= firstIndex) return null

  while (keepFromIndex > firstIndex) {
    if (balancedKeepStart(session, nodes, keepFromIndex)) break
    keepFromIndex -= 1
  }
  if (keepFromIndex <= firstIndex) return null

  const endIndex = keepFromIndex - 1
  const surface = session.surface.nodes
  const start = surface[firstIndex]!
  const end = surface[endIndex]!
  if (!balancedEdges(session, start, end)) return null
  return rangeOf(
    session,
    measurement,
    firstIndex,
    endIndex,
    surface.slice(0, endIndex + 1),
    systemHead,
  )
}

/**
 * Validate an explicitly requested range. The child receives the initial
 * system head (if any) plus exactly this range, so its summary covers only the
 * caller-selected span.
 */
export function selectExplicitRange(
  session: Session,
  measurement: TokenMeasurement,
  start: SessionSeq,
  end: SessionSeq,
  systemHead: boolean,
): SelectedRange {
  if (!aligned(session, measurement)) {
    throw new Error('async-memory-compactor: token measurement does not match the current session surface')
  }
  const surface = session.surface.nodes
  const startIndex = surface.indexOf(start)
  const endIndex = surface.indexOf(end)
  if (startIndex === -1) throw new Error(`compactRegion: start seq ${start} is not on the current surface`)
  if (endIndex === -1) throw new Error(`compactRegion: end seq ${end} is not on the current surface`)
  if (startIndex > endIndex) {
    throw new Error('compactRegion: start seq is after end seq on the surface')
  }
  if (systemHead && startIndex === 0) {
    throw new Error('compactRegion: the selected range includes the protected initial system message')
  }
  if (!balancedEdges(session, surface[startIndex]!, surface[endIndex]!)) {
    throw new Error('compactRegion: the selected range is not tool-pair balanced')
  }
  const seed = systemHead
    ? [surface[0]!, ...surface.slice(startIndex, endIndex + 1)]
    : surface.slice(startIndex, endIndex + 1)
  return rangeOf(session, measurement, startIndex, endIndex, seed, systemHead)
}

/** Read the selected surface events without rescanning the raw shadowed history. */
export async function readSurfaceEvents(
  session: Session,
  seqs: readonly SessionSeq[],
): Promise<SessionEvent[]> {
  const sorted = [...new Set(seqs)].sort((a, b) => a - b)
  const events: SessionEvent[] = []
  let index = 0
  while (index < sorted.length) {
    const start = sorted[index]!
    let end = start
    while (index + 1 < sorted.length && sorted[index + 1] === end + 1) {
      index += 1
      end = sorted[index]!
    }
    const slice = await session.readEvents(SessionLogOffset(start), SessionLogOffset(end + 1))
    if (slice.length !== end - start + 1) {
      throw new Error('async-memory-compactor: selected surface events are unavailable')
    }
    events.push(...slice)
    index += 1
  }
  return events
}
