/**
 * Timestamp-based timer engine. Time is never counted with intervals:
 * elapsed = accumulated + (now - segmentStart), so throttled tabs,
 * background phones and reloads stay accurate.
 */
import type { AppData, Mode, Phase, TimerState } from './types';
import { getData, uid, update } from './store';

const MIN = 60_000;
/** A gap longer than this between ticks means the device slept or the app was closed. */
export const GAP_LIMIT = 3 * MIN;

type PhaseEnd = { phase: Phase; mode: Mode };
const endListeners = new Set<(e: PhaseEnd) => void>();
export const onPhaseEnd = (fn: (e: PhaseEnd) => void) => endListeners.add(fn);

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
});

export const timerOf = (d = getData()) => d.timer ?? fresh(d);
export const elapsedOf = (t: TimerState, now = Date.now()) => t.elapsed + (t.status === 'running' && t.segStart ? now - t.segStart : 0);
export const remainingOf = (t: TimerState, now = Date.now()) => (t.target == null ? null : Math.max(0, t.target - elapsedOf(t, now)));

/** Records the running segment [segStart, at) as study time (focus only). */
function closeSegment(d: AppData, t: TimerState, at: number) {
  if (t.status !== 'running' || t.segStart == null) return;
  const end = Math.max(t.segStart, at);
  if (t.phase === 'focus' && t.subjectId && end - t.segStart >= 1000) {
    d.sessions.push({ id: uid(), subjectId: t.subjectId, start: t.segStart, end, mode: t.mode });
  }
  t.elapsed += end - t.segStart;
  t.segStart = null;
  t.status = 'paused';
}

export function start(now = Date.now()) {
  update((d) => {
    const t = timerOf(d);
    if (t.status === 'running') return;
    t.subjectId ??= d.settings.subjectId;
    t.status = 'running';
    t.segStart = now;
    t.heartbeat = now;
    d.timer = t;
  });
}

export function pause(at = Date.now()) {
  update((d) => d.timer && closeSegment(d, d.timer, at));
}

export const toggle = () => (timerOf().status === 'running' ? pause() : start());

export function reset() {
  update((d) => {
    if (d.timer) closeSegment(d, d.timer, Date.now());
    d.timer = null;
  });
}

export function setMode(mode: Mode) {
  update((d) => {
    if (d.timer) closeSegment(d, d.timer, Date.now());
    d.settings.mode = mode;
    d.timer = null;
  });
}

/** Switching subject mid-run splits the segment so time is attributed correctly. */
export function setSubject(id: string | null) {
  update((d) => {
    d.settings.subjectId = id;
    const t = d.timer;
    if (!t) return;
    const wasRunning = t.status === 'running';
    const now = Date.now();
    closeSegment(d, t, now);
    t.subjectId = id;
    if (wasRunning) Object.assign(t, { status: 'running', segStart: now });
  });
}

/** Moves to the next phase at `at`. Pomodoro auto-starts breaks; focus waits for the user. */
function advance(d: AppData, t: TimerState, at: number, auto: boolean) {
  const wasRunning = t.status === 'running';
  closeSegment(d, t, at);
  const ended: PhaseEnd = { phase: t.phase, mode: t.mode };
  if (t.mode === 'pomodoro') {
    if (t.phase === 'focus') t.cycle += 1;
    t.phase = t.phase === 'focus' ? 'break' : 'focus';
    t.elapsed = 0;
    t.target = targetFor(d, t.mode, t.phase, t.cycle);
    const run = auto ? t.phase === 'break' : wasRunning;
    t.status = run ? 'running' : 'paused';
    t.segStart = run ? at : null;
  } else {
    Object.assign(t, { status: 'idle', elapsed: 0, segStart: null, target: targetFor(d, t.mode, 'focus', 0) });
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
    lastTick = now;
    return null;
  }
  const prev = lastTick || t.heartbeat;
  lastTick = now;

  if (now - prev > GAP_LIMIT) {
    // Freeze at the last moment we know the user was here; let the UI ask.
    update((x) => x.timer && closeSegment(x, x.timer, prev));
    return { gapFrom: prev, gapTo: now };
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
  else if (now - t.heartbeat > 15_000) update((x) => x.timer && (x.timer.heartbeat = now), { silent: true });
  return null;
}

/** After a gap: optionally keep it as study time. Timer stays paused. */
export function resolveGap(from: number, to: number, keep: boolean) {
  update((d) => {
    const t = d.timer;
    if (!keep || !t || t.phase !== 'focus' || !t.subjectId) return;
    d.sessions.push({ id: uid(), subjectId: t.subjectId, start: from, end: to, mode: t.mode });
    t.elapsed += to - from;
  });
}
