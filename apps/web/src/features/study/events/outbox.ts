import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { ClientEvent, LIMITS, STUDY_EVENT_SCHEMA_VERSION, type ClientActionTime, type EventAck, type TraceGapReason } from '@logina/contracts/study';
import type { StudyApi } from '../api/study-api';
import { studyConfig } from '../config';
import { readStudyClock, type ClockTime } from './clock';

type Input<E = ClientEvent> = E extends ClientEvent ? Pick<E, 'eventType' | 'phase' | 'attemptId' | 'payload'> : never;
export type EventInput = Input;
type DisplayEvent = Extract<EventInput, { eventType: 'TASK_DISPLAYED' | 'CHALLENGE_DISPLAYED' | 'EVALUATION_DISPLAYED' }>;
type Meta = { sessionId: string; sequenceEpochId: string; nextSeq: number; ordinals: Record<string, number>; queueOrder?: number };
type Row = { eventId: string; sessionId: string; event: ClientEvent; queueOrder?: number };

function bySequence(a: Row, b: Row) {
  return a.event.sequenceEpochId === b.event.sequenceEpochId
    ? a.event.sequenceNumber - b.event.sequenceNumber
    : (a.queueOrder ?? a.event.sequenceNumber) - (b.queueOrder ?? b.event.sequenceNumber);
}

function restoreQueueOrder(meta: Meta, rows: readonly Row[]) {
  meta.queueOrder = rows.reduce((highest, row) => Math.max(highest, row.queueOrder ?? row.event.sequenceNumber), meta.queueOrder ?? 0);
}

interface StudyDb extends DBSchema {
  meta: { key: string; value: Meta };
  outbox: { key: string; value: Row; indexes: { bySession: string } };
}

export function openStudyOutbox(name = 'logina-study') {
  return openDB<StudyDb>(name, 1, {
    upgrade(db) {
      db.createObjectStore('meta', { keyPath: 'sessionId' });
      db.createObjectStore('outbox', { keyPath: 'eventId' }).createIndex('bySession', 'sessionId');
    },
  });
}

function fresh(sessionId: string): Meta {
  return { sessionId, sequenceEpochId: crypto.randomUUID(), nextSeq: 1, ordinals: {} };
}

function gap(reason: TraceGapReason, lostSequenceEpochId: string, fromSequence: number, toSequence: number, droppedCount: number): EventInput {
  return { eventType: 'TRACE_GAP_REPORTED', phase: 'SESSION', attemptId: null, payload: { reason, lostSequenceEpochId, fromSequence, toSequence, droppedCount } };
}

export class StudyOutbox {
  private known?: Meta;
  private memory?: { meta: Meta; rows: Row[] };
  private claimed = new Set<string>();
  private writing: Promise<unknown> = Promise.resolve();
  private flushing?: Promise<void>;
  private blocked = false;

  constructor(
    private sessionId: string,
    private opener: () => Promise<IDBPDatabase<StudyDb>> = openStudyOutbox,
    private capacity = studyConfig.outboxMax,
  ) {}

  private connection?: Promise<IDBPDatabase<StudyDb>>;

  private database() {
    return this.connection ??= this.opener().catch((error: unknown) => {
      this.connection = undefined;
      throw error;
    });
  }

  private make(meta: Meta, input: EventInput, time: ClockTime): Row {
    const event = ClientEvent.parse({
      ...input, ...time, schemaVersion: STUDY_EVENT_SCHEMA_VERSION, eventId: crypto.randomUUID(),
      sequenceEpochId: meta.sequenceEpochId, sequenceNumber: meta.nextSeq,
    });
    meta.nextSeq++;
    const queueOrder = (meta.queueOrder ?? 0) + 1;
    meta.queueOrder = queueOrder;
    return { eventId: event.eventId, sessionId: this.sessionId, event, queueOrder };
  }

  private build(meta: Meta, rows: Row[], input: EventInput, time: ClockTime, display: boolean): { added: Row[]; removed: Row[]; event?: ClientEvent } {
    const ordinalKey = display ? input.attemptId + ':' + input.eventType : null;
    if (ordinalKey && Object.hasOwn(meta.ordinals, ordinalKey)) return { added: [], removed: [], event: undefined };
    if (ordinalKey) {
      meta.ordinals[ordinalKey] = 1;
      const first = input as DisplayEvent;
      input = { ...first, payload: { ...first.payload, displayOrdinal: 1 } } as DisplayEvent;
    }
    const added: Row[] = [];
    const removed: Row[] = [];
    const limit = Math.max(3, this.capacity);
    if (rows.length >= limit - 1) {
      const need = rows.length - limit + 2;
      const available = rows.filter((row) => !this.claimed.has(row.eventId)).sort(bySequence);
      const candidates = [...available.filter(({ event }) => event.eventType !== 'TRACE_GAP_REPORTED'),
        ...available.filter(({ event }) => event.eventType === 'TRACE_GAP_REPORTED')];
      removed.push(...candidates.slice(0, need));
      for (const report of this.gaps(removed, 'QUEUE_OVERFLOW')) added.push(this.make(meta, report, time));
    }
    const row = this.make(meta, input, time);
    added.push(row);
    return { added, removed, event: row.event };
  }

  private gaps(rows: readonly Row[], reason: TraceGapReason) {
    const epochs = new Map<string, number[]>();
    for (const { event } of rows) {
      const sequence = epochs.get(event.sequenceEpochId) ?? [];
      sequence.push(event.sequenceNumber);
      epochs.set(event.sequenceEpochId, sequence);
    }
    return [...epochs].map(([epoch, seq]) => gap(reason, epoch, Math.min(...seq), Math.max(...seq), seq.length));
  }

  emit(input: EventInput, time = readStudyClock(), display = false): Promise<ClientEvent | undefined> {
    if (this.blocked) return Promise.resolve(undefined);
    const operation = this.writing.catch(() => {}).then(() => this.write(input, time, display));
    this.writing = operation;
    return operation;
  }

  private async write(input: EventInput, time: ClockTime, display: boolean) {
    if (!this.memory) {
      try {
        const db = await this.database();
        const tx = db.transaction(['meta', 'outbox'], 'readwrite');
        const stored = await tx.objectStore('meta').get(this.sessionId);
        const meta = stored ?? fresh(this.sessionId);
        const outbox = tx.objectStore('outbox');
        const rows = await outbox.index('bySession').getAll(this.sessionId);
        restoreQueueOrder(meta, rows);
        if (!stored && this.known && this.known.nextSeq > 1) {
          const missing = this.make(meta, gap('STORAGE_UNAVAILABLE', this.known.sequenceEpochId, 1, this.known.nextSeq - 1, this.known.nextSeq - 1), time);
          await outbox.put(missing);
          rows.push(missing);
          meta.ordinals = { ...this.known.ordinals };
        }
        const { added, removed, event } = this.build(meta, rows, input, time, display);
        for (const row of removed) await outbox.delete(row.eventId);
        for (const row of added) await outbox.put(row);
        await tx.objectStore('meta').put(meta);
        await tx.done;
        this.known = meta;
        return event;
      } catch {
        const previous = this.known;
        const meta = fresh(this.sessionId);
        if (previous) meta.ordinals = { ...previous.ordinals };
        const mark = gap('STORAGE_WRITE_FAILED', previous?.sequenceEpochId ?? meta.sequenceEpochId, 1, Math.max(1, (previous?.nextSeq ?? 1) - 1), (previous?.nextSeq ?? 1) - 1);
        this.memory = { meta, rows: [this.make(meta, mark, time)] };
      }
    }
    const { meta, rows } = this.memory;
    const { added, removed, event } = this.build(meta, rows, input, time, display);
    this.memory.rows = [...rows.filter((row) => !removed.includes(row)), ...added];
    return event;
  }

  async highWater(time = readStudyClock()): Promise<ClientActionTime> {
    await this.writing.catch(() => {});
    if (!this.memory) {
      try {
        const db = await this.database();
        const tx = db.transaction(['meta', 'outbox'], 'readwrite');
        const store = tx.objectStore('meta');
        const stored = await store.get(this.sessionId);
        const meta = stored ?? fresh(this.sessionId);
        if (!stored) {
          const outbox = tx.objectStore('outbox');
          restoreQueueOrder(meta, await outbox.index('bySession').getAll(this.sessionId));
          if (this.known && this.known.nextSeq > 1) {
            const last = this.known.nextSeq - 1;
            meta.ordinals = { ...this.known.ordinals };
            await outbox.put(this.make(meta, gap('STORAGE_UNAVAILABLE', this.known.sequenceEpochId, 1, last, last), time));
          }
          await store.put(meta);
        }
        await tx.done;
        this.known = meta;
      } catch {
        if (!this.known) this.known = fresh(this.sessionId);
      }
    }
    const meta = this.memory?.meta ?? this.known!;
    return { ...time, sequenceEpochId: meta.sequenceEpochId, lastAllocatedSequence: meta.nextSeq - 1 };
  }

  private async rows() {
    await this.writing.catch(() => {});
    if (this.memory) return this.memory.rows;
    return (await this.database()).getAllFromIndex('outbox', 'bySession', this.sessionId);
  }

  private async claim(limit: number, attempt?: string | null, oneEpoch = false) {
    if (this.blocked) return [];
    const rows = (await this.rows().catch(() => [])).filter(({ eventId, event }) =>
      !this.claimed.has(eventId) && (attempt === undefined || event.attemptId === attempt || event.eventType === 'TRACE_GAP_REPORTED'));
    rows.sort(bySequence);
    const epoch = rows[0]?.event.sequenceEpochId;
    const selected = rows.filter(({ event }) => !oneEpoch || event.sequenceEpochId === epoch).slice(0, limit);
    for (const row of selected) this.claimed.add(row.eventId);
    return selected.map(({ event }) => event);
  }

  async prepare(attempt: string | null, time = readStudyClock()) {
    const pendingEvents = await this.claim(LIMITS.pendingEventsPerCommitMax, attempt);
    return { actionTime: await this.highWater(time), pendingEvents };
  }

  async finish(events: readonly ClientEvent[], ack?: EventAck) {
    try {
      if (!ack) return;
      const permanent = new Set(ack.rejected.filter(({ retryable }) => !retryable).map(({ eventId }) => eventId));
      const deleted = new Set([...ack.acceptedIds, ...ack.duplicateIds, ...permanent]);
      if (this.memory) this.memory.rows = this.memory.rows.filter(({ eventId }) => !deleted.has(eventId));
      else {
        const tx = (await this.database()).transaction('outbox', 'readwrite');
        for (const id of deleted) await tx.store.delete(id);
        await tx.done;
      }
      const rejected = events.filter(({ eventId, eventType }) => permanent.has(eventId) && eventType !== 'TRACE_GAP_REPORTED');
      for (const report of this.gaps(rejected.map((event) => ({ event, eventId: event.eventId, sessionId: this.sessionId })), 'PERMANENT_REJECT')) {
        await this.emit(report);
      }
    } finally {
      for (const { eventId } of events) this.claimed.delete(eventId);
    }
  }

  private async send(api: StudyApi) {
    const events = await this.claim(LIMITS.eventsPerBatchMax, undefined, true);
    if (!events.length) return;
    try {
      const epoch = events[0]!.sequenceEpochId;
      const latest = await this.highWater();
      const response = await api.sendEvents({
        batchId: crypto.randomUUID(), sequenceEpochId: epoch,
        lastAllocatedSequence: latest.sequenceEpochId === epoch ? latest.lastAllocatedSequence : Math.max(...events.map(({ sequenceNumber }) => sequenceNumber)),
        events,
      });
      await this.finish(events, response);
    } catch {
      await this.finish(events);
    }
  }

  flush(api: StudyApi) {
    return this.flushing ??= this.send(api).finally(() => { this.flushing = undefined; });
  }

  async flushIfFull(api: StudyApi) {
    if ((await this.rows().catch(() => [])).length >= studyConfig.eventFlushCount) await this.flush(api);
  }

  async purge() {
    this.blocked = true;
    await this.writing.catch(() => {});
    this.memory = undefined;
    this.known = undefined;
    this.claimed.clear();
    try {
      const tx = (await this.database()).transaction(['meta', 'outbox'], 'readwrite');
      const store = tx.objectStore('outbox');
      for (const key of await store.index('bySession').getAllKeys(this.sessionId)) await store.delete(key);
      await tx.objectStore('meta').delete(this.sessionId);
      await tx.done;
    } catch { /* Storage may already have been removed. */ }
  }
}
