import { studyExamples as examples } from '@logina/contracts/examples';
import { STUDY_ERRORS, STUDY_ROUTES, type ActivePhase, type Answer, type ClientEvent, type Draft, type EvaluationView, type ParticipantQuestion, type SessionView, type StudyErrorCode } from '@logina/contracts/study';
import { StudyApiError, type RequestFor, type StudyApi } from '../study-api';

const questions = [examples.taskQ1Initial.question, examples.taskQ4Initial.question, examples.taskQ5Initial.question];
const scenarios = ['happy', 'slow', 'flaky', 'challenge-fails', 'conflict', 'expire-soon', 'blocked', 'closed'] as const;
type Scenario = (typeof scenarios)[number];
type FakeState = {
  session: SessionView | null;
  index: number;
  draft: { value: Draft; seq: number } | null;
  evaluation: { value: EvaluationView['draft']; seq: number } | null;
  delivered: boolean;
  challengeFailures: number;
  mutations: number;
  conflict: boolean;
};

const initialState: FakeState = {
  session: null, index: 0, draft: null, evaluation: null, delivered: false,
  challengeFailures: 0, mutations: 0, conflict: false,
};

export function createBrowserFakeStudyApi() {
  const selected = new URLSearchParams(location.search).get('scenario');
  const key = 'logina.study.fake.scenario';
  if (selected) sessionStorage.setItem(key, selected);
  return createFakeStudyApi(selected ?? sessionStorage.getItem(key) ?? 'happy', localStorage);
}

export function createFakeStudyApi(scenarioName = 'happy', storage?: Storage): StudyApi {
  const scenario: Scenario = scenarios.find((value) => value === scenarioName) ?? 'happy';
  const storageKey = 'logina.study.fake.' + scenario;
  let state = structuredClone(initialState);
  type Replay = { route: string; body: string };
  const operations = new Map<string, Replay>();
  const transient = new Set<string>();

  function load() {
    try {
      const stored = storage?.getItem(storageKey);
      if (stored) state = JSON.parse(stored) as FakeState;
    } catch { /* Storage is optional for the synthetic API. */ }
  }

  function persist() {
    try { storage?.setItem(storageKey, JSON.stringify(state)); } catch { /* The in-memory fake still works. */ }
  }

  function error(code: StudyErrorCode): never {
    const definition = STUDY_ERRORS[code];
    throw new StudyApiError(definition.status, {
      code, message: '', retryable: definition.retryable,
      ...(code === 'VERSION_CONFLICT' && { currentStateVersion: state.session?.stateVersion }),
    });
  }

  const now = () => new Date().toISOString();
  const ack = (events: readonly ClientEvent[]) => ({ acceptedIds: events.map(({ eventId }) => eventId), duplicateIds: [], rejected: [] });
  const question = () => questions[state.index]!;
  function transition(patch: Partial<SessionView>) {
    const session = state.session!;
    state.session = { ...session, ...patch, serverNow: now(), stateVersion: session.stateVersion + 1 };
    persist();
    return state.session;
  }
  function end(endReason: SessionView['endReason'], stage: 'DEBRIEF' | 'COMPLETE' = 'DEBRIEF') {
    return transition({
      status: 'ENDED', stage, endReason, currentAttemptId: null, currentPhase: null, currentEvaluationAttemptId: null,
    });
  }
  function current(allowBlocked = false) {
    const session = state.session;
    if (!session) return error('SESSION_NOT_FOUND');
    if (session.access === 'BLOCKED' && !allowBlocked) return error('SESSION_BLOCKED');
    if (session.expiresAt && session.status !== 'ENDED' && Date.parse(session.expiresAt) <= Date.now()) return end('EXPIRED');
    return { ...session, serverNow: now() };
  }
  function checkVersion(baseVersion: number) {
    if (baseVersion !== current().stateVersion) error('VERSION_CONFLICT');
  }
  function active(stage: 'TASK' | 'EVALUATION') {
    const session = current();
    if (session.status === 'ENDED') return error('SESSION_ENDED');
    if (session.status === 'PAUSED') return error('SESSION_PAUSED');
    if (session.status !== 'ACTIVE' || session.stage !== stage) return error('INVALID_PHASE');
    return session;
  }
  function attempt(attemptId: string, phases?: readonly ActivePhase[]) {
    const session = active('TASK');
    if (session.currentAttemptId !== attemptId || (phases && !phases.includes(session.currentPhase!))) error('INVALID_PHASE');
    return session;
  }
  function advance(skipped = false) {
    const session = current();
    state.index += 1;
    state.draft = null;
    state.evaluation = null;
    const counts = { completedCount: session.completedCount + Number(!skipped), skippedCount: session.skippedCount + Number(skipped) };
    if (state.index >= questions.length) {
      return transition({ ...counts, status: 'ENDED', stage: 'DEBRIEF', endReason: 'COMPLETED', currentPhase: null, currentAttemptId: null, currentEvaluationAttemptId: null });
    }
    return transition({ ...counts, stage: 'TASK', currentPhase: 'INITIAL_ANSWERING', currentAttemptId: question().attemptId, currentEvaluationAttemptId: null });
  }
  function requireAnswer(answer: Answer, confidence: number) {
    const { interaction, confidenceLevels } = question();
    if (!confidenceLevels.includes(confidence) || answer.type !== interaction.type) return error('INVALID_ANSWER');
    if (interaction.type === 'Q1' && answer.type === 'Q1' && !interaction.options.some(({ id }) => id === answer.optionId)) return error('INVALID_ANSWER');
    if (interaction.type === 'Q4' && answer.type === 'Q4' && (!interaction.slots.every(({ id }) => interaction.cards.some((card) => card.id === answer.placements[id])) || new Set(Object.values(answer.placements)).size !== 4)) return error('INVALID_ANSWER');
    if (interaction.type === 'Q5' && answer.type === 'Q5' && !interaction.segments.every((part) => {
      if (part.type === 'TEXT') return true;
      const text = answer.responses[part.id];
      return text && text.trim() && text.length <= interaction.maxChars;
    })) return error('INVALID_ANSWER');
  }
  function eligibleForm(form: typeof examples.forms.formA, version: string, acknowledgements: Record<string, boolean>) {
    if (version !== form.version || form.statements.some(({ required, id }) => required && acknowledgements[id] !== true)) error('INVALID_CONSENT_VERSION');
  }
  function replay<T>(route: string, request: unknown, key: string | undefined, handle: () => T, result: () => T): T {
    if (!key) return error('IDEMPOTENCY_KEY_REQUIRED');
    const body = JSON.stringify(request);
    const old = operations.get(key);
    if (old) {
      if (old.route !== route || old.body !== body) return error('IDEMPOTENCY_KEY_REUSED');
      return result();
    }
    if (!transient.has(key)) {
      state.mutations++;
      transient.add(key);
      if (scenario === 'flaky' && state.mutations % 3 === 0) return error('TEMPORARY_UNAVAILABLE');
    }
    if (scenario === 'conflict' && !state.conflict && route !== 'createSession') {
      state.conflict = true;
      transition({});
      return error('VERSION_CONFLICT');
    }
    const value = handle();
    operations.set(key, { route, body });
    return value;
  }
  function response() { return { session: current() }; }
  function withAck(events: readonly ClientEvent[]) { return { ...response(), eventAck: ack(events) }; }

  const api: StudyApi = {
    async getInformation() { return { ...examples.information, collectionOpen: scenario !== 'closed' }; },
    async getForms() { return examples.forms; },
    async getAbout() { return examples.about; },
    async getSession() { return { session: current(true) }; },
    async getCode() { current(); return examples.code; },
    async createSession(req, key) {
      return replay('createSession', req, key, () => {
        if (scenario === 'closed') return error('COLLECTION_CLOSED');
        if (state.session) return error('ALREADY_EXISTS');
        if (!req.eligibility.isAdult || !req.eligibility.isUniversityStudent) return error('NOT_ELIGIBLE');
        const info = examples.information;
        if (req.studyId !== info.studyId || req.studyVersion !== info.studyVersion || req.informationVersion !== info.informationVersion) return error('INVALID_CONSENT_VERSION');
        eligibleForm(examples.forms.formA, req.consent.consentVersion, req.consent.acknowledgements);
        state.session = { ...examples.sessionCreated.session, serverNow: now(), totalQuestions: questions.length };
        persist();
        return { ...response(), ...examples.code };
      }, () => ({ ...response(), ...examples.code }));
    },
    async start(req, key) {
      return replay('start', req, key, () => {
        const session = current();
        if (session.status !== 'CREATED' || session.stage !== 'INSTRUCTIONS') return error('INVALID_PHASE');
        checkVersion(req.baseVersion);
        if (scenario === 'closed') return error('COLLECTION_CLOSED');
        const ttl = scenario === 'expire-soon' ? 60_000 : examples.information.maxMinutes * 60_000;
        transition({ status: 'ACTIVE', stage: 'TASK', startedAt: now(), expiresAt: new Date(Date.now() + ttl).toISOString(), currentAttemptId: question().attemptId, currentPhase: 'INITIAL_ANSWERING' });
        return response();
      }, response);
    },
    async getTask() {
      const session = active('TASK');
      const template = question();
      const phase = session.currentPhase!;
      const currentQuestion: ParticipantQuestion = {
        ...template, questionIndex: state.index + 1, totalQuestions: questions.length, phase,
        draft: state.draft?.value ?? template.draft, draftSeq: state.draft?.seq ?? 0,
        challenge: phase === 'RECONSIDERATION' ? examples.challenge.challenge : null,
      };
      return { session, question: currentQuestion };
    },
    async saveDraft(req) {
      attempt(req.attemptId, [req.phase]);
      const seq = state.draft?.seq ?? 0;
      if (req.draft.answer.type !== question().type) return error('INVALID_ANSWER');
      if (req.draftSeq <= seq) return { accepted: false, draftSeq: seq };
      state.draft = { value: req.draft, seq: req.draftSeq };
      persist();
      return { accepted: true, draftSeq: req.draftSeq };
    },
    async lock(req, key) {
      return replay('lock', req, key, () => {
        attempt(req.attemptId, ['INITIAL_ANSWERING']);
        checkVersion(req.baseVersion);
        requireAnswer(req.answer, req.confidence);
        if (state.index === 0) {
          state.draft = { value: { answer: req.answer, confidence: null }, seq: 0 };
          transition({ currentPhase: 'CHALLENGE_PENDING' });
        } else advance();
        return withAck(req.pendingEvents);
      }, () => withAck(req.pendingEvents));
    },
    async challenge(req, key) {
      const challenge = () => ({ ...response(), challenge: examples.challenge.challenge });
      return replay('challenge', req, key, () => {
        const session = attempt(req.attemptId, ['CHALLENGE_PENDING', 'RECONSIDERATION']);
        if (session.currentPhase === 'RECONSIDERATION') return challenge();
        if (scenario === 'challenge-fails' && state.challengeFailures < 3) {
          state.challengeFailures++;
          persist();
          return error('TEMPORARY_UNAVAILABLE');
        }
        state.delivered = true;
        transition({ currentPhase: 'RECONSIDERATION' });
        return challenge();
      }, () => { attempt(req.attemptId, ['RECONSIDERATION']); return challenge(); });
    },
    async submit(req, key) {
      return replay('submit', req, key, () => {
        attempt(req.attemptId, ['RECONSIDERATION']);
        checkVersion(req.baseVersion);
        requireAnswer(req.answer, req.confidence);
        state.draft = null;
        transition({ stage: 'EVALUATION', currentAttemptId: null, currentPhase: null, currentEvaluationAttemptId: req.attemptId });
        return withAck(req.pendingEvents);
      }, () => withAck(req.pendingEvents));
    },
    async skip(req, key) {
      return replay('skip', req, key, () => {
        attempt(req.attemptId);
        checkVersion(req.baseVersion);
        advance(true);
        return withAck(req.pendingEvents);
      }, () => withAck(req.pendingEvents));
    },
    async sendEvents(req) { current(); return ack(req.events); },
    async getEvaluation() {
      const session = active('EVALUATION');
      const template = examples.evaluation.evaluation;
      return { session, evaluation: { ...template, draft: state.evaluation?.value ?? template.draft, draftSeq: state.evaluation?.seq ?? 0 } };
    },
    async saveEvaluationDraft(req) {
      if (active('EVALUATION').currentEvaluationAttemptId !== req.attemptId) return error('INVALID_PHASE');
      const seq = state.evaluation?.seq ?? 0;
      if (req.draftSeq <= seq) return { accepted: false, draftSeq: seq };
      state.evaluation = { value: { intent: req.intent, explanation: req.explanation }, seq: req.draftSeq };
      persist();
      return { accepted: true, draftSeq: req.draftSeq };
    },
    async submitEvaluation(req, key) {
      return replay('submitEvaluation', req, key, () => {
        if (active('EVALUATION').currentEvaluationAttemptId !== req.attemptId) return error('INVALID_PHASE');
        checkVersion(req.baseVersion);
        if (req.decision === 'SUBMITTED' ? !req.intent : req.intent !== null || req.explanation !== null) return error('VALIDATION_FAILED');
        advance();
        return withAck(req.pendingEvents);
      }, () => withAck(req.pendingEvents));
    },
    async pause(req, key) {
      return replay('pause', req, key, () => {
        const session = current();
        if (session.status === 'ENDED') return error('SESSION_ENDED');
        if (session.status !== 'ACTIVE') return error('INVALID_PHASE');
        checkVersion(req.baseVersion);
        transition({ status: 'PAUSED' });
        return withAck(req.pendingEvents);
      }, () => withAck(req.pendingEvents));
    },
    async resume(req, key) {
      return replay('resume', req, key, () => {
        const session = current();
        if (session.status === 'ENDED') return error('SESSION_ENDED');
        if (session.status !== 'PAUSED') return error('INVALID_PHASE');
        checkVersion(req.baseVersion);
        transition({ status: 'ACTIVE' });
        return response();
      }, response);
    },
    async exit(req, key) {
      return replay('exit', req, key, () => {
        const { status } = current();
        if (status === 'ENDED') return error('SESSION_ENDED');
        checkVersion(req.baseVersion);
        end('EXITED', status === 'CREATED' ? 'COMPLETE' : 'DEBRIEF');
        return withAck(req.pendingEvents);
      }, () => withAck(req.pendingEvents));
    },
    async getDebrief() {
      const session = current();
      if (session.status !== 'ENDED') return error('INVALID_PHASE');
      return { session, debrief: { ...examples.debrief.debrief, items: state.delivered ? examples.debrief.debrief.items : [] } };
    },
    async acknowledgeDebrief(req, key) {
      return replay('acknowledgeDebrief', req, key, () => {
        if (current().stage !== 'DEBRIEF') return error('INVALID_PHASE');
        checkVersion(req.baseVersion);
        if (req.debriefVersion !== examples.debrief.debrief.debriefVersion) return error('VALIDATION_FAILED');
        transition({ stage: scenario === 'blocked' ? 'COMPLETE' : 'FINAL_CONSENT', debriefStatus: 'ACKNOWLEDGED', ...(scenario === 'blocked' && { access: 'BLOCKED' }) });
        return { session: current(true) };
      }, () => ({ session: current(true) }));
    },
    async getFinalForm() {
      const session = current();
      if (session.stage !== 'FINAL_CONSENT') return error('INVALID_PHASE');
      return { session, formB: examples.forms.formB };
    },
    async finalConsent(req, key) {
      return replay('finalConsent', req, key, () => {
        if (current().stage !== 'FINAL_CONSENT') return error('INVALID_PHASE');
        checkVersion(req.baseVersion);
        if (req.consentVersion !== examples.forms.formB.version) return error('INVALID_CONSENT_VERSION');
        if (req.decision === 'ACCEPTED') eligibleForm(examples.forms.formB, req.consentVersion, req.acknowledgements);
        transition({ stage: 'COMPLETE', formB: req.decision });
        return response();
      }, response);
    },
    async getCompletion() {
      const session = current();
      if (session.stage !== 'COMPLETE') return error('INVALID_PHASE');
      return { session, completion: examples.complete.completion };
    },
  };

  function wrap<N extends keyof StudyApi>(name: N) {
    return async (request: RequestFor<N>, key?: string) => {
      if (storage && typeof navigator !== 'undefined' && !navigator.onLine) throw new TypeError('Offline');
      if (scenario === 'slow') await new Promise((resolve) => setTimeout(resolve, 1500));
      load();
      const body = STUDY_ROUTES[name].request?.safeParse(request);
      // The real API names a wrong answer on its own (routes/parse.ts).
      if (body && !body.success) return error(body.error.issues.every(({ path }) => path[0] === 'answer') ? 'INVALID_ANSWER' : 'VALIDATION_FAILED');
      return structuredClone(await api[name](request, key));
    };
  }
  return Object.fromEntries((Object.keys(api) as (keyof StudyApi)[]).map((name) => [name, wrap(name)])) as unknown as StudyApi;
}
