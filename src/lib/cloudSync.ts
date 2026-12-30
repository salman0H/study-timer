/**
 * Offline-first Cloud SyncAdapter for Supabase (Phases 1–3, Low-Resource Optimized).
 * - Phase 1: IndexedDB source of truth, guest-data merge, soft deletes, background sync.
 * - Phase 2: Live active_timers WebSocket mirror across devices.
 * - Phase 3: Incremental delta sync (updated_at_ms cursor), dirty-only row upserts,
 *            targeted table pulls on Realtime, background WebSocket sleep, and echo suppression.
 */
import type { AppData, PauseGap, Plan, Session, Settings, Subject, TimerState } from './types';
import { getData, onPersist, replaceData } from './store';
import {
  getAuthSession,
  isSupabaseConfigured,
  onAuthChange,
  restSelect,
  restUpsert,
  SupabaseError,
} from './supabase';
import {
  connectRealtime,
  disconnectRealtime,
  onRealtimeStatus,
  onRemoteDataChange,
  onRemoteTimer,
  realtimeStatus,
  type RealtimeStatus,
} from './realtime';

export type CloudStatus = 'unconfigured' | 'signed-out' | 'idle' | 'syncing' | 'synced' | 'offline' | 'error';
export type { RealtimeStatus };

type SyncTable = 'subjects' | 'study_sessions' | 'pause_gaps' | 'study_plans' | 'user_settings' | 'active_timers';

interface SyncMeta {
  userId: string;
  lastSyncAt: number;
  cursorMs?: number;
  deviceId: string;
  subjectIds: string[];
  sessionIds: string[];
  pauseIds: string[];
  planIds: string[];
  subjectHashes?: Record<string, string>;
  sessionHashes?: Record<string, string>;
  pauseHashes?: Record<string, string>;
  planHashes?: Record<string, string>;
  settingsHash?: string;
  timerHash?: string;
}

interface RemoteSubjectRow {
  user_id: string;
  id: string;
  name: string;
  color: string;
  category: 'study' | 'extra';
  default_book_title: string | null;
  total_pages: number | null;
  activity_note: string | null;
  archived: boolean;
  exam_date: number | null;
  mastery: Subject['mastery'] | null;
  updated_at_ms: number;
  deleted_at: string | null;
}

interface RemoteSessionRow {
  user_id: string;
  id: string;
  subject_id: string;
  start_ms: number;
  end_ms: number;
  mode: Session['mode'];
  plan_id: string | null;
  technique: Session['technique'] | null;
  pre_question: string | null;
  recall_note: string | null;
  difficulty: Session['difficulty'] | null;
  confidence: Session['confidence'] | null;
  book_title: string | null;
  pages_read: number | null;
  golden_quote: string | null;
  updated_at_ms: number;
  deleted_at: string | null;
}

interface RemotePauseRow {
  user_id: string;
  id: string;
  subject_id: string | null;
  start_ms: number;
  end_ms: number;
  mode: PauseGap['mode'];
  updated_at_ms: number;
  deleted_at: string | null;
}

interface RemotePlanRow {
  user_id: string;
  id: string;
  subject_id: string;
  title: string;
  start_ms: number;
  end_ms: number;
  status: Plan['status'];
  kind: Plan['kind'] | null;
  technique: Plan['technique'] | null;
  chunks: Plan['chunks'] | null;
  topic_key: string | null;
  review_step: number | null;
  source_plan_id: string | null;
  updated_at_ms: number;
  deleted_at: string | null;
}

interface RemoteSettingsRow {
  user_id: string;
  settings: Partial<Settings>;
  updated_at_ms: number;
}

interface RemoteActiveTimerRow {
  user_id: string;
  state: TimerState | null;
  device_id: string | null;
  updated_at_ms: number;
}

const META_KEY = 'study-timer:cloud-sync-meta';
const DEVICE_KEY = 'study-timer:device-id';
const BG_DISCONNECT_MS = 45_000;
const ECHO_GUARD_MS = 4000;
/** A remote running timer untouched for >3h is treated as abandoned and frozen instead of resuming ghost hours. */
const STALE_REMOTE_TIMER_MS = 3 * 60 * 60 * 1000;

function sanitizeRemoteTimer(state: TimerState | null, remoteUpdatedAtMs: number, now: number): TimerState | null {
  if (!state || state.status !== 'running') return state;
  const lastAlive = Math.max(state.heartbeat || 0, state.segStart || 0, remoteUpdatedAtMs || 0);
  if (lastAlive > 0 && now - lastAlive > STALE_REMOTE_TIMER_MS) {
    const extra = state.segStart ? Math.max(0, lastAlive - state.segStart) : 0;
    return {
      ...state,
      elapsed: state.elapsed + extra,
      segStart: null,
      status: 'paused',
      pausedAt: null,
      heartbeat: lastAlive,
    };
  }
  return {
    ...state,
    heartbeat: Math.max(state.heartbeat || 0, remoteUpdatedAtMs || now),
  };
}

let status: CloudStatus = 'unconfigured';
let lastSync = 0;
let lastMode: 'full' | 'delta' = 'full';
let lastErr = '';
let applyingRemote = false;
let localDirty = false;
let lastPushAt = 0;
let lastPushedTimerHash = '';
let lastNonTimerHash = '';
let inFlight: Promise<boolean> | null = null;
let pushTimer: ReturnType<typeof setTimeout> | undefined;
let remotePullTimer: ReturnType<typeof setTimeout> | undefined;
let bgDisconnectTimer: ReturnType<typeof setTimeout> | undefined;
let hiddenAt = 0;
const pendingRemoteTables = new Set<SyncTable>();
const listeners = new Set<() => void>();
const noticeListeners = new Set<(kind: 'timer' | 'data') => void>();

/** Fast, zero-dependency FNV-1a 32-bit hash for dirty-row diffing. */
function hashStr(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

const hashObj = (v: unknown): string => hashStr(JSON.stringify(v));

function buildHashMap<T extends { id: string }>(items: T[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const item of items) map[item.id] = hashObj(item);
  return map;
}

function nonTimerFingerprint(d: AppData): string {
  return hashObj({
    s: d.subjects,
    e: d.sessions,
    g: d.pauses ?? [],
    p: d.plans,
    c: d.settings,
  });
}

function getDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_KEY);
    if (existing) return existing;
    const id = `dev_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`;
    localStorage.setItem(DEVICE_KEY, id);
    return id;
  } catch {
    return 'dev_local';
  }
}

export function friendlyDeviceName(): string {
  if (typeof navigator === 'undefined') return 'Browser';
  const ua = navigator.userAgent;
  const os = /iPhone/i.test(ua)
    ? 'iPhone'
    : /iPad/i.test(ua)
      ? 'iPad'
      : /Android/i.test(ua)
        ? 'Android'
        : /Macintosh|Mac OS/i.test(ua)
          ? 'Mac'
          : /Windows/i.test(ua)
            ? 'Windows'
            : /Linux/i.test(ua)
              ? 'Linux'
              : 'Device';
  const browser = /Edg\//i.test(ua)
    ? 'Edge'
    : /Firefox\//i.test(ua)
      ? 'Firefox'
      : /Chrome\//i.test(ua) || /CriOS/i.test(ua)
        ? 'Chrome'
        : /Safari\//i.test(ua)
          ? 'Safari'
          : 'Browser';
  return `${os} · ${browser}`;
}

function loadMeta(userId: string): SyncMeta | null {
  try {
    const raw = localStorage.getItem(META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SyncMeta;
    return parsed.userId === userId ? parsed : null;
  } catch {
    return null;
  }
}

function saveMeta(meta: SyncMeta) {
  try {
    localStorage.setItem(META_KEY, JSON.stringify(meta));
  } catch {}
}

export function clearSyncMeta() {
  try {
    localStorage.removeItem(META_KEY);
  } catch {}
  lastSync = 0;
  lastMode = 'full';
  localDirty = true;
  lastPushedTimerHash = '';
}

const emit = () => listeners.forEach((fn) => fn());
const emitNotice = (kind: 'timer' | 'data') => noticeListeners.forEach((fn) => fn(kind));

function setStatus(next: CloudStatus, errorMessage = '') {
  status = next;
  lastErr = errorMessage;
  emit();
}

export const cloudStatus = () => status;
export const lastSyncAt = () => lastSync;
export const lastSyncMode = () => lastMode;
export const lastSyncError = () => lastErr;
export const onCloudChange = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
export const onRemoteSyncNotice = (fn: (kind: 'timer' | 'data') => void) => {
  noticeListeners.add(fn);
  return () => noticeListeners.delete(fn);
};

function toSubject(r: RemoteSubjectRow): Subject {
  return {
    id: r.id,
    name: r.name,
    color: r.color,
    ...(r.category === 'extra' ? { category: 'extra' as const } : {}),
    ...(r.default_book_title ? { defaultBookTitle: r.default_book_title } : {}),
    ...(r.total_pages !== null && r.total_pages !== undefined ? { totalPages: r.total_pages } : {}),
    ...(r.activity_note ? { activityNote: r.activity_note } : {}),
    ...(r.archived ? { archived: true } : {}),
    ...(r.exam_date !== null && r.exam_date !== undefined ? { examDate: Number(r.exam_date) } : {}),
    ...(r.mastery ? { mastery: r.mastery } : {}),
  };
}

function toSession(r: RemoteSessionRow): Session {
  return {
    id: r.id,
    subjectId: r.subject_id,
    start: Number(r.start_ms),
    end: Number(r.end_ms),
    mode: r.mode,
    ...(r.plan_id ? { planId: r.plan_id } : {}),
    ...(r.technique ? { technique: r.technique } : {}),
    ...(r.pre_question ? { preQuestion: r.pre_question } : {}),
    ...(r.recall_note ? { recallNote: r.recall_note } : {}),
    ...(r.difficulty ? { difficulty: r.difficulty } : {}),
    ...(r.confidence ? { confidence: r.confidence } : {}),
    ...(r.book_title ? { bookTitle: r.book_title } : {}),
    ...(r.pages_read !== null && r.pages_read !== undefined ? { pagesRead: r.pages_read } : {}),
    ...(r.golden_quote ? { goldenQuote: r.golden_quote } : {}),
  };
}

function toPause(r: RemotePauseRow): PauseGap {
  return {
    id: r.id,
    subjectId: r.subject_id ?? null,
    start: Number(r.start_ms),
    end: Number(r.end_ms),
    mode: r.mode,
  };
}

function toPlan(r: RemotePlanRow): Plan {
  return {
    id: r.id,
    subjectId: r.subject_id,
    title: r.title,
    start: Number(r.start_ms),
    end: Number(r.end_ms),
    status: r.status,
    ...(r.kind ? { kind: r.kind } : {}),
    ...(r.technique ? { technique: r.technique } : {}),
    ...(Array.isArray(r.chunks) && r.chunks.length ? { chunks: r.chunks } : {}),
    ...(r.topic_key ? { topicKey: r.topic_key } : {}),
    ...(r.review_step !== null && r.review_step !== undefined ? { reviewStep: r.review_step } : {}),
    ...(r.source_plan_id ? { sourcePlanId: r.source_plan_id } : {}),
  };
}

function mergeById<T extends { id: string }, R extends { id: string; deleted_at: string | null; updated_at_ms: number }>(
  localItems: T[],
  remoteRows: R[],
  prevSyncedIds: Set<string>,
  localUpdatedAt: number,
  fromRow: (r: R) => T,
): { merged: T[]; deletedLocally: string[] } {
  const localMap = new Map(localItems.map((item) => [item.id, item]));
  const remoteMap = new Map(remoteRows.map((row) => [row.id, row]));
  const deletedLocally: string[] = [];

  for (const prevId of prevSyncedIds) {
    if (!localMap.has(prevId)) deletedLocally.push(prevId);
  }
  const deletedLocalSet = new Set(deletedLocally);

  const out = new Map<string, T>();

  for (const item of localItems) {
    const remote = remoteMap.get(item.id);
    if (remote?.deleted_at && Number(remote.updated_at_ms) > localUpdatedAt) {
      continue;
    }
    if (remote && !remote.deleted_at && Number(remote.updated_at_ms) > localUpdatedAt) {
      out.set(item.id, fromRow(remote));
    } else {
      out.set(item.id, item);
    }
  }

  for (const row of remoteRows) {
    if (row.deleted_at || deletedLocalSet.has(row.id) || out.has(row.id)) continue;
    out.set(row.id, fromRow(row));
  }

  return { merged: [...out.values()], deletedLocally };
}

export interface SyncOptions {
  /** Force a full table pull and push instead of incremental delta/dirty sync. */
  full?: boolean;
  /** Pull-only pass triggered by remote Realtime changes (skips pushing if no local edits). */
  pullOnly?: boolean;
  /** Limit pull queries to specific tables that changed remotely. */
  onlyTables?: SyncTable[];
}

/** Performs an incremental delta pull + dirty-only row push cycle against Supabase. */
export async function syncNow(opts: SyncOptions = {}): Promise<boolean> {
  if (!isSupabaseConfigured()) {
    setStatus('unconfigured');
    return false;
  }
  const session = getAuthSession();
  if (!session) {
    setStatus('signed-out');
    return false;
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    setStatus('offline');
    return false;
  }
  if (inFlight) return inFlight;

  inFlight = (async () => {
    setStatus('syncing');
    const userId = session.user.id;
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const meta = loadMeta(userId);
    const useDelta = !opts.full && Boolean(meta?.cursorMs && meta.cursorMs > 0);
    const cursor = useDelta ? Math.max(0, (meta?.cursorMs ?? 0) - 2000) : 0;
    const deltaQuery = useDelta ? `select=*&updated_at_ms=gt.${cursor}` : 'select=*';

    const tableFilter = opts.onlyTables?.length ? new Set<SyncTable>(opts.onlyTables) : null;
    const want = (t: SyncTable) => !tableFilter || tableFilter.has(t);

    const prevSubjects = new Set(meta?.subjectIds ?? []);
    const prevSessions = new Set(meta?.sessionIds ?? []);
    const prevPauses = new Set(meta?.pauseIds ?? []);
    const prevPlans = new Set(meta?.planIds ?? []);

    const prevSubjectHashes = opts.full ? {} : (meta?.subjectHashes ?? {});
    const prevSessionHashes = opts.full ? {} : (meta?.sessionHashes ?? {});
    const prevPauseHashes = opts.full ? {} : (meta?.pauseHashes ?? {});
    const prevPlanHashes = opts.full ? {} : (meta?.planHashes ?? {});

    try {
      const [rSubjects, rSessions, rPauses, rPlans, rSettings, rTimer] = await Promise.all([
        want('subjects') ? restSelect<RemoteSubjectRow>('subjects', deltaQuery) : Promise.resolve<RemoteSubjectRow[]>([]),
        want('study_sessions') ? restSelect<RemoteSessionRow>('study_sessions', deltaQuery) : Promise.resolve<RemoteSessionRow[]>([]),
        want('pause_gaps') ? restSelect<RemotePauseRow>('pause_gaps', deltaQuery) : Promise.resolve<RemotePauseRow[]>([]),
        want('study_plans') ? restSelect<RemotePlanRow>('study_plans', deltaQuery) : Promise.resolve<RemotePlanRow[]>([]),
        want('user_settings') ? restSelect<RemoteSettingsRow>('user_settings', deltaQuery) : Promise.resolve<RemoteSettingsRow[]>([]),
        want('active_timers') ? restSelect<RemoteActiveTimerRow>('active_timers', 'select=*') : Promise.resolve<RemoteActiveTimerRow[]>([]),
      ]);

      const local = getData();
      const localUpdatedAt = local.updatedAt || 0;

      const subjectsRes = mergeById(local.subjects, rSubjects, prevSubjects, localUpdatedAt, toSubject);
      const sessionsRes = mergeById(local.sessions, rSessions, prevSessions, localUpdatedAt, toSession);
      const pausesRes = mergeById(local.pauses ?? [], rPauses, prevPauses, localUpdatedAt, toPause);
      const plansRes = mergeById(local.plans, rPlans, prevPlans, localUpdatedAt, toPlan);

      const remoteSettingsRow = rSettings[0];
      const mergedSettings: Settings =
        remoteSettingsRow && Number(remoteSettingsRow.updated_at_ms) > localUpdatedAt
          ? { ...local.settings, ...remoteSettingsRow.settings }
          : local.settings;

      const remoteTimerRow = rTimer[0];
      const mergedTimer: TimerState | null =
        remoteTimerRow && Number(remoteTimerRow.updated_at_ms) > localUpdatedAt
          ? sanitizeRemoteTimer(remoteTimerRow.state, Number(remoteTimerRow.updated_at_ms), now)
          : local.timer;

      const merged: AppData = {
        version: 2,
        settings: mergedSettings,
        subjects: subjectsRes.merged,
        sessions: sessionsRes.merged.sort((a, b) => a.start - b.start),
        pauses: pausesRes.merged.sort((a, b) => a.start - b.start),
        plans: plansRes.merged.sort((a, b) => a.start - b.start),
        timer: mergedTimer,
        updatedAt: now,
      };

      const nextSubjectHashes = buildHashMap(merged.subjects);
      const nextSessionHashes = buildHashMap(merged.sessions);
      const nextPauseHashes = buildHashMap(merged.pauses ?? []);
      const nextPlanHashes = buildHashMap(merged.plans);
      const nextSettingsHash = hashObj(merged.settings);
      const nextTimerHash = hashStr(timerSignature(merged.timer));

      const hasLocalDeletions =
        subjectsRes.deletedLocally.length > 0 ||
        sessionsRes.deletedLocally.length > 0 ||
        pausesRes.deletedLocally.length > 0 ||
        plansRes.deletedLocally.length > 0;

      const shouldPush = !opts.pullOnly || localDirty || hasLocalDeletions || !useDelta || Boolean(opts.full);

      if (shouldPush) {
        // Dirty-only upserts: send only rows whose fingerprint changed since last sync (or full resync).
        const dirtySubjects = merged.subjects.filter((s) => opts.full || prevSubjectHashes[s.id] !== nextSubjectHashes[s.id]);
        const subjectRows = [
          ...dirtySubjects.map((s) => ({
            user_id: userId,
            id: s.id,
            name: s.name,
            color: s.color,
            category: s.category === 'extra' ? 'extra' : 'study',
            default_book_title: s.defaultBookTitle ?? null,
            total_pages: s.totalPages ?? null,
            activity_note: s.activityNote ?? null,
            archived: Boolean(s.archived),
            exam_date: s.examDate ?? null,
            mastery: s.mastery ?? null,
            updated_at_ms: now,
            deleted_at: null,
          })),
          ...subjectsRes.deletedLocally.map((id) => {
            const prev = rSubjects.find((r) => r.id === id);
            return {
              user_id: userId,
              id,
              name: prev?.name ?? 'deleted',
              color: prev?.color ?? '#888888',
              category: prev?.category ?? 'study',
              archived: true,
              updated_at_ms: now,
              deleted_at: nowIso,
            };
          }),
        ];

        const dirtySessions = merged.sessions.filter((s) => opts.full || prevSessionHashes[s.id] !== nextSessionHashes[s.id]);
        const sessionRows = [
          ...dirtySessions.map((s) => ({
            user_id: userId,
            id: s.id,
            subject_id: s.subjectId,
            start_ms: s.start,
            end_ms: s.end,
            mode: s.mode,
            plan_id: s.planId ?? null,
            technique: s.technique ?? null,
            pre_question: s.preQuestion ?? null,
            recall_note: s.recallNote ?? null,
            difficulty: s.difficulty ?? null,
            confidence: s.confidence ?? null,
            book_title: s.bookTitle ?? null,
            pages_read: s.pagesRead ?? null,
            golden_quote: s.goldenQuote ?? null,
            updated_at_ms: now,
            deleted_at: null,
          })),
          ...sessionsRes.deletedLocally.map((id) => {
            const prev = rSessions.find((r) => r.id === id);
            return {
              user_id: userId,
              id,
              subject_id: prev?.subject_id ?? '',
              start_ms: prev?.start_ms ?? 0,
              end_ms: prev?.end_ms ?? 0,
              mode: prev?.mode ?? 'stopwatch',
              updated_at_ms: now,
              deleted_at: nowIso,
            };
          }),
        ];

        const dirtyPauses = (merged.pauses ?? []).filter((p) => opts.full || prevPauseHashes[p.id] !== nextPauseHashes[p.id]);
        const pauseRows = [
          ...dirtyPauses.map((p) => ({
            user_id: userId,
            id: p.id,
            subject_id: p.subjectId,
            start_ms: p.start,
            end_ms: p.end,
            mode: p.mode,
            updated_at_ms: now,
            deleted_at: null,
          })),
          ...pausesRes.deletedLocally.map((id) => {
            const prev = rPauses.find((r) => r.id === id);
            return {
              user_id: userId,
              id,
              subject_id: prev?.subject_id ?? null,
              start_ms: prev?.start_ms ?? 0,
              end_ms: prev?.end_ms ?? 0,
              mode: prev?.mode ?? 'stopwatch',
              updated_at_ms: now,
              deleted_at: nowIso,
            };
          }),
        ];

        const dirtyPlans = merged.plans.filter((p) => opts.full || prevPlanHashes[p.id] !== nextPlanHashes[p.id]);
        const planRows = [
          ...dirtyPlans.map((p) => ({
            user_id: userId,
            id: p.id,
            subject_id: p.subjectId,
            title: p.title,
            start_ms: p.start,
            end_ms: p.end,
            status: p.status,
            kind: p.kind ?? null,
            technique: p.technique ?? null,
            chunks: p.chunks ?? null,
            topic_key: p.topicKey ?? null,
            review_step: p.reviewStep ?? null,
            source_plan_id: p.sourcePlanId ?? null,
            updated_at_ms: now,
            deleted_at: null,
          })),
          ...plansRes.deletedLocally.map((id) => {
            const prev = rPlans.find((r) => r.id === id);
            return {
              user_id: userId,
              id,
              subject_id: prev?.subject_id ?? '',
              title: prev?.title ?? 'deleted',
              start_ms: prev?.start_ms ?? 0,
              end_ms: prev?.end_ms ?? 0,
              status: prev?.status ?? 'dropped',
              updated_at_ms: now,
              deleted_at: nowIso,
            };
          }),
        ];

        const settingsChanged = opts.full || meta?.settingsHash !== nextSettingsHash;
        const timerChanged = opts.full || (meta?.timerHash !== nextTimerHash && lastPushedTimerHash !== nextTimerHash);

        const ops: Promise<void>[] = [];
        if (subjectRows.length) ops.push(restUpsert('subjects', subjectRows, 'user_id,id'));
        if (sessionRows.length) ops.push(restUpsert('study_sessions', sessionRows, 'user_id,id'));
        if (pauseRows.length) ops.push(restUpsert('pause_gaps', pauseRows, 'user_id,id'));
        if (planRows.length) ops.push(restUpsert('study_plans', planRows, 'user_id,id'));
        if (settingsChanged) {
          ops.push(
            restUpsert(
              'user_settings',
              [{ user_id: userId, settings: merged.settings, updated_at_ms: now, updated_at: nowIso }],
              'user_id',
            ),
          );
        }
        if (timerChanged) {
          ops.push(
            restUpsert(
              'active_timers',
              [{ user_id: userId, state: merged.timer, device_id: getDeviceId(), updated_at_ms: now, updated_at: nowIso }],
              'user_id',
            ),
          );
        }

        if (ops.length) {
          await Promise.all(ops);
          lastPushAt = Date.now();
          if (timerChanged) lastPushedTimerHash = nextTimerHash;
        }
      }

      const hadRemoteUpdates =
        rSubjects.length > 0 ||
        rSessions.length > 0 ||
        rPauses.length > 0 ||
        rPlans.length > 0 ||
        rSettings.length > 0 ||
        Boolean(remoteTimerRow && Number(remoteTimerRow.updated_at_ms) > localUpdatedAt);

      if (hadRemoteUpdates || opts.full) {
        applyingRemote = true;
        try {
          replaceData(merged, { localOnly: true });
        } finally {
          applyingRemote = false;
        }
      }

      const maxRemoteTs = Math.max(
        now,
        ...rSubjects.map((r) => Number(r.updated_at_ms || 0)),
        ...rSessions.map((r) => Number(r.updated_at_ms || 0)),
        ...rPauses.map((r) => Number(r.updated_at_ms || 0)),
        ...rPlans.map((r) => Number(r.updated_at_ms || 0)),
        ...rSettings.map((r) => Number(r.updated_at_ms || 0)),
      );

      localDirty = false;
      lastSync = now;
      lastMode = useDelta ? 'delta' : 'full';
      lastNonTimerHash = nonTimerFingerprint(merged);
      lastTimerSig = timerSignature(merged.timer);
      saveMeta({
        userId,
        lastSyncAt: now,
        cursorMs: maxRemoteTs,
        deviceId: getDeviceId(),
        subjectIds: merged.subjects.map((s) => s.id),
        sessionIds: merged.sessions.map((s) => s.id),
        pauseIds: (merged.pauses ?? []).map((p) => p.id),
        planIds: merged.plans.map((p) => p.id),
        subjectHashes: nextSubjectHashes,
        sessionHashes: nextSessionHashes,
        pauseHashes: nextPauseHashes,
        planHashes: nextPlanHashes,
        settingsHash: nextSettingsHash,
        timerHash: nextTimerHash,
      });
      setStatus('synced');
      return true;
    } catch (err) {
      if (err instanceof SupabaseError && err.code === 'offline') {
        setStatus('offline');
      } else if (err instanceof SupabaseError && err.code === 'invalid_credentials') {
        setStatus('signed-out');
      } else {
        setStatus('error', err instanceof Error ? err.message : 'Sync failed');
      }
      return false;
    } finally {
      inFlight = null;
    }
  })();

  return inFlight;
}

let timerPushHandle: ReturnType<typeof setTimeout> | undefined;
let lastTimerSig = '';

function timerSignature(t: TimerState | null): string {
  if (!t) return 'null';
  return JSON.stringify({
    mode: t.mode,
    status: t.status,
    phase: t.phase,
    segStart: t.segStart,
    elapsed: t.elapsed,
    target: t.target,
    cycle: t.cycle,
    subjectId: t.subjectId,
    pausedAt: t.pausedAt ?? null,
    technique: t.technique ?? null,
    planId: t.planId ?? null,
    bookTitle: t.bookTitle ?? null,
  });
}

async function pushActiveTimerOnly() {
  if (applyingRemote || !isSupabaseConfigured()) return;
  const session = getAuthSession();
  if (!session || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
  const currentTimer = getData().timer;
  const tHash = hashStr(timerSignature(currentTimer));
  if (tHash === lastPushedTimerHash) return;
  const now = Date.now();
  try {
    await restUpsert(
      'active_timers',
      [
        {
          user_id: session.user.id,
          state: currentTimer,
          device_id: getDeviceId(),
          updated_at_ms: now,
          updated_at: new Date(now).toISOString(),
        },
      ],
      'user_id',
    );
    lastPushAt = Date.now();
    lastPushedTimerHash = tHash;
    const meta = loadMeta(session.user.id);
    if (meta) {
      meta.timerHash = tHash;
      meta.lastSyncAt = now;
      saveMeta(meta);
    }
    lastSync = now;
    setStatus('synced');
  } catch {
    // Full sync will retry when online.
  }
}

function schedulePush(d: AppData) {
  if (applyingRemote) return;
  if (!isSupabaseConfigured() || !getAuthSession()) return;

  const sig = timerSignature(d.timer);
  const timerChanged = sig !== lastTimerSig;
  if (timerChanged) {
    lastTimerSig = sig;
    clearTimeout(timerPushHandle);
    timerPushHandle = setTimeout(() => void pushActiveTimerOnly(), 400);
  }

  // Only schedule a full table sync when non-timer tables actually changed.
  const ntHash = nonTimerFingerprint(d);
  if (ntHash !== lastNonTimerHash) {
    localDirty = true;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => void syncNow(), 3000);
  }
}

export const liveSyncStatus = (): RealtimeStatus => realtimeStatus();
export const currentDeviceId = (): string => getDeviceId();

let initialized = false;

export function initCloudSync() {
  if (initialized) return;
  initialized = true;

  const initial = getData();
  lastTimerSig = timerSignature(initial.timer);
  lastNonTimerHash = nonTimerFingerprint(initial);

  const refreshState = () => {
    if (!isSupabaseConfigured()) {
      disconnectRealtime();
      setStatus('unconfigured');
      return;
    }
    const session = getAuthSession();
    if (!session) {
      disconnectRealtime();
      setStatus('signed-out');
      return;
    }
    const meta = loadMeta(session.user.id);
    lastSync = meta?.lastSyncAt ?? 0;
    lastPushedTimerHash = meta?.timerHash ?? '';
    setStatus(navigator.onLine ? 'idle' : 'offline');
    if (navigator.onLine) {
      void syncNow();
      void connectRealtime();
    }
  };

  onPersist((d) => schedulePush(d));

  onRealtimeStatus(() => emit());

  onRemoteTimer((ev) => {
    if (ev.deviceId && ev.deviceId === getDeviceId()) return;
    const local = getData();
    const now = Date.now();
    const cleanTimer = sanitizeRemoteTimer(ev.state, ev.updatedAtMs || now, now);
    const nextSig = timerSignature(cleanTimer);
    if (nextSig === lastTimerSig) return;
    lastTimerSig = nextSig;
    lastPushedTimerHash = hashStr(nextSig);
    applyingRemote = true;
    try {
      replaceData(
        {
          ...local,
          timer: cleanTimer,
          updatedAt: Math.max(local.updatedAt, ev.updatedAtMs || now),
        },
        { localOnly: true },
      );
    } finally {
      applyingRemote = false;
    }
    lastSync = now;
    emit();
    emitNotice('timer');
  });

  onRemoteDataChange((table) => {
    if (applyingRemote || inFlight) return;
    // Ignore Realtime postgres_changes echoes triggered by this device's own push.
    if (Date.now() - lastPushAt < ECHO_GUARD_MS) return;
    if (
      table === 'subjects' ||
      table === 'study_sessions' ||
      table === 'pause_gaps' ||
      table === 'study_plans' ||
      table === 'user_settings'
    ) {
      pendingRemoteTables.add(table);
    }
    clearTimeout(remotePullTimer);
    remotePullTimer = setTimeout(() => {
      if (Date.now() - lastPushAt < ECHO_GUARD_MS) {
        pendingRemoteTables.clear();
        return;
      }
      const tables = [...pendingRemoteTables];
      pendingRemoteTables.clear();
      void syncNow({ pullOnly: true, ...(tables.length ? { onlyTables: tables } : {}) });
    }, 800);
  });

  onAuthChange((session) => {
    if (!session) {
      clearTimeout(pushTimer);
      clearTimeout(timerPushHandle);
      clearTimeout(remotePullTimer);
      clearTimeout(bgDisconnectTimer);
      pendingRemoteTables.clear();
      disconnectRealtime();
      clearSyncMeta();
      setStatus(isSupabaseConfigured() ? 'signed-out' : 'unconfigured');
    } else {
      localDirty = true;
      void syncNow();
      void connectRealtime();
    }
  });

  window.addEventListener('online', () => {
    if (isSupabaseConfigured() && getAuthSession()) {
      void syncNow();
      void connectRealtime();
    }
  });

  window.addEventListener('offline', () => {
    if (isSupabaseConfigured() && getAuthSession()) {
      disconnectRealtime();
      setStatus('offline');
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
      // Free WebSocket connection slot if tab stays in background > 45s.
      clearTimeout(bgDisconnectTimer);
      bgDisconnectTimer = setTimeout(() => {
        if (document.visibilityState === 'hidden') disconnectRealtime();
      }, BG_DISCONNECT_MS);
    } else {
      clearTimeout(bgDisconnectTimer);
      const wasHiddenMs = hiddenAt ? Date.now() - hiddenAt : 0;
      hiddenAt = 0;
      if (isSupabaseConfigured() && getAuthSession() && navigator.onLine) {
        const needsReconnect = realtimeStatus() === 'disconnected';
        if (needsReconnect) void connectRealtime();
        if (wasHiddenMs > 20_000 || needsReconnect) {
          void syncNow({ pullOnly: !localDirty });
        }
      }
    }
  });

  refreshState();
}
