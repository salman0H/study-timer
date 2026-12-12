import type { AppData, Session, StudyTechnique, Subject } from './types';
import { addDays, startOfDay, startOfWeek } from './jalali';

export interface WeekRow {
  subject: Subject;
  perDay: number[];
  total: number;
}

export interface WeekReport {
  start: Date;
  days: Date[];
  rows: WeekRow[];
  dayTotals: number[];
  total: number;
  avg: number;
  best: { day: Date; ms: number } | null;
  plans: { done: number; partial: number; missed: number; total: number };
  streak: number;
  /** Percentage of technique-tagged study time spent on active methods (everything except passive_read). */
  activeShare: number | null;
  taggedMs: number;
}

const overlap = (s: number, e: number, a: number, b: number) => Math.max(0, Math.min(e, b) - Math.max(s, a));
const isActiveTechnique = (tech: StudyTechnique) => tech !== 'passive_read';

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

  const rows: WeekRow[] = d.subjects
    .map((subject) => {
      const perDay = bounds.map(([a, b]) =>
        sessions.filter((s) => s.subjectId === subject.id).reduce((sum, s) => sum + overlap(s.start, s.end, a, b), 0),
      );
      return { subject, perDay, total: perDay.reduce((x, y) => x + y, 0) };
    })
    .filter((r) => r.total > 0)
    .sort((x, y) => y.total - x.total);

  const dayTotals = days.map((_, i) => rows.reduce((sum, r) => sum + r.perDay[i], 0));
  const total = dayTotals.reduce((x, y) => x + y, 0);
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
    total,
    avg: total / elapsedDays,
    best: total > 0 ? { day: days[bestIdx], ms: dayTotals[bestIdx] } : null,
    plans: { done: count('done'), partial: count('partial'), missed: count('missed'), total: weekPlans.length },
    streak,
    activeShare: taggedMs > 0 ? Math.round((activeMs / taggedMs) * 100) : null,
    taggedMs,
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
