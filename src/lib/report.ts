import type { AppData, Session, StudyTechnique, Subject } from './types';
import { addDays, startOfDay, startOfWeek } from './jalali';

export interface WeekRow {
  subject: Subject;
  perDay: number[];
  total: number;
}

export interface ExtraLogEntry {
  session: Session;
  subject: Subject;
}

export interface WeekReport {
  start: Date;
  days: Date[];
  rows: WeekRow[];
  /** Combined daily totals (study + extracurricular). */
  dayTotals: number[];
  /** Daily totals for academic study subjects only. */
  studyDayTotals: number[];
  /** Daily totals for extracurricular activities only. */
  extraDayTotals: number[];
  total: number;
  studyTotal: number;
  extraTotal: number;
  avg: number;
  best: { day: Date; ms: number } | null;
  plans: { done: number; partial: number; missed: number; total: number };
  streak: number;
  /** Percentage of technique-tagged study time spent on active methods (everything except passive_read). */
  activeShare: number | null;
  taggedMs: number;
  /** Summary of pause-to-resume gaps recorded during focus sessions in this week. */
  pauses: { totalMs: number; count: number; avgMs: number; perDay: number[] };
  /** Extracurricular sessions in this week with book title, pages read, or golden quote. */
  extraLogs: ExtraLogEntry[];
}

const overlap = (s: number, e: number, a: number, b: number) => Math.max(0, Math.min(e, b) - Math.max(s, a));
const isActiveTechnique = (tech: StudyTechnique) => tech !== 'passive_read';
const isExtra = (s: Subject) => s.category === 'extra';

/** Saved sessions plus the segment that is running right now. */
export function allSessions(d: AppData): Session[] {
  const t = d.timer;
  if (t?.status !== 'running' || t.segStart == null || t.phase !== 'focus' || !t.subjectId) return d.sessions;
  return [
    ...d.sessions,
    {
      id: 'live',
      subjectId: t.subjectId,
      start: t.segStart,
      end: Date.now(),
      mode: t.mode,
      ...(t.technique ? { technique: t.technique } : {}),
      ...(t.bookTitle ? { bookTitle: t.bookTitle } : {}),
    },
  ];
}

/** Study ms per day for any range; sessions crossing midnight are split. */
export function dayTotal(d: AppData, day: Date): number {
  const a = startOfDay(day).getTime();
  const b = addDays(startOfDay(day), 1).getTime();
  return allSessions(d).reduce((sum, s) => sum + overlap(s.start, s.end, a, b), 0);
}

export function weekReport(d: AppData, ref: Date | number): WeekReport {
  const sessions = allSessions(d);
  const start = startOfWeek(ref);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const bounds = days.map((day) => [day.getTime(), addDays(day, 1).getTime()] as const);
  const end = bounds[6][1];
  const byId = new Map(d.subjects.map((s) => [s.id, s]));

  const rows: WeekRow[] = d.subjects
    .map((subject) => {
      const perDay = bounds.map(([a, b]) =>
        sessions.filter((s) => s.subjectId === subject.id).reduce((sum, s) => sum + overlap(s.start, s.end, a, b), 0),
      );
      return { subject, perDay, total: perDay.reduce((x, y) => x + y, 0) };
    })
    .filter((r) => r.total > 0)
    .sort((x, y) => y.total - x.total);

  const studyDayTotals = days.map((_, i) => rows.filter((r) => !isExtra(r.subject)).reduce((sum, r) => sum + r.perDay[i], 0));
  const extraDayTotals = days.map((_, i) => rows.filter((r) => isExtra(r.subject)).reduce((sum, r) => sum + r.perDay[i], 0));
  const dayTotals = days.map((_, i) => studyDayTotals[i] + extraDayTotals[i]);
  const studyTotal = studyDayTotals.reduce((x, y) => x + y, 0);
  const extraTotal = extraDayTotals.reduce((x, y) => x + y, 0);
  const total = studyTotal + extraTotal;
  const elapsedDays = Math.min(7, Math.max(1, Math.ceil((Math.min(Date.now(), end) - start.getTime()) / 86_400_000)));
  const bestIdx = dayTotals.indexOf(Math.max(...dayTotals));

  let taggedMs = 0;
  let activeMs = 0;
  for (const s of sessions) {
    if (!s.technique) continue;
    const ms = overlap(s.start, s.end, start.getTime(), end);
    if (ms <= 0) continue;
    taggedMs += ms;
    if (isActiveTechnique(s.technique)) activeMs += ms;
  }

  const allPauses = d.pauses ?? [];
  const pausePerDay = bounds.map(([a, b]) => allPauses.reduce((sum, p) => sum + overlap(p.start, p.end, a, b), 0));
  const pauseTotalMs = pausePerDay.reduce((x, y) => x + y, 0);
  const pauseCount = allPauses.filter((p) => p.end > start.getTime() && p.start < end).length;
  const pauseAvgMs = pauseCount > 0 ? pauseTotalMs / pauseCount : 0;

  const extraLogs: ExtraLogEntry[] = d.sessions
    .filter((s) => {
      if (s.end <= start.getTime() || s.start >= end) return false;
      const sub = byId.get(s.subjectId);
      return !!sub && isExtra(sub) && !!(s.bookTitle || s.pagesRead != null || s.goldenQuote);
    })
    .sort((a, b) => b.end - a.end)
    .map((session) => ({ session, subject: byId.get(session.subjectId)! }));

  const weekPlans = d.plans.filter((p) => p.start >= start.getTime() && p.start < end && p.status !== 'dropped');
  const count = (st: string) => weekPlans.filter((p) => p.status === st).length;

  // Today without study yet does not break the streak.
  let streak = 0;
  let day = startOfDay(Date.now());
  if (dayTotal(d, day) === 0) day = addDays(day, -1);
  while (streak < 366 && dayTotal(d, day) > 0) {
    streak++;
    day = addDays(day, -1);
  }

  return {
    start,
    days,
    rows,
    dayTotals,
    studyDayTotals,
    extraDayTotals,
    total,
    studyTotal,
    extraTotal,
    avg: total / elapsedDays,
    best: total > 0 ? { day: days[bestIdx], ms: dayTotals[bestIdx] } : null,
    plans: { done: count('done'), partial: count('partial'), missed: count('missed'), total: weekPlans.length },
    streak,
    activeShare: taggedMs > 0 ? Math.round((activeMs / taggedMs) * 100) : null,
    taggedMs,
    pauses: { totalMs: pauseTotalMs, count: pauseCount, avgMs: pauseAvgMs, perDay: pausePerDay },
    extraLogs,
  };
}

/** UTF-8 CSV with BOM so Excel shows Persian correctly. Minutes as numbers. */
export function toCSV(r: WeekReport, dayLabels: string[], totalLabel: string, subjectLabel: string): string {
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const min = (ms: number) => String(Math.round(ms / 60000));
  const lines = [
    [subjectLabel, ...dayLabels, totalLabel].map(esc).join(','),
    ...r.rows.map((row) => [esc(row.subject.name), ...row.perDay.map(min), min(row.total)].join(',')),
    [esc(totalLabel), ...r.dayTotals.map(min), min(r.total)].join(','),
  ];
  return '\uFEFF' + lines.join('\r\n');
}
