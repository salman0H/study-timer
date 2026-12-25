import type {
  AppData,
  CognitiveScale,
  MasteryLevel,
  Mode,
  PauseGap,
  Plan,
  PlanChunk,
  PlanInput,
  PlanKind,
  PlanStatus,
  Session,
  StudyTechnique,
  Subject,
  SubjectCategory,
  TimerState,
} from './types';
import { defaultSettings, PALETTE, uid } from './model';
import { jToDate, parseJ } from './jalali';

type Any = Record<string, any>;
const MODES: readonly Mode[] = ['stopwatch', 'pomodoro', 'countdown'];
const STATUSES: readonly PlanStatus[] = ['pending', 'done', 'partial', 'missed', 'dropped'];
const CATEGORIES: readonly SubjectCategory[] = ['study', 'extra'];
const TECHNIQUES: readonly StudyTechnique[] = [
  'retrieval',
  'spaced_review',
  'interleaved',
  'self_explain',
  'elaboration',
  'dual_coding',
  'passive_read',
];
const MASTERIES: readonly MasteryLevel[] = ['novice', 'intermediate', 'mastered'];
const PLAN_KINDS: readonly PlanKind[] = ['initial', 'review'];

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : NaN);
const ts = (v: unknown) => (typeof v === 'number' ? v : Date.parse(String(v)));
const asEnum = <T extends string>(list: readonly T[], v: unknown): T | undefined =>
  typeof v === 'string' && list.includes(v as T) ? (v as T) : undefined;
const asScale = (v: unknown): CognitiveScale | undefined =>
  typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 5 ? (v as CognitiveScale) : undefined;
const asText = (v: unknown, max: number): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const s = v.trim().slice(0, max);
  return s || undefined;
};
const asNonNegInt = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : undefined;
const asPosTs = (v: unknown): number | undefined => {
  if (v == null || typeof v === 'boolean') return undefined;
  const n = ts(v);
  return n > 0 ? n : undefined;
};
const asChunks = (v: unknown): PlanChunk[] | undefined => {
  if (!Array.isArray(v)) return undefined;
  const out: PlanChunk[] = [];
  for (const c of v) {
    const isObj = typeof c === 'object' && c !== null;
    const text = typeof c === 'string' ? asText(c, 160) : isObj ? asText(c.text, 160) : undefined;
    if (text) out.push({ id: isObj && c.id ? String(c.id) : uid(), text, done: isObj ? !!c.done : false });
  }
  return out.length ? out : undefined;
};
const asIntervals = (v: unknown): number[] | undefined => {
  if (!Array.isArray(v)) return undefined;
  const out = v.filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 365);
  return out.length ? [...new Set(out)].sort((a, b) => a - b) : undefined;
};

/** Accepts a v2 backup or the legacy v1 study-data.json and returns clean v2 data. */
export function normalizeBackup(raw: Any): AppData | null {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.subjects)) return null;
  const subjects: Subject[] = raw.subjects
    .filter((s: Any) => s?.id && s?.name)
    .map((s: Any, i: number) => {
      const category = asEnum(CATEGORIES, s.category);
      const defaultBookTitle = asText(s.defaultBookTitle, 140);
      const totalPages = asNonNegInt(s.totalPages);
      const activityNote = asText(s.activityNote, 300);
      const examDate = asPosTs(s.examDate);
      const mastery = asEnum(MASTERIES, s.mastery);
      return {
        id: String(s.id),
        name: String(s.name).slice(0, 60),
        color: s.color || PALETTE[i % PALETTE.length],
        ...(category === 'extra' ? { category: 'extra' as const } : {}),
        ...(defaultBookTitle !== undefined ? { defaultBookTitle } : {}),
        ...(totalPages !== undefined ? { totalPages } : {}),
        ...(activityNote !== undefined ? { activityNote } : {}),
        archived: !!s.archived,
        ...(examDate !== undefined ? { examDate } : {}),
        ...(mastery !== undefined ? { mastery } : {}),
      };
    });

  const sessions: Session[] = (raw.sessions ?? [])
    .map((s: Any): Session | null => {
      const start = ts(s.start ?? s.startedAt);
      const end = s.end != null ? ts(s.end) : start + num(s.durationSec) * 1000;
      if (!(start > 0) || !(end > start)) return null;
      const planId = asText(s.planId, 80);
      const technique = asEnum(TECHNIQUES, s.technique);
      const preQuestion = asText(s.preQuestion, 300);
      const recallNote = asText(s.recallNote, 2000);
      const difficulty = asScale(s.difficulty);
      const confidence = asScale(s.confidence);
      const bookTitle = asText(s.bookTitle, 140);
      const pagesRead = asNonNegInt(s.pagesRead);
      const goldenQuote = asText(s.goldenQuote, 1000);
      return {
        id: String(s.id || uid()),
        subjectId: String(s.subjectId),
        start,
        end,
        mode: MODES.includes(s.mode) ? s.mode : 'stopwatch',
        ...(planId !== undefined ? { planId } : {}),
        ...(technique !== undefined ? { technique } : {}),
        ...(preQuestion !== undefined ? { preQuestion } : {}),
        ...(recallNote !== undefined ? { recallNote } : {}),
        ...(difficulty !== undefined ? { difficulty } : {}),
        ...(confidence !== undefined ? { confidence } : {}),
        ...(bookTitle !== undefined ? { bookTitle } : {}),
        ...(pagesRead !== undefined ? { pagesRead } : {}),
        ...(goldenQuote !== undefined ? { goldenQuote } : {}),
      };
    })
    .filter((x: Session | null): x is Session => x !== null);

  const pauses: PauseGap[] = Array.isArray(raw.pauses)
    ? raw.pauses
        .map((p: Any): PauseGap | null => {
          const start = ts(p?.start);
          const end = ts(p?.end);
          if (!(start > 0) || !(end > start)) return null;
          return {
            id: String(p.id || uid()),
            subjectId: p.subjectId ? String(p.subjectId) : null,
            start,
            end,
            mode: MODES.includes(p.mode) ? p.mode : 'stopwatch',
          };
        })
        .filter((x: PauseGap | null): x is PauseGap => x !== null)
    : [];

  const plans: Plan[] = (raw.plans ?? [])
    .map((p: Any): Plan | null => {
      let { start, end } = p;
      if (start == null && p.jalaliDate) {
        const j = parseJ(p.jalaliDate);
        if (!j) return null;
        start = jToDate(j, p.startTime).getTime();
        end = jToDate(j, p.endTime).getTime();
      }
      if (!(start > 0) || !(end > start)) return null;
      const status = p.status === 'completed' ? 'done' : STATUSES.includes(p.status) ? p.status : 'pending';
      const kind = asEnum(PLAN_KINDS, p.kind);
      const technique = asEnum(TECHNIQUES, p.technique);
      const chunks = asChunks(p.chunks);
      const topicKey = asText(p.topicKey, 120);
      const reviewStep = asNonNegInt(p.reviewStep);
      const sourcePlanId = asText(p.sourcePlanId, 80);
      return {
        id: String(p.id || uid()),
        subjectId: String(p.subjectId),
        title: String(p.title || ''),
        start,
        end,
        status,
        ...(kind !== undefined ? { kind } : {}),
        ...(technique !== undefined ? { technique } : {}),
        ...(chunks !== undefined ? { chunks } : {}),
        ...(topicKey !== undefined ? { topicKey } : {}),
        ...(reviewStep !== undefined ? { reviewStep } : {}),
        ...(sourcePlanId !== undefined ? { sourcePlanId } : {}),
      };
    })
    .filter((x: Plan | null): x is Plan => x !== null);

  const defaults = defaultSettings();
  const s = raw.settings ?? {};
  const settings = {
    ...defaults,
    ...(raw.version === 2
      ? s
      : { lang: s.lang, theme: s.theme, focusMin: s.pomodoroMinutes ?? 25, countdownMin: s.customMinutes ?? 45, subjectId: s.selectedSubjectId ?? null }),
  };
  if (!MODES.includes(settings.mode)) settings.mode = 'stopwatch';
  if (typeof settings.enableCognitivePrompts !== 'boolean') settings.enableCognitivePrompts = defaults.enableCognitivePrompts;
  const defaultTechnique = asEnum(TECHNIQUES, settings.defaultTechnique);
  if (defaultTechnique) settings.defaultTechnique = defaultTechnique;
  else delete settings.defaultTechnique;
  settings.spacingIntervalsDays = asIntervals(settings.spacingIntervalsDays) ?? defaults.spacingIntervalsDays;
  const googleClientId = asText(settings.googleClientId, 200);
  if (googleClientId) settings.googleClientId = googleClientId;
  else delete settings.googleClientId;

  // Preserve active v2 timer while stripping malformed optional metadata.
  const timer: TimerState | null = raw.version === 2 && raw.timer && typeof raw.timer === 'object' ? { ...raw.timer } : null;
  if (timer) {
    const technique = asEnum(TECHNIQUES, timer.technique);
    const preQuestion = asText(timer.preQuestion, 300);
    const planId = asText(timer.planId, 80);
    const bookTitle = asText(timer.bookTitle, 140);
    const pausedAt = asPosTs(timer.pausedAt);
    if (technique) timer.technique = technique;
    else delete timer.technique;
    if (preQuestion) timer.preQuestion = preQuestion;
    else delete timer.preQuestion;
    if (planId) timer.planId = planId;
    else delete timer.planId;
    if (bookTitle) timer.bookTitle = bookTitle;
    else delete timer.bookTitle;
    timer.pausedAt = pausedAt ?? null;
  }

  return { version: 2, settings, subjects, sessions, pauses, plans, timer, updatedAt: num(raw.updatedAt) || Date.now() };
}

/** Plain JSON schedule: [{ subject, title, jalaliDate, startTime, endTime, kind?, technique?, chunks? }]. */
function fromJsonItems(items: Any[]): PlanInput[] {
  return items
    .map((it): PlanInput | null => {
      const j = parseJ(String(it.jalaliDate ?? it.date ?? ''));
      const day = j ? null : it.date ? new Date(it.date) : null;
      const at = (t: string) => (j ? jToDate(j, t) : day ? new Date(day.getFullYear(), day.getMonth(), day.getDate(), ...(t.split(':').map(Number) as [number, number])) : null);
      const s = it.startTime && at(String(it.startTime));
      const e = it.endTime && at(String(it.endTime));
      if (!s || !e || !(e.getTime() > s.getTime()) || !it.subject) return null;
      const kind = asEnum(PLAN_KINDS, it.kind);
      const technique = asEnum(TECHNIQUES, it.technique);
      const chunks = asChunks(it.chunks);
      return {
        subject: String(it.subject),
        title: String(it.title ?? ''),
        start: s.getTime(),
        end: e.getTime(),
        ...(kind !== undefined ? { kind } : {}),
        ...(technique !== undefined ? { technique } : {}),
        ...(chunks !== undefined ? { chunks } : {}),
      };
    })
    .filter((x): x is PlanInput => !!x);
}

/** Minimal RFC 5545 reader: VEVENT with DTSTART/DTEND/SUMMARY/DESCRIPTION. */
export function parseICS(text: string): PlanInput[] {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const out: PlanInput[] = [];
  let ev: Any | null = null;
  const toMs = (v: string) => {
    const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
    if (!m) return NaN;
    const [y, mo, d, h = '0', mi = '0', se = '0'] = m.slice(1);
    const args = [+y, +mo - 1, +d, +h, +mi, +se] as const;
    return m[7] ? Date.UTC(...args) : new Date(...args).getTime();
  };
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') ev = {};
    else if (line === 'END:VEVENT' && ev) {
      if (ev.start && ev.end > ev.start && ev.summary) out.push({ subject: ev.summary, title: ev.description ?? '', start: ev.start, end: ev.end });
      ev = null;
    } else if (ev) {
      const i = line.indexOf(':');
      const key = line.slice(0, i).split(';')[0];
      const val = line.slice(i + 1).replace(/\\n/g, ' ').replace(/\\([,;\\])/g, '$1').trim();
      if (key === 'DTSTART') ev.start = toMs(val);
      else if (key === 'DTEND') ev.end = toMs(val);
      else if (key === 'SUMMARY') ev.summary = val;
      else if (key === 'DESCRIPTION') ev.description = val.slice(0, 120);
    }
  }
  return out;
}

/** Finds free study windows (>= minMs) across the next `days` days given busy calendar intervals. */
export function findFreeSlots(
  busy: { start: number; end: number }[],
  { days = 7, startHour = 8, endHour = 22, minMs = 30 * 60_000 } = {},
): { start: number; end: number }[] {
  const now = Date.now();
  const base = new Date();
  base.setHours(0, 0, 0, 0);
  const free: { start: number; end: number }[] = [];

  for (let i = 0; i < days; i++) {
    const dayStart = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i, startHour, 0).getTime();
    const dayEnd = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i, endHour, 0).getTime();
    const winStart = Math.max(dayStart, now);
    if (winStart >= dayEnd) continue;

    const blocks = busy
      .filter((b) => b.end > winStart && b.start < dayEnd)
      .map((b) => [Math.max(b.start, winStart), Math.min(b.end, dayEnd)] as [number, number])
      .sort((a, b) => a[0] - b[0]);

    let cursor = winStart;
    for (const [s, e] of blocks) {
      if (s - cursor >= minMs) free.push({ start: cursor, end: s });
      cursor = Math.max(cursor, e);
    }
    if (dayEnd - cursor >= minMs) free.push({ start: cursor, end: dayEnd });
  }
  return free;
}

export type ImportResult = { kind: 'backup'; data: AppData } | { kind: 'plans'; items: PlanInput[] };

export function parseImport(text: string, filename: string): ImportResult | null {
  if (/\.ics$/i.test(filename) || text.includes('BEGIN:VCALENDAR')) return { kind: 'plans', items: parseICS(text) };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  if (Array.isArray(json)) return { kind: 'plans', items: fromJsonItems(json) };
  const data = normalizeBackup(json as Any);
  return data ? { kind: 'backup', data } : null;
}
