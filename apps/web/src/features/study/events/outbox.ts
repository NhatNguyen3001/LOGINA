import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { ClientEvent, LIMITS, STUDY_EVENT_SCHEMA_VERSION, type ClientActionTime, type EventAck, type TraceGapReason } from '@logina/contracts/study';
import type { StudyApi } from '../api/study-api';
import { studyConfig } from '../config';
import { readStudyClock, type ClockTime } from './clock';

type Input<E = ClientEvent> = E extends ClientEvent ? Pick<E, 'eventType' | 'phase' | 'attemptId' | 'payload'> : never;
export type EventInput = Input;
type DisplayEvent = Extract<EventInput, { eventType: 'TASK_DISPLAYED' | 'CHALLENGE_DISPLAYED' | 'EVALUATION_DISPLAYED' }>;
type Overflow = { fromSequence: number; toSequence: number; droppedCount: number };
type Meta = {
  sessionId: string; sequenceEpochId: string; nextSeq: number; ordinals: Record<string, number>;
  queueOrder?: number; overflow?: Record<string, Overflow>;
};
type Row = { eventId: string; sessionId: string; event: ClientEvent; queueOrder?: number };

// Leave room under STUDY_MAX_BODY_BYTES for the commit answer and its envelope.
const eventBytesPerRequest = 128 * 1024;
const utf8 = new TextEncoder();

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
  private acknowledged = new Set<string>();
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
      const candidates = available.filter(({ event }) => event.eventType !== 'TRACE_GAP_REPORTED');
      const epochs = new Set<string>();
      for (const row of candidates) {
        removed.push(row);
        epochs.add(row.event.sequenceEpochId);
        if (removed.length >= need + epochs.size - 1) break;
      }
      if (removed.length < need + epochs.size - 1 || !removed.length) {
        const losses = meta.overflow ??= {};
        const seq = meta.nextSeq++;
        const prior = losses[meta.sequenceEpochId];
        losses[meta.sequenceEpochId] = { fromSequence: prior?.fromSequence ?? seq, toSequence: seq, droppedCount: (prior?.droppedCount ?? 0) + 1 };
        return { added, removed: [] };
      }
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
        meta.queueOrder = previous?.queueOrder;
        meta.overflow = previous?.overflow;
        const next = previous?.nextSeq ?? 1;
        const mark = gap('STORAGE_WRITE_FAILED', previous?.sequenceEpochId ?? meta.sequenceEpochId, next, next, 0);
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
    if (!this.memory && !this.blocked) {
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
    const meta = this.memory?.meta ?? this.known ?? fresh(this.sessionId);
    return { ...time, sequenceEpochId: meta.sequenceEpochId, lastAllocatedSequence: meta.nextSeq - 1 };
  }

  private async diskRows() {
    return (await this.database()).getAllFromIndex('outbox', 'bySession', this.sessionId);
  }

  private async rows() {
    await this.writing.catch(() => {});
    if (!this.memory) return this.diskRows();
    const disk = await this.diskRows().catch(() => []);
    return [...disk.filter(({ eventId }) => !this.acknowledged.has(eventId)), ...this.memory.rows];
  }

  private materializeOverflow(meta: Meta, count: number) {
    const room = Math.max(0, Math.max(3, this.capacity) - count);
    if (!meta.overflow || !room) return [];
    return Object.entries(meta.overflow).slice(0, room).map(([epoch, loss]) => {
      delete meta.overflow![epoch];
      return this.make(meta, gap('QUEUE_OVERFLOW', epoch, loss.fromSequence, loss.toSequence, loss.droppedCount), readStudyClock());
    });
  }

  private async restoreOverflow() {
    if (this.blocked) return;
    if (this.memory) {
      this.memory.rows.push(...this.materializeOverflow(this.memory.meta, this.memory.rows.length));
      return;
    }
    if (this.known && !Object.keys(this.known.overflow ?? {}).length) return;
    const tx = (await this.database()).transaction(['meta', 'outbox'], 'readwrite');
    const store = tx.objectStore('meta');
    const meta = await store.get(this.sessionId);
    if (meta) {
      const outbox = tx.objectStore('outbox');
      const count = await outbox.index('bySession').count(this.sessionId);
      const reports = this.materializeOverflow(meta, count);
      for (const row of reports) await outbox.put(row);
      if (reports.length) await store.put(meta);
    }
    await tx.done;
    if (meta) this.known = meta;
  }

  private async claim(limit: number, attempt?: string | null, oneEpoch = false) {
    if (this.blocked) return [];
    const restored = this.writing.catch(() => {}).then(() => this.restoreOverflow());
    this.writing = restored;
    await restored.catch(() => {});
    const rows = (await this.rows().catch(() => [])).filter(({ eventId, event }) =>
      !this.claimed.has(eventId) && (attempt === undefined || event.attemptId === attempt || event.eventType === 'TRACE_GAP_REPORTED'));
    if (this.blocked) return [];
    rows.sort(bySequence);
    const epoch = rows[0]?.event.sequenceEpochId;
    const selected: ClientEvent[] = [];
    let bytes = 2;
    for (const { eventId, event } of rows) {
      if (oneEpoch && event.sequenceEpochId !== epoch) continue;
      bytes += utf8.encode(JSON.stringify(event)).length + 1;
      if (bytes > eventBytesPerRequest || selected.length === limit) break;
      this.claimed.add(eventId);
      selected.push(event);
    }
    return selected;
  }

  async prepare(attempt: string | null, time = readStudyClock()) {
    const pendingEvents = await this.claim(LIMITS.pendingEventsPerCommitMax, attempt);
    return { actionTime: await this.highWater(time), pendingEvents };
  }

  async finish(events: readonly ClientEvent[], ack?: EventAck) {
    try {
      if (!ack) return;
      const sent = new Set(events.map(({ eventId }) => eventId));
      const permanent = new Set(ack.rejected.filter(({ retryable }) => !retryable).map(({ eventId }) => eventId));
      const deleted = new Set([...ack.acceptedIds, ...ack.duplicateIds, ...permanent].filter((id) => sent.has(id)));
      if (this.memory) {
        this.memory.rows = this.memory.rows.filter(({ eventId }) => !deleted.has(eventId));
        for (const id of deleted) this.acknowledged.add(id);
      }
      try {
        const tx = (await this.database()).transaction('outbox', 'readwrite');
        for (const id of deleted) await tx.store.delete(id);
        await tx.done;
        for (const id of deleted) this.acknowledged.delete(id);
      } catch (error) {
        if (!this.memory) throw error;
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
      if (this.blocked) return;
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
    this.acknowledged.clear();
    try {
      const tx = (await this.database()).transaction(['meta', 'outbox'], 'readwrite');
      const store = tx.objectStore('outbox');
      for (const key of await store.index('bySession').getAllKeys(this.sessionId)) await store.delete(key);
      await tx.objectStore('meta').delete(this.sessionId);
      await tx.done;
    } catch { /* Storage may already have been removed. */ }
  }
}
