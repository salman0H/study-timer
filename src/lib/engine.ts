/**
 * Timestamp-based timer engine. Time is never counted with intervals:
 * elapsed = accumulated + (now - segmentStart), so throttled tabs,
 * background phones and reloads stay accurate.
 */
import type { AppData, CognitiveScale, Mode, Phase, Session, StudyTechnique, TimerState } from './types';
import { getData, uid, update } from './store';

const MIN = 60_000;
/** A gap longer than this between ticks means the device slept or the app was closed. */
export const GAP_LIMIT = 3 * MIN;
/** Max unattended runtime for an open-ended stopwatch with zero user input before freezing & asking. */
export const IDLE_STOPWATCH_LIMIT = 3 * 60 * MIN;

let lastUserActivity = Date.now();
export function markUserActivity(now = Date.now()) {
  lastUserActivity = now;
}

export interface FocusSummary {
  sessionId: string;
  subjectId: string | null;
  preQuestion?: string;
  bookTitle?: string;
  isExtra?: boolean;
}

export interface PhaseEnd {
  phase: Phase;
  mode: Mode;
  sessionId?: string;
  subjectId?: string | null;
  preQuestion?: string;
  bookTitle?: string;
  isExtra?: boolean;
}

export interface SessionReflection {
  recallNote?: string;
  difficulty?: CognitiveScale;
  confidence?: CognitiveScale;
}

export interface ExtraReflection {
  bookTitle?: string;
  pagesRead?: number;
  goldenQuote?: string;
}

const endListeners = new Set<(e: PhaseEnd) => void>();
export const onPhaseEnd = (fn: (e: PhaseEnd) => void) => endListeners.add(fn);

/** Tracks the latest focus segment logged in the active cycle (used when resetting after a pause). */
let lastFocusSessionId: string | null = null;

export function targetFor(d: AppData, mode: Mode, phase: Phase, cycle: number): number | null {
  const s = d.settings;
  if (mode === 'stopwatch') return null;
  if (mode === 'countdown') return s.countdownMin * MIN;
  if (phase === 'focus') return s.focusMin * MIN;
  return (cycle > 0 && cycle % s.longEvery === 0 ? s.longBreakMin : s.breakMin) * MIN;
}

const fresh = (d: AppData): TimerState => ({
  mode: d.settings.mode,
  status: 'idle',
  phase: 'focus',
  segStart: null,
  elapsed: 0,
  target: targetFor(d, d.settings.mode, 'focus', 0),
  cycle: 0,
  subjectId: d.settings.subjectId,
  heartbeat: Date.now(),
  ...(d.settings.defaultTechnique ? { technique: d.settings.defaultTechnique } : {}),
});

const isExtraSubject = (d: AppData, subjectId: string | null) =>
  !!subjectId && d.subjects.find((s) => s.id === subjectId)?.category === 'extra';

const buildSession = (t: TimerState, start: number, end: number): Session => ({
  id: uid(),
  subjectId: t.subjectId!,
  start,
  end,
  mode: t.mode,
  ...(t.planId ? { planId: t.planId } : {}),
  ...(t.technique ? { technique: t.technique } : {}),
  ...(t.preQuestion ? { preQuestion: t.preQuestion } : {}),
  ...(t.bookTitle ? { bookTitle: t.bookTitle } : {}),
});

export const timerOf = (d = getData()) => d.timer ?? fresh(d);
export const elapsedOf = (t: TimerState, now = Date.now()) => t.elapsed + (t.status === 'running' && t.segStart ? now - t.segStart : 0);
export const remainingOf = (t: TimerState, now = Date.now()) => (t.target == null ? null : Math.max(0, t.target - elapsedOf(t, now)));

/** Records the running segment [segStart, at) as study time (focus only). Returns the saved session ID if logged. */
function closeSegment(d: AppData, t: TimerState, at: number, recordPauseStart = false): string | undefined {
  if (t.status !== 'running' || t.segStart == null) return undefined;
  const end = Math.max(t.segStart, at);
  let sessionId: string | undefined;
  if (t.phase === 'focus' && t.subjectId && end - t.segStart >= 1000) {
    const session = buildSession(t, t.segStart, end);
    d.sessions.push(session);
    sessionId = session.id;
    lastFocusSessionId = session.id;
  }
  t.elapsed += end - t.segStart;
  t.segStart = null;
  t.status = 'paused';
  t.pausedAt = recordPauseStart && t.phase === 'focus' ? end : null;
  return sessionId;
}

export function start(now = Date.now()) {
  lastUserActivity = now;
  lastTick = now;
  update((d) => {
    const t = timerOf(d);
    if (t.status === 'running') return;
    if (t.status === 'paused' && t.phase === 'focus' && t.pausedAt != null && now - t.pausedAt >= 1000) {
      d.pauses ??= [];
      d.pauses.push({
        id: uid(),
        subjectId: t.subjectId,
        start: t.pausedAt,
        end: now,
        mode: t.mode,
      });
    }
    t.subjectId ??= d.settings.subjectId;
    t.status = 'running';
    t.segStart = now;
    t.pausedAt = null;
    t.heartbeat = now;
    d.timer = t;
  });
}

export function pause(at = Date.now()) {
  update((d) => d.timer && void closeSegment(d, d.timer, at, true));
}

export const toggle = () => (timerOf().status === 'running' ? pause() : start());

/** Resets the timer, saving any running segment. Returns the completed focus summary when a session was logged. */
export function reset(): FocusSummary | null {
  let summary: FocusSummary | null = null;
  update((d) => {
    const t = d.timer;
    if (t) {
      const wasFocus = t.phase === 'focus';
      const closedId = closeSegment(d, t, Date.now(), false);
      const candidate = wasFocus ? closedId ?? lastFocusSessionId : null;
      if (candidate && d.sessions.some((s) => s.id === candidate)) {
        const extra = isExtraSubject(d, t.subjectId);
        summary = {
          sessionId: candidate,
          subjectId: t.subjectId,
          ...(t.preQuestion ? { preQuestion: t.preQuestion } : {}),
          ...(t.bookTitle ? { bookTitle: t.bookTitle } : {}),
          ...(extra ? { isExtra: true } : {}),
        };
      }
    }
    lastFocusSessionId = null;
    d.timer = null;
  });
  return summary;
}

export function setMode(mode: Mode) {
  update((d) => {
    if (d.timer) closeSegment(d, d.timer, Date.now(), false);
    lastFocusSessionId = null;
    d.settings.mode = mode;
    d.timer = null;
  });
}

/** Switching subject mid-run splits the segment so time is attributed correctly. */
export function setSubject(id: string | null) {
  update((d) => {
    d.settings.subjectId = id;
    const sub = id ? d.subjects.find((s) => s.id === id) : undefined;
    const t = d.timer;
    if (!t) {
      if (sub?.category === 'extra' && sub.defaultBookTitle) {
        const next = fresh(d);
        next.subjectId = id;
        next.bookTitle = sub.defaultBookTitle;
        d.timer = next;
      }
      return;
    }
    const wasRunning = t.status === 'running';
    const now = Date.now();
    closeSegment(d, t, now, false);
    t.subjectId = id;
    t.pausedAt = null;
    if (sub?.category === 'extra') {
      if (sub.defaultBookTitle) t.bookTitle = sub.defaultBookTitle;
      else delete t.bookTitle;
    } else {
      delete t.bookTitle;
    }
    if (wasRunning) Object.assign(t, { status: 'running', segStart: now });
  });
}

/** Sets or clears the optional book/activity title for an extracurricular session without full re-render. */
export function setBookTitle(value: string) {
  const clean = value.trim().slice(0, 140);
  const current = timerOf().bookTitle ?? '';
  if (clean === current) return;
  update(
    (d) => {
      if (!d.timer && !clean) return;
      const t = timerOf(d);
      if (clean) t.bookTitle = clean;
      else delete t.bookTitle;
      d.timer = t;
    },
    { silent: true },
  );
}

/** Saves optional extracurricular metadata (book title, pages read, golden quote) on an existing session. */
export function saveExtraReflection(sessionId: string, reflection: ExtraReflection): boolean {
  if (!getData().sessions.some((s) => s.id === sessionId)) return false;
  update((d) => {
    const s = d.sessions.find((x) => x.id === sessionId);
    if (!s) return;
    const title = reflection.bookTitle?.trim().slice(0, 140);
    if (title) s.bookTitle = title;
    else if ('bookTitle' in reflection) delete s.bookTitle;
    if (reflection.pagesRead != null && Number.isInteger(reflection.pagesRead) && reflection.pagesRead >= 0) {
      s.pagesRead = reflection.pagesRead;
    } else if ('pagesRead' in reflection) {
      delete s.pagesRead;
    }
    const quote = reflection.goldenQuote?.trim().slice(0, 1000);
    if (quote) s.goldenQuote = quote;
    else if ('goldenQuote' in reflection) delete s.goldenQuote;
  });
  return true;
}

/** Updates the active study technique, splitting a running focus segment for accurate attribution. */
export function setTechnique(technique: StudyTechnique | undefined) {
  update((d) => {
    if (technique) d.settings.defaultTechnique = technique;
    else delete d.settings.defaultTechnique;
    const t = d.timer;
    if (!t || t.technique === technique) return;
    const split = t.status === 'running' && t.phase === 'focus';
    const now = Date.now();
    if (split) closeSegment(d, t, now);
    if (technique) t.technique = technique;
    else delete t.technique;
    if (split) Object.assign(t, { status: 'running', segStart: now });
  });
}

/** Sets or clears the optional pre-session guiding question without triggering a full UI re-render. */
export function setPreQuestion(value: string) {
  const clean = value.trim().slice(0, 300);
  const current = timerOf().preQuestion ?? '';
  if (clean === current) return;
  update(
    (d) => {
      if (!d.timer && !clean) return;
      const t = timerOf(d);
      if (clean) t.preQuestion = clean;
      else delete t.preQuestion;
      d.timer = t;
    },
    { silent: true },
  );
}

/** Links or clears the scheduled plan ID associated with the active timer. */
export function setActivePlan(planId: string | undefined) {
  update(
    (d) => {
      if (!d.timer && !planId) return;
      const t = timerOf(d);
      if (planId) t.planId = planId;
      else delete t.planId;
      d.timer = t;
    },
    { silent: true },
  );
}

/** Saves optional post-session free-recall text and 1–5 cognitive ratings on an existing session. */
export function saveSessionReflection(sessionId: string, reflection: SessionReflection): boolean {
  if (!getData().sessions.some((s) => s.id === sessionId)) return false;
  update((d) => {
    const s = d.sessions.find((x) => x.id === sessionId);
    if (!s) return;
    const note = reflection.recallNote?.trim().slice(0, 2000);
    if (note) s.recallNote = note;
    else if ('recallNote' in reflection) delete s.recallNote;
    if (reflection.difficulty != null) s.difficulty = reflection.difficulty;
    else if ('difficulty' in reflection) delete s.difficulty;
    if (reflection.confidence != null) s.confidence = reflection.confidence;
    else if ('confidence' in reflection) delete s.confidence;
  });
  return true;
}

/** Moves to the next phase at `at`. Pomodoro auto-starts breaks; focus waits for the user. */
function advance(d: AppData, t: TimerState, at: number, auto: boolean) {
  const wasRunning = t.status === 'running';
  const wasFocus = t.phase === 'focus';
  const subjectId = t.subjectId;
  const preQuestion = t.preQuestion;
  const bookTitle = t.bookTitle;
  const extra = isExtraSubject(d, subjectId);
  const closedId = closeSegment(d, t, at, false);
  const candidate = wasFocus ? closedId ?? lastFocusSessionId : null;
  const sessionId = candidate && d.sessions.some((s) => s.id === candidate) ? candidate : undefined;
  const ended: PhaseEnd = {
    phase: t.phase,
    mode: t.mode,
    ...(sessionId ? { sessionId, subjectId } : {}),
    ...(wasFocus && preQuestion ? { preQuestion } : {}),
    ...(wasFocus && bookTitle ? { bookTitle } : {}),
    ...(wasFocus && extra ? { isExtra: true } : {}),
  };
  if (wasFocus) {
    delete t.preQuestion;
    delete t.bookTitle;
    lastFocusSessionId = null;
  }
  t.pausedAt = null;
  if (t.mode === 'pomodoro') {
    if (wasFocus) t.cycle += 1;
    t.phase = wasFocus ? 'break' : 'focus';
    t.elapsed = 0;
    t.target = targetFor(d, t.mode, t.phase, t.cycle);
    const run = auto ? t.phase === 'break' : wasRunning;
    t.status = run ? 'running' : 'paused';
    t.segStart = run ? at : null;
  } else {
    Object.assign(t, { status: 'idle', elapsed: 0, segStart: null, pausedAt: null, target: targetFor(d, t.mode, 'focus', 0) });
  }
  if (auto) queueMicrotask(() => endListeners.forEach((fn) => fn(ended)));
}

export function skip() {
  update((d) => {
    const t = timerOf(d);
    if (t.mode !== 'pomodoro') return;
    d.timer = t;
    advance(d, t, Date.now(), false);
  });
}

let lastTick = 0;

/**
 * Called frequently by the UI. Completes phases at their exact end time
 * (even if detected late) and reports sleep/closed gaps.
 */
export function tick(now = Date.now()): { gapFrom: number; gapTo: number } | null {
  const d = getData();
  const t = d.timer;
  if (!t || t.status !== 'running') {
    // Keep lastTick at 0 while idle so a reloaded or cloud-synced running timer always checks t.heartbeat.
    lastTick = 0;
    return null;
  }
  const prev = lastTick ? Math.min(lastTick, t.heartbeat || lastTick) : (t.heartbeat || t.segStart || now);
  lastTick = now;

  if (now - prev > GAP_LIMIT) {
    // Freeze at the last moment we know the user was here; let the UI ask.
    const freezeAt = Math.max(t.segStart ?? prev, prev);
    update((x) => x.timer && void closeSegment(x, x.timer, freezeAt));
    return { gapFrom: freezeAt, gapTo: now };
  }

  // Prevent an unattended stopwatch (e.g. WakeLock keeping tab alive overnight) from logging ghost hours.
  if (t.mode === 'stopwatch' && now - lastUserActivity > IDLE_STOPWATCH_LIMIT) {
    const freezeAt = Math.max(t.segStart ?? lastUserActivity, lastUserActivity);
    lastUserActivity = now;
    update((x) => x.timer && void closeSegment(x, x.timer, freezeAt));
    return { gapFrom: freezeAt, gapTo: now };
  }

  let changed = false;
  for (let guard = 0; guard < 20; guard++) {
    const cur = d.timer!;
    if (cur.status !== 'running' || cur.target == null || cur.segStart == null) break;
    const endAt = cur.segStart + (cur.target - cur.elapsed);
    if (now < endAt) break;
    advance(d, cur, endAt, true);
    changed = true;
  }
  if (changed) update(() => {});
  else if (now - t.heartbeat > 15_000) update((x) => x.timer && (x.timer.heartbeat = now), { silent: true, localOnly: true });
  return null;
}

/** After a gap: optionally keep it as study time. Timer stays paused. */
export function resolveGap(from: number, to: number, keep: boolean) {
  update((d) => {
    const t = d.timer;
    if (!keep || !t || t.phase !== 'focus' || !t.subjectId) return;
    const session = buildSession(t, from, to);
    d.sessions.push(session);
    lastFocusSessionId = session.id;
    t.elapsed += to - from;
  });
}
