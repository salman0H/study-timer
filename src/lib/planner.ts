import type { AppData, Plan, PlanChunk, PlanInput, PlanStatus, SubjectCategory } from './types';
import { addDays, dayDiff } from './jalali';
import { getData, PALETTE, uid, update } from './store';

export type PlanState = 'upcoming' | 'active' | 'overdue' | Exclude<PlanStatus, 'pending'>;

export interface ReviewSuggestion {
  step: number;
  offsetDays: number;
  start: number;
  end: number;
  input: PlanInput;
}

const MIN = 60_000;
const DEFAULT_SPACING_DAYS = [1, 3, 7, 14] as const;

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

/** Normalizes a topic label so successive reviews share a consistent grouping key. */
export const normalizeTopicKey = (title: string): string | undefined => {
  const clean = title.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 120);
  return clean || undefined;
};

/** Normalizes string labels or chunk objects into clean checkable sub-goals. */
export function normalizeChunks(chunks?: (string | PlanChunk)[]): PlanChunk[] | undefined {
  if (!chunks?.length) return undefined;
  const out: PlanChunk[] = [];
  for (const item of chunks) {
    const text = (typeof item === 'string' ? item : item.text).trim().slice(0, 160);
    if (!text) continue;
    out.push(typeof item === 'string' ? { id: uid(), text, done: false } : { id: item.id || uid(), text, done: !!item.done });
  }
  return out.length ? out : undefined;
}

function createPlanRecord(subjectId: string, it: PlanInput): Plan {
  const title = it.title.trim();
  const chunks = normalizeChunks(it.chunks);
  const topicKey = it.topicKey ? normalizeTopicKey(it.topicKey) : it.kind === 'initial' ? normalizeTopicKey(title) : undefined;
  const reviewStep = it.reviewStep ?? (it.kind === 'initial' ? 0 : undefined);
  return {
    id: uid(),
    subjectId,
    title,
    start: it.start,
    end: it.end,
    status: it.status ?? 'pending',
    ...(it.kind ? { kind: it.kind } : {}),
    ...(it.technique ? { technique: it.technique } : {}),
    ...(chunks ? { chunks } : {}),
    ...(topicKey ? { topicKey } : {}),
    ...(reviewStep !== undefined ? { reviewStep } : {}),
    ...(it.sourcePlanId ? { sourcePlanId: it.sourcePlanId } : {}),
  };
}

/** Finds a subject by name (case-insensitive) or creates it. Call inside update(). */
export function ensureSubject(
  d: AppData,
  name: string,
  category: SubjectCategory = 'study',
  extra?: { defaultBookTitle?: string; totalPages?: number; activityNote?: string },
): string {
  const clean = name.trim().slice(0, 60);
  const found = d.subjects.find((s) => s.name.toLowerCase() === clean.toLowerCase());
  if (found) {
    found.archived = false;
    if (category === 'extra') {
      found.category = 'extra';
      if (extra?.defaultBookTitle) found.defaultBookTitle = extra.defaultBookTitle;
      if (extra?.totalPages !== undefined) found.totalPages = extra.totalPages;
      if (extra?.activityNote) found.activityNote = extra.activityNote;
    }
    return found.id;
  }
  const id = uid();
  d.subjects.push({
    id,
    name: clean,
    color: PALETTE[d.subjects.length % PALETTE.length],
    ...(category === 'extra' ? { category: 'extra' } : {}),
    ...(extra?.defaultBookTitle ? { defaultBookTitle: extra.defaultBookTitle } : {}),
    ...(extra?.totalPages !== undefined ? { totalPages: extra.totalPages } : {}),
    ...(extra?.activityNote ? { activityNote: extra.activityNote } : {}),
  });
  return id;
}

/** Finds an active subject by name (case-insensitive). */
export function findSubjectByName(name: string, d = getData()) {
  const clean = name.trim().toLowerCase();
  if (!clean) return undefined;
  return d.subjects.find((s) => !s.archived && s.name.toLowerCase() === clean);
}

/** Sets or clears a subject's optional target exam date (epoch ms). */
export function setSubjectExamDate(subjectId: string, examDate: number | undefined) {
  update((d) => {
    const s = d.subjects.find((x) => x.id === subjectId);
    if (!s) return;
    if (examDate && examDate > 0) s.examDate = examDate;
    else delete s.examDate;
  });
}

/** Permanently deletes a subject together with its logged sessions, pauses, and scheduled plans. */
export function deleteSubject(subjectId: string) {
  update((d) => {
    d.subjects = d.subjects.filter((s) => s.id !== subjectId);
    d.sessions = d.sessions.filter((s) => s.subjectId !== subjectId);
    if (d.pauses) d.pauses = d.pauses.filter((p) => p.subjectId !== subjectId);
    d.plans = d.plans.filter((p) => p.subjectId !== subjectId);
    if (d.settings.subjectId === subjectId) d.settings.subjectId = null;
    if (d.timer?.subjectId === subjectId) d.timer = null;
  });
}

/** Adds a single plan if it does not duplicate an existing slot. Returns the created plan or null. */
export function addPlan(item: PlanInput): Plan | null {
  let created: Plan | null = null;
  update((d) => {
    const subjectId = ensureSubject(d, item.subject);
    const dup = d.plans.some((p) => p.subjectId === subjectId && p.start === item.start && p.end === item.end);
    if (dup) return;
    created = createPlanRecord(subjectId, item);
    d.plans.push(created);
  });
  return created;
}

/** Adds plans, skipping exact duplicates. Returns how many were added. */
export function addPlans(items: PlanInput[]): number {
  let added = 0;
  update((d) => {
    for (const it of items) {
      const subjectId = ensureSubject(d, it.subject);
      const dup = d.plans.some((p) => p.subjectId === subjectId && p.start === it.start && p.end === it.end);
      if (dup) continue;
      d.plans.push(createPlanRecord(subjectId, it));
      added++;
    }
  });
  return added;
}

/** Toggles completion state for a single checkable sub-goal inside a plan. */
export function togglePlanChunk(planId: string, chunkId: string) {
  update((d) => {
    const chunk = d.plans.find((p) => p.id === planId)?.chunks?.find((c) => c.id === chunkId);
    if (chunk) chunk.done = !chunk.done;
  });
}

/**
 * Computes expanding spaced-review offsets (in whole days) from an anchor timestamp.
 * When `examDateMs` is supplied, schedules 1–4 checkpoints starting near Cepeda's ~10%
 * initial retention gap and ending the day before the exam; otherwise uses fallback intervals.
 */
export function computeSpacingOffsets(
  anchorMs: number,
  examDateMs?: number,
  fallbackDays: readonly number[] = DEFAULT_SPACING_DAYS,
): number[] {
  const cleanFallback = [...new Set(fallbackDays.filter((n) => Number.isInteger(n) && n >= 1 && n <= 365))].sort((a, b) => a - b);
  const defaults = cleanFallback.length ? cleanFallback : [...DEFAULT_SPACING_DAYS];
  if (examDateMs == null) return defaults;

  const daysUntilExam = dayDiff(new Date(examDateMs), new Date(anchorMs));
  const maxDay = daysUntilExam - 1;
  if (maxDay < 1) return [];
  if (maxDay === 1) return [1];

  const count = maxDay <= 3 ? 2 : maxDay <= 5 ? 3 : 4;
  const first = Math.min(21, maxDay, Math.max(1, Math.round(daysUntilExam * 0.1)));
  if (first >= maxDay) return [maxDay];

  const ratio = maxDay / first;
  const offsets = new Set<number>();
  for (let i = 0; i < count; i++) {
    const day = Math.round(first * Math.pow(ratio, i / (count - 1)));
    offsets.add(Math.min(maxDay, Math.max(1, day)));
  }
  return [...offsets].sort((a, b) => a - b);
}

/** Review blocks default to half the initial session length (20–60 min), preserving very short sessions. */
function reviewDurationMs(source: Plan): number {
  const sourceMin = Math.max(5, Math.round((source.end - source.start) / MIN));
  if (sourceMin <= 20) return sourceMin * MIN;
  const roundedHalf = Math.round(sourceMin / 2 / 5) * 5;
  return Math.min(60, Math.max(20, roundedHalf)) * MIN;
}

/** Generates non-duplicate follow-up spaced review blocks for a given study plan. */
export function suggestReviews(
  source: Plan,
  opts: { examDate?: number; data?: AppData } = {},
): { offsets: number[]; items: ReviewSuggestion[]; usingExamDate: boolean } {
  const d = opts.data ?? getData();
  const subject = d.subjects.find((s) => s.id === source.subjectId);
  if (!subject) return { offsets: [], items: [], usingExamDate: false };

  const examDate = 'examDate' in opts ? opts.examDate : subject.examDate;
  const offsets = computeSpacingOffsets(source.start, examDate, d.settings.spacingIntervalsDays);
  const topicKey = source.topicKey ?? normalizeTopicKey(source.title);
  const baseStep = source.reviewStep ?? 0;
  const sourcePlanId = source.sourcePlanId ?? source.id;
  const duration = reviewDurationMs(source);
  const existing = d.plans.filter((p) => p.status !== 'dropped' && p.subjectId === source.subjectId);

  const items: ReviewSuggestion[] = [];
  offsets.forEach((offsetDays, idx) => {
    const startDate = addDays(new Date(source.start), offsetDays);
    const start = startDate.getTime();
    const end = start + duration;
    const dup = existing.some(
      (p) =>
        (p.start === start && p.end === end) ||
        (topicKey !== undefined && (p.topicKey ?? normalizeTopicKey(p.title)) === topicKey && dayDiff(new Date(p.start), startDate) === 0),
    );
    if (dup) return;
    const step = baseStep + idx + 1;
    items.push({
      step,
      offsetDays,
      start,
      end,
      input: {
        subject: subject.name,
        title: source.title,
        start,
        end,
        kind: 'review',
        technique: 'spaced_review',
        ...(topicKey ? { topicKey } : {}),
        reviewStep: step,
        sourcePlanId,
      },
    });
  });

  return { offsets, items, usingExamDate: examDate != null };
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
