import { buildSessionHeader, SessionLogOffset, SessionSeq as makeSessionSeq } from '@deepseek-ai/dsh-session';
import { readSurfaceEvents } from './selection.js';
function isSurfaceToolUpdate(event) {
    if (event.type !== 'developer/message')
        return false;
    return event.data.message.content.some(block => block.type === 'tool-addition' || block.type === 'tool-removal');
}
function copySurfaceEvent(event, seq) {
    if (isSurfaceToolUpdate(event))
        return null;
    switch (event.type) {
        case 'system/message':
            return {
                type: event.type,
                seq,
                time: event.time,
                data: event.data,
                surfaceOp: 'append',
            };
        case 'developer/message':
            return {
                type: event.type,
                seq,
                time: event.time,
                data: event.data,
                surfaceOp: 'append',
            };
        case 'user/message':
            return {
                type: event.type,
                seq,
                time: event.time,
                data: event.data,
                surfaceOp: 'append',
            };
        case 'assistant/message':
            return {
                type: event.type,
                seq,
                time: event.time,
                data: event.data,
                surfaceOp: 'append',
            };
        case 'tool/result':
            return {
                type: event.type,
                seq,
                time: event.time,
                data: event.data,
                surfaceOp: 'append',
            };
        default:
            return null;
    }
}
/**
 * Build a hidden session whose seed is the current main-session surface prefix,
 * not the raw event prefix. Copying only surface nodes avoids resurrecting
 * shadowed history and avoids duplicating a previously compacted raw log.
 */
export async function buildChildSeed(parent, childId, surfaceSeqs, agentPreset) {
    const events = await readSurfaceEvents(parent, surfaceSeqs);
    const bySeq = new Map(events.map(event => [event.seq, event]));
    const visibleEvents = [];
    for (const parentSeq of surfaceSeqs) {
        const event = bySeq.get(parentSeq);
        if (event === undefined) {
            throw new Error('async-memory-compactor: selected surface event is no longer available');
        }
        const copied = copySurfaceEvent(event, makeSessionSeq(visibleEvents.length));
        if (copied !== null)
            visibleEvents.push(copied);
    }
    if (visibleEvents.length === 0) {
        throw new Error('async-memory-compactor: the compactable prefix has no visible messages');
    }
    const markerSeq = makeSessionSeq(visibleEvents.length);
    const marker = {
        type: 'session/end-seed',
        seq: markerSeq,
        time: Date.now(),
        data: { inherited: true },
    };
    const header = buildSessionHeader(childId, {
        ...(parent.header.cwd === undefined ? {} : { cwd: parent.header.cwd }),
        parentSession: parent.id,
        origin: 'side',
        isSeeded: true,
        ...(agentPreset === undefined ? {} : { agentPreset }),
    });
    return {
        header,
        seed: [...visibleEvents, marker],
        inheritedEventCount: SessionLogOffset(visibleEvents.length),
        visibleEvents,
    };
}
//# sourceMappingURL=snapshot.js.map