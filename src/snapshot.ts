import type {
  Session,
  SessionEvent,
  SessionHeader,
  SessionId,
  SessionSeq,
} from '@deepseek-ai/dsh-session'
import { buildSessionHeader, SessionLogOffset, SessionSeq as makeSessionSeq } from '@deepseek-ai/dsh-session'
import { readSurfaceEvents } from './selection.js'

export interface ChildSeed {
  readonly header: SessionHeader
  /** Copied current-surface events, in model order, followed by the inherited marker. */
  readonly seed: readonly SessionEvent[]
  readonly inheritedEventCount: SessionLogOffset
  /** The copied events the child will see in its initial surface. */
  readonly visibleEvents: readonly SessionEvent[]
}

function isSurfaceToolUpdate(event: SessionEvent): boolean {
  if (event.type !== 'developer/message') return false
  return event.data.message.content.some(block =>
    block.type === 'tool-addition' || block.type === 'tool-removal')
}

function copySurfaceEvent(event: SessionEvent, seq: SessionSeq): SessionEvent | null {
  if (isSurfaceToolUpdate(event)) return null
  switch (event.type) {
    case 'system/message':
      return {
        type: event.type,
        seq,
        time: event.time,
        data: event.data,
        surfaceOp: 'append',
      }
    case 'developer/message':
      return {
        type: event.type,
        seq,
        time: event.time,
        data: event.data,
        surfaceOp: 'append',
      }
    case 'user/message':
      return {
        type: event.type,
        seq,
        time: event.time,
        data: event.data,
        surfaceOp: 'append',
      }
    case 'assistant/message':
      return {
        type: event.type,
        seq,
        time: event.time,
        data: event.data,
        surfaceOp: 'append',
      }
    case 'tool/result':
      return {
        type: event.type,
        seq,
        time: event.time,
        data: event.data,
        surfaceOp: 'append',
      }
    default:
      return null
  }
}

/**
 * Build a hidden session whose seed is the current main-session surface prefix,
 * not the raw event prefix. Copying only surface nodes avoids resurrecting
 * shadowed history and avoids duplicating a previously compacted raw log.
 */
export async function buildChildSeed(
  parent: Session,
  childId: SessionId,
  surfaceSeqs: readonly SessionSeq[],
  agentPreset: string | undefined,
): Promise<ChildSeed> {
  const events = await readSurfaceEvents(parent, surfaceSeqs)
  const bySeq = new Map<SessionSeq, SessionEvent>(events.map(event => [event.seq, event]))
  const visibleEvents: SessionEvent[] = []
  for (const parentSeq of surfaceSeqs) {
    const event = bySeq.get(parentSeq)
    if (event === undefined) {
      throw new Error('async-memory-compactor: selected surface event is no longer available')
    }
    const copied = copySurfaceEvent(event, makeSessionSeq(visibleEvents.length))
    if (copied !== null) visibleEvents.push(copied)
  }
  if (visibleEvents.length === 0) {
    throw new Error('async-memory-compactor: the compactable prefix has no visible messages')
  }

  const markerSeq = makeSessionSeq(visibleEvents.length)
  const marker: SessionEvent<'session/end-seed'> = {
    type: 'session/end-seed',
    seq: markerSeq,
    time: Date.now(),
    data: { inherited: true },
  }
  const header = buildSessionHeader(childId, {
    ...(parent.header.cwd === undefined ? {} : { cwd: parent.header.cwd }),
    parentSession: parent.id,
    origin: 'side',
    isSeeded: true,
    ...(agentPreset === undefined ? {} : { agentPreset }),
  })
  return {
    header,
    seed: [...visibleEvents, marker],
    inheritedEventCount: SessionLogOffset(visibleEvents.length),
    visibleEvents,
  }
}
