import type { AppData, Plan, PlanInput, PlanStatus } from './types';
import { getData, PALETTE, uid, update } from './store';

export type PlanState = 'upcoming' | 'active' | 'overdue' | Exclude<PlanStatus, 'pending'>;

export function planState(p: Plan, now = Date.now()): PlanState {
  if (p.status !== 'pending') return p.status;
  if (now < p.start) return 'upcoming';
  return now < p.end ? 'active' : 'overdue';
}

/** Total study time logged for a subject that overlaps [start, end). */
export function loggedBetween(d: AppData, subjectId: string, start: number, end: number) {
  return d.sessions
    .filter((s) => s.subjectId === subjectId)
    .reduce((sum, s) => sum + Math.max(0, Math.min(end, s.end) - Math.max(start, s.start)), 0);
}

export const overdue = (d = getData(), now = Date.now()) =>
  d.plans.filter((p) => planState(p, now) === 'overdue').sort((a, b) => a.start - b.start);

/** Finds a subject by name (case-insensitive) or creates it. Call inside update(). */
export function ensureSubject(d: AppData, name: string): string {
  const clean = name.trim().slice(0, 60);
  const found = d.subjects.find((s) => s.name.toLowerCase() === clean.toLowerCase());
  if (found) {
    found.archived = false;
    return found.id;
  }
  const id = uid();
  d.subjects.push({ id, name: clean, color: PALETTE[d.subjects.length % PALETTE.length] });
  return id;
}

/** Adds plans, skipping exact duplicates. Returns how many were added. */
export function addPlans(items: PlanInput[]): number {
  let added = 0;
  update((d) => {
    for (const it of items) {
      const subjectId = ensureSubject(d, it.subject);
      const dup = d.plans.some((p) => p.subjectId === subjectId && p.start === it.start && p.end === it.end);
      if (dup) continue;
      d.plans.push({ id: uid(), subjectId, title: it.title.trim(), start: it.start, end: it.end, status: it.status ?? 'pending' });
      added++;
    }
  });
  return added;
}

export const setStatus = (id: string, status: PlanStatus) =>
  update((d) => {
    const p = d.plans.find((x) => x.id === id);
    if (p) p.status = status;
  });

export const reschedule = (id: string, start: number, end: number) =>
  update((d) => {
    const p = d.plans.find((x) => x.id === id);
    if (p) Object.assign(p, { start, end, status: 'pending' });
  });

export const removePlan = (id: string) => update((d) => void (d.plans = d.plans.filter((p) => p.id !== id)));
