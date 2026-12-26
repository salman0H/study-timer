/**
 * Lightweight Supabase Realtime client (Phoenix Channels WebSocket protocol)
 * for Phase 2 & Phase 3 live cross-device synchronization across active_timers
 * and core study tables (subjects, study_sessions, pause_gaps, study_plans, user_settings).
 * Zero external dependencies; authenticates via the user's JWT so RLS applies.
 */
import { ensureFreshSession, getSupabaseConfig, type AuthSession } from './supabase';
import type { TimerState } from './types';

export type RealtimeStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface RemoteTimerEvent {
  state: TimerState | null;
  deviceId: string | null;
  updatedAtMs: number;
}

type TimerHandler = (ev: RemoteTimerEvent) => void;
type DataChangeHandler = (table: string) => void;
type StatusHandler = (st: RealtimeStatus) => void;

const SYNC_TABLES = ['subjects', 'study_sessions', 'pause_gaps', 'study_plans', 'user_settings'] as const;

let socket: WebSocket | null = null;
let status: RealtimeStatus = 'disconnected';
let refCounter = 1;
let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
let retryCount = 0;
let activeUserId = '';
let activeTopic = '';
let manuallyStopped = false;

const timerHandlers = new Set<TimerHandler>();
const dataHandlers = new Set<DataChangeHandler>();
const statusHandlers = new Set<StatusHandler>();

const nextRef = () => String(refCounter++);

function setStatus(next: RealtimeStatus) {
  if (status === next) return;
  status = next;
  statusHandlers.forEach((fn) => fn(next));
}

export const realtimeStatus = () => status;

export function onRealtimeStatus(fn: StatusHandler) {
  statusHandlers.add(fn);
  return () => statusHandlers.delete(fn);
}

export function onRemoteTimer(fn: TimerHandler) {
  timerHandlers.add(fn);
  return () => timerHandlers.delete(fn);
}

export function onRemoteDataChange(fn: DataChangeHandler) {
  dataHandlers.add(fn);
  return () => dataHandlers.delete(fn);
}

function sendFrame(topic: string, event: string, payload: Record<string, unknown>, ref = nextRef()) {
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  socket.send(JSON.stringify({ topic, event, payload, ref }));
}

function clearTimers() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = undefined;
  }
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = undefined;
  }
}

export function disconnectRealtime() {
  manuallyStopped = true;
  clearTimers();
  activeUserId = '';
  activeTopic = '';
  retryCount = 0;
  if (socket) {
    try {
      socket.close(1000, 'signout');
    } catch {}
    socket = null;
  }
  setStatus('disconnected');
}

function scheduleReconnect() {
  if (manuallyStopped || !activeUserId) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    setStatus('disconnected');
    return;
  }
  clearTimeout(reconnectTimer);
  const delay = Math.min(30_000, 1500 * 2 ** Math.min(retryCount, 4));
  retryCount += 1;
  reconnectTimer = setTimeout(() => {
    void connectRealtime();
  }, delay);
}

function handleMessage(raw: string) {
  let msg: Record<string, unknown>;
  try {
    msg = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return;
  }

  const event = String(msg.event ?? '');
  const payload = (msg.payload ?? {}) as Record<string, unknown>;

  if (event === 'phx_reply' && msg.topic === activeTopic) {
    if (payload.status === 'ok') {
      retryCount = 0;
      setStatus('connected');
    } else if (payload.status === 'error') {
      setStatus('error');
    }
    return;
  }

  if (event === 'postgres_changes') {
    const data = (payload.data ?? payload) as Record<string, unknown>;
    const table = String(data.table ?? '');
    if (table === 'active_timers' || !table) {
      const record = (data.record ?? data.new) as Record<string, unknown> | undefined;
      if (!record) return;
      const state = (record.state ?? null) as TimerState | null;
      const deviceId = typeof record.device_id === 'string' ? record.device_id : null;
      const updatedAtMs = Number(record.updated_at_ms ?? Date.now());
      timerHandlers.forEach((fn) => fn({ state, deviceId, updatedAtMs }));
    } else {
      dataHandlers.forEach((fn) => fn(table));
    }
  }
}

function buildWsUrl(httpUrl: string, anonKey: string): string {
  const wsBase = httpUrl.replace(/^http:\/\//i, 'ws://').replace(/^https:\/\//i, 'wss://').replace(/\/+$/, '');
  return `${wsBase}/realtime/v1/websocket?apikey=${encodeURIComponent(anonKey)}&vsn=1.0.0`;
}

export async function connectRealtime(): Promise<void> {
  const cfg = getSupabaseConfig();
  if (!cfg || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    setStatus('disconnected');
    return;
  }

  let session: AuthSession | null = null;
  try {
    session = await ensureFreshSession();
  } catch {
    setStatus('disconnected');
    return;
  }
  if (!session) {
    disconnectRealtime();
    return;
  }

  // Already connected for this user — just refresh the JWT on the live socket.
  if (socket && socket.readyState === WebSocket.OPEN && activeUserId === session.user.id) {
    sendFrame(activeTopic, 'access_token', { access_token: session.accessToken });
    return;
  }

  if (socket && (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN)) {
    try {
      socket.close();
    } catch {}
    socket = null;
  }

  manuallyStopped = false;
  activeUserId = session.user.id;
  activeTopic = `realtime:public:user_sync:${session.user.id}`;
  setStatus('connecting');

  const ws = new WebSocket(buildWsUrl(cfg.url, cfg.anonKey));
  socket = ws;

  ws.addEventListener('open', () => {
    if (socket !== ws) return;
    const filter = `user_id=eq.${session.user.id}`;
    sendFrame(activeTopic, 'phx_join', {
      config: {
        broadcast: { self: false },
        presence: { key: '' },
        postgres_changes: [
          { event: '*', schema: 'public', table: 'active_timers', filter },
          ...SYNC_TABLES.map((table) => ({ event: '*', schema: 'public', table, filter })),
        ],
      },
      access_token: session.accessToken,
    });

    clearInterval(heartbeatTimer);
    heartbeatTimer = setInterval(() => {
      sendFrame('phoenix', 'heartbeat', {});
    }, 25_000);
  });

  ws.addEventListener('message', (ev) => {
    if (typeof ev.data === 'string') handleMessage(ev.data);
  });

  ws.addEventListener('error', () => {
    if (socket !== ws) return;
    setStatus('error');
  });

  ws.addEventListener('close', () => {
    if (socket !== ws) return;
    socket = null;
    clearInterval(heartbeatTimer);
    heartbeatTimer = undefined;
    if (!manuallyStopped) {
      setStatus('disconnected');
      scheduleReconnect();
    }
  });
}
