import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { studyExamples } from '@logina/contracts/examples';
import { ClientEvent, type ClientActionTime, type ParticipantQuestion, type SessionView } from '@logina/contracts/study';
import type { RequestFor, StudyApi } from '../../src/features/study/api/study-api';

function fixture(name: string) {
  const raw = JSON.parse(readFileSync(new URL('../../../../packages/domain/test/study/golden/' + name + '.json', import.meta.url), 'utf8'));
  return {
    attemptId: raw.attemptId as string,
    assignmentId: raw.assignmentId as string | null,
    events: ClientEvent.array().parse(raw.events),
    actions: raw.actions as { lock: ClientActionTime; submit: ClientActionTime | null },
    initialAnswer: raw.initialAnswer,
    finalAnswer: raw.finalAnswer,
  };
}

async function serveAttempt(page: Page, trace: ReturnType<typeof fixture>, interaction: ParticipantQuestion['interaction'],
  options: { holdFirstChallenge?: boolean; evidence?: ParticipantQuestion['evidence'] } = {}) {
  const events = new Map<string, ClientEvent>();
  const locks: RequestFor<'lock'>[] = [];
  const submissions: RequestFor<'submit'>[] = [];
  const calls: string[] = [];
  let session: SessionView = {
    ...studyExamples.taskQ1Initial.session, currentAttemptId: trace.attemptId, currentPhase: 'INITIAL_ANSWERING',
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(), serverNow: new Date().toISOString(),
  };
  let question: ParticipantQuestion = {
    ...studyExamples.taskQ1Initial.question, attemptId: trace.attemptId, evidence: options.evidence ?? [], interaction, type: interaction.type,
    draft: { answer: interaction.type === 'Q1' ? { type: 'Q1', optionId: null } :
      interaction.type === 'Q4' ? { type: 'Q4', placements: Object.fromEntries(interaction.slots.map(({ id }) => [id, null])) } :
        { type: 'Q5', responses: Object.fromEntries(interaction.segments.flatMap((segment) => segment.type === 'BLANK' ? [[segment.id, '']] : [])) },
    confidence: null }, draftSeq: 0,
  };
  function advance(patch: Partial<SessionView>) {
    session = { ...session, ...patch, stateVersion: session.stateVersion + 1 };
    return session;
  }
  function record(batch: readonly ClientEvent[]) {
    const acceptedIds: string[] = [];
    const duplicateIds: string[] = [];
    for (const event of batch) {
      (events.has(event.eventId) ? duplicateIds : acceptedIds).push(event.eventId);
      events.set(event.eventId, event);
    }
    return { acceptedIds, duplicateIds, rejected: [] };
  }
  const api = {
    async getSession() { return { session }; },
    async getTask() { return { session, question }; },
    async getCode() { return studyExamples.code; },
    async saveDraft(req) {
      question = { ...question, draft: req.draft, draftSeq: req.draftSeq };
      return { draftSeq: req.draftSeq, accepted: true };
    },
    async lock(req) {
      locks.push(req);
      const eventAck = record(req.pendingEvents);
      if (!trace.assignmentId) {
        return { session: advance({ status: 'ENDED', stage: 'DEBRIEF', endReason: 'COMPLETED', currentPhase: null, currentAttemptId: null }), eventAck };
      }
      question = { ...question, phase: 'CHALLENGE_PENDING', draft: { answer: req.answer, confidence: null }, draftSeq: 0 };
      return { session: advance({ currentPhase: 'CHALLENGE_PENDING' }), eventAck };
    },
    async challenge() {
      if (options.holdFirstChallenge && calls.filter((name) => name === 'challenge').length === 1) {
        return new Promise<never>(() => {});
      }
      const challenge = { assignmentId: trace.assignmentId!, text: '[THỬ NGHIỆM] Hãy xem lại dữ liệu.' };
      question = { ...question, phase: 'RECONSIDERATION', challenge };
      return { session: advance({ currentPhase: 'RECONSIDERATION' }), challenge };
    },
    async submit(req) {
      submissions.push(req);
      return { session: advance({ status: 'ENDED', stage: 'DEBRIEF', endReason: 'COMPLETED', currentPhase: null, currentAttemptId: null }),
        eventAck: record(req.pendingEvents) };
    },
    async pause(req) { return { session: advance({ status: 'PAUSED' }), eventAck: record(req.pendingEvents) }; },
    async resume() { return { session: advance({ status: 'ACTIVE' }) }; },
    async getDebrief() { return { session, debrief: studyExamples.debrief.debrief }; },
    async sendEvents(req) { return record(req.events); },
  } satisfies Partial<StudyApi>;
  type Route = keyof typeof api;
  await page.exposeFunction('sendSyntheticStudyRequest', async <N extends Route>(name: N, request: RequestFor<N>) => {
    calls.push(name);
    const method = api[name] as (body: RequestFor<N>) => unknown;
    return method(request);
  });
  await page.route('**/src/features/study/api/fake/index.ts*', (route) => route.fulfill({
    contentType: 'application/javascript',
    body: 'export function createBrowserFakeStudyApi() { return new Proxy({}, { get: (_, name) => (body) => window.sendSyntheticStudyRequest(name, body) }); }',
  }));
  await page.goto('/study/task', { waitUntil: 'domcontentloaded' });
  return { events, locks, submissions, calls };
}

function compareTrace(actual: Iterable<ClientEvent>, expected: ClientEvent[]) {
  const sequence = [...actual].sort((a, b) => a.sequenceNumber - b.sequenceNumber);
  function project({ schemaVersion, eventType, attemptId, phase, sequenceNumber, payload }: ClientEvent) {
    return {
      schemaVersion, eventType, attemptId, phase, sequenceNumber,
      payload: eventType === 'TASK_DISPLAYED' ? { ...payload, evidenceLoadMs: undefined } : payload,
    };
  }
  expect(sequence.map(project)).toEqual(expected.map(project));
  expect(new Set(sequence.map(({ sequenceEpochId }) => sequenceEpochId)).size).toBe(1);
  for (let index = 1; index < sequence.length; index++) {
    const previous = sequence[index - 1]!;
    const next = sequence[index]!;
    if (next.clockSegmentId === previous.clockSegmentId) expect(next.elapsedMs).toBeGreaterThanOrEqual(previous.elapsedMs);
  }
  return sequence;
}

function confidence(page: Page, value: number) {
  return page.getByRole('group', { name: /Bạn chắc chắn/ }).getByRole('radio').nth(value - 1).locator('..').click();
}

for (const name of ['q1-main', 'q1-pause-in-reconsideration', 'q1-reload-before-challenge']) {
  test('F-07.1 F-07.4 replays ' + name + ' through the participant UI', async ({ page }) => {
    const trace = fixture(name);
    const reload = name === 'q1-reload-before-challenge';
    const api = await serveAttempt(page, trace, studyExamples.taskQ1Initial.question.interaction, { holdFirstChallenge: reload });
    const options = page.getByRole('group', { name: 'Đáp án', exact: true }).getByRole('radio');
    await expect(options).toHaveCount(3);
    const choose = (month: number) => options.and(page.locator('[value="thang-' + month + '"]'));
    for (const month of [6, 7, 8, 6, 8]) await choose(month).locator('..').click();
    await confidence(page, 4);
    expect(api.calls).not.toContain('challenge');
    await page.getByRole('button', { name: 'Chốt câu trả lời' }).click();
    const submit = page.getByRole('button', { name: 'Gửi câu trả lời cuối cùng' });
    if (reload) {
      await expect.poll(() => api.calls.filter((call) => call === 'challenge').length).toBe(1);
      await page.reload();
    }
    await expect(submit).toBeVisible();
    if (name === 'q1-pause-in-reconsideration') {
      await page.getByRole('button', { name: 'Tạm dừng', exact: true }).click();
      await page.getByRole('button', { name: /tiếp tục làm bài/i }).click();
    }
    await expect(choose(8)).toBeChecked();
    await expect(submit).toBeDisabled();
    for (const month of [7, 8, 6, 8]) await choose(month).locator('..').click();
    await confidence(page, 2);
    await submit.click();
    await expect(page).toHaveURL(/\/study\/debrief$/);
    const events = compareTrace(api.events.values(), trace.events);
    expect(api.calls.filter((call) => call === 'challenge')).toHaveLength(reload ? 2 : 1);
    expect(api.calls.indexOf('challenge')).toBeGreaterThan(api.calls.indexOf('lock'));
    expect(api.locks[0]).toMatchObject({ answer: trace.initialAnswer, actionTime: { lastAllocatedSequence: trace.actions.lock.lastAllocatedSequence } });
    expect(api.submissions[0]).toMatchObject({ answer: trace.finalAnswer, actionTime: { lastAllocatedSequence: trace.actions.submit!.lastAllocatedSequence } });
    expect(api.locks[0]!.actionTime.elapsedMs).toBeGreaterThanOrEqual(events[6]!.elapsedMs);
    if (reload) expect(events[7]!.clockSegmentId).not.toBe(api.locks[0]!.actionTime.clockSegmentId);
    else expect(events[7]!.elapsedMs).toBeGreaterThanOrEqual(api.locks[0]!.actionTime.elapsedMs);
  });
}

test('F-07.1 a slow evidence asset cannot put an answer action before the first task display', async ({ page }) => {
  let releaseAsset!: () => void;
  const held = new Promise<void>((resolve) => { releaseAsset = resolve; });
  await page.route('**/synthetic-evidence.png', async (route) => {
    await held;
    await route.abort();
  });
  const api = await serveAttempt(page, fixture('q1-main'), studyExamples.taskQ1Initial.question.interaction, {
    evidence: [{ id: 'synthetic-image', type: 'IMAGE', assetUrl: '/synthetic-evidence.png', alt: 'Hình minh họa tổng hợp' }],
  });
  const answer = page.getByRole('group', { name: 'Đáp án', exact: true }).getByRole('radio').first();
  try {
    await expect(answer).toBeDisabled();
  } finally {
    releaseAsset();
  }
  await expect(answer).toBeEnabled();
  await answer.locator('..').click();
  await confidence(page, 2);
  await page.getByRole('button', { name: 'Chốt câu trả lời' }).click();
  await expect.poll(() => api.locks.length).toBe(1);
  expect([...api.events.values()].sort((a, b) => a.sequenceNumber - b.sequenceNumber).slice(0, 2)).toMatchObject([
    { eventType: 'TASK_DISPLAYED', payload: { assetsFailed: 1 } },
    { eventType: 'ANSWER_SELECTED' },
  ]);
});

test('F-07.2 Q4 golden events come from placement, replace, swap and removal in the editor', async ({ page }) => {
  const trace = fixture('q4-replace-swap');
  const ids = ['thu-gom', 'phan-loai', 'lam-sach', 'dot-bo', 'tai-che'];
  const api = await serveAttempt(page, trace, {
    type: 'Q4', cards: ids.map((id) => ({ id, text: id })),
    slots: [1, 2, 3, 4].map((n) => ({ id: 'buoc-' + n, text: 'Bước ' + n })),
  });
  async function place(id: string, slot: number) {
    await page.getByRole('button', { name: id, exact: true }).click();
    await page.getByRole('button', { name: 'Bước ' + slot, exact: true }).click();
  }
  for (const [index, id] of ids.slice(0, 4).entries()) await place(id, index + 1);
  await place('tai-che', 4);
  await place('thu-gom', 2);
  await confidence(page, 3);
  await page.getByRole('button', { name: 'Chốt câu trả lời' }).click();
  const submit = page.getByRole('button', { name: 'Gửi câu trả lời cuối cùng' });
  await expect(submit).toBeDisabled();
  await page.getByRole('button', { name: /Bỏ thẻ lam-sach/ }).click();
  await place('dot-bo', 3);
  await confidence(page, 3);
  await submit.click();
  await expect(page).toHaveURL(/\/study\/debrief$/);
  compareTrace(api.events.values(), trace.events);
  expect(api.locks[0]).toMatchObject({ answer: trace.initialAnswer });
  expect(api.submissions[0]).toMatchObject({ answer: trace.finalAnswer });
});

test('F-07.3 Q5 golden trace preserves the last input time on immediate lock', async ({ page }) => {
  const trace = fixture('q5-flush-at-lock');
  const api = await serveAttempt(page, trace, {
    type: 'Q5', maxChars: 200, segments: [{ type: 'BLANK', id: 'thu-phu', label: 'Thủ phủ' }],
  });
  await confidence(page, 3);
  const blank = page.getByRole('textbox', { name: 'Thủ phủ' });
  await blank.fill('Thành');
  await blank.blur();
  await blank.fill('Thành M');
  const lock = page.getByRole('button', { name: 'Chốt câu trả lời' });
  await expect(lock).toBeEnabled();
  await blank.evaluate((field) => {
    const now = performance.now.bind(performance);
    const fixed = now();
    performance.now = () => fixed;
    try {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'Thành Mẫu');
      field.dispatchEvent(new Event('input', { bubbles: true }));
      [...document.querySelectorAll('button')].find((button) => button.textContent === 'Chốt câu trả lời')!.click();
    } finally {
      performance.now = now;
    }
  });
  await expect(page).toHaveURL(/\/study\/debrief$/);
  const events = compareTrace(api.events.values(), trace.events);
  expect(api.locks[0]).toMatchObject({ answer: trace.initialAnswer, actionTime: { lastAllocatedSequence: trace.actions.lock.lastAllocatedSequence } });
  expect(api.locks[0]!.actionTime.elapsedMs).toBe(events.at(-1)!.elapsedMs);
});
