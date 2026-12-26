/**
 * Lightweight, zero-dependency Supabase GoTrue Auth + PostgREST client.
 * Uses only the public anon/publishable key (RLS enforces per-user isolation).
 * Config is resolved from build-time PUBLIC_SUPABASE_* env vars or optional local override.
 */

const AUTH_KEY = 'study-timer:sb-auth';
const CFG_KEY = 'study-timer:sb-config';

export interface SupabaseConfig {
  url: string;
  anonKey: string;
  source: 'env' | 'local';
}

export interface AuthUser {
  id: string;
  email: string;
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  /** Expiry timestamp in epoch milliseconds. */
  expiresAt: number;
  user: AuthUser;
}

export interface UserProfile {
  id: string;
  email: string | null;
  display_name: string | null;
}

export type AuthErrorCode =
  | 'not_configured'
  | 'offline'
  | 'invalid_credentials'
  | 'email_not_confirmed'
  | 'user_exists'
  | 'weak_password'
  | 'rate_limit'
  | 'unknown';

export class SupabaseError extends Error {
  readonly code: AuthErrorCode;
  readonly status: number;

  constructor(code: AuthErrorCode, message: string, status = 0) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const authListeners = new Set<(session: AuthSession | null) => void>();
let cachedSession: AuthSession | null | undefined;
let refreshPromise: Promise<AuthSession | null> | null = null;
let recoveryMode = false;

export const isPasswordRecoveryMode = () => recoveryMode;
export function clearPasswordRecoveryMode() {
  recoveryMode = false;
  emitAuth(getAuthSession());
}

function envConfig(): SupabaseConfig | null {
  const url = (import.meta.env.PUBLIC_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const anonKey = (import.meta.env.PUBLIC_SUPABASE_ANON_KEY ?? '').trim();
  if (url && anonKey) return { url, anonKey, source: 'env' };
  return null;
}

export function getSupabaseConfig(): SupabaseConfig | null {
  const fromEnv = envConfig();
  if (fromEnv) return fromEnv;
  try {
    const raw = localStorage.getItem(CFG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { url?: string; anonKey?: string };
    const url = (parsed.url ?? '').trim().replace(/\/+$/, '');
    const anonKey = (parsed.anonKey ?? '').trim();
    if (url && anonKey) return { url, anonKey, source: 'local' };
  } catch {}
  return null;
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseConfig() !== null;
}

export function hasEnvSupabaseConfig(): boolean {
  return envConfig() !== null;
}

export function saveLocalSupabaseConfig(url: string, anonKey: string) {
  const cleanUrl = url.trim().replace(/\/+$/, '');
  const cleanKey = anonKey.trim();
  if (!cleanUrl || !cleanKey) {
    localStorage.removeItem(CFG_KEY);
  } else {
    localStorage.setItem(CFG_KEY, JSON.stringify({ url: cleanUrl, anonKey: cleanKey }));
  }
  emitAuth(getAuthSession());
}

export function clearLocalSupabaseConfig() {
  localStorage.removeItem(CFG_KEY);
  recoveryMode = false;
  setStoredSession(null);
}

function emitAuth(session: AuthSession | null) {
  authListeners.forEach((fn) => fn(session));
}

export function onAuthChange(fn: (session: AuthSession | null) => void) {
  authListeners.add(fn);
  return () => authListeners.delete(fn);
}

function setStoredSession(session: AuthSession | null) {
  cachedSession = session;
  try {
    if (session) localStorage.setItem(AUTH_KEY, JSON.stringify(session));
    else localStorage.removeItem(AUTH_KEY);
  } catch {}
  emitAuth(session);
}

export function getAuthSession(): AuthSession | null {
  if (cachedSession !== undefined) return cachedSession;
  try {
    const raw = localStorage.getItem(AUTH_KEY);
    if (!raw) return (cachedSession = null);
    const parsed = JSON.parse(raw) as AuthSession;
    if (parsed && parsed.accessToken && parsed.refreshToken && parsed.user?.id) {
      return (cachedSession = parsed);
    }
  } catch {}
  return (cachedSession = null);
}

function parseErrorCode(status: number, body: Record<string, unknown>): AuthErrorCode {
  const msg = String(body.msg ?? body.error_description ?? body.message ?? body.error ?? '').toLowerCase();
  if (status === 429 || msg.includes('rate limit') || msg.includes('too many')) return 'rate_limit';
  if (msg.includes('invalid login credentials') || msg.includes('invalid_grant')) return 'invalid_credentials';
  if (msg.includes('email not confirmed')) return 'email_not_confirmed';
  if (msg.includes('already registered') || msg.includes('already exists')) return 'user_exists';
  if (msg.includes('password') && (msg.includes('at least') || msg.includes('weak') || msg.includes('short'))) return 'weak_password';
  return 'unknown';
}

function normalizeSessionPayload(payload: Record<string, unknown>): AuthSession | null {
  const accessToken = typeof payload.access_token === 'string' ? payload.access_token : '';
  const refreshToken = typeof payload.refresh_token === 'string' ? payload.refresh_token : '';
  const expiresIn = typeof payload.expires_in === 'number' ? payload.expires_in : 3600;
  const userObj = payload.user as Record<string, unknown> | undefined;
  const id = typeof userObj?.id === 'string' ? userObj.id : '';
  const email = typeof userObj?.email === 'string' ? userObj.email : '';
  if (!accessToken || !refreshToken || !id) return null;
  return {
    accessToken,
    refreshToken,
    expiresAt: Date.now() + Math.max(60, expiresIn - 30) * 1000,
    user: { id, email },
  };
}

async function authFetch(
  path: string,
  body?: unknown,
  token?: string,
  method?: 'GET' | 'POST' | 'PUT',
): Promise<Record<string, unknown>> {
  const cfg = getSupabaseConfig();
  if (!cfg) throw new SupabaseError('not_configured', 'Supabase is not configured');
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new SupabaseError('offline', 'Device is offline');
  }

  const httpMethod = method ?? (body !== undefined ? 'POST' : 'GET');
  let res: Response;
  try {
    res = await fetch(`${cfg.url}${path}`, {
      method: httpMethod,
      headers: {
        apikey: cfg.anonKey,
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new SupabaseError('offline', 'Network request failed');
  }

  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {}

  if (!res.ok) {
    const code = parseErrorCode(res.status, json);
    const msg = String(json.msg ?? json.error_description ?? json.message ?? `HTTP ${res.status}`);
    throw new SupabaseError(code, msg, res.status);
  }
  return json;
}

function currentRedirectUrl(): string {
  if (typeof location === 'undefined') return '';
  return `${location.origin}${location.pathname}`;
}

export async function signUp(email: string, password: string): Promise<{ session: AuthSession | null; needsConfirmation: boolean }> {
  const redirectTo = currentRedirectUrl();
  const qs = redirectTo ? `?redirect_to=${encodeURIComponent(redirectTo)}` : '';
  const payload = await authFetch(`/auth/v1/signup${qs}`, { email: email.trim(), password });
  const session = normalizeSessionPayload(payload);
  if (session) {
    setStoredSession(session);
    return { session, needsConfirmation: false };
  }
  return { session: null, needsConfirmation: true };
}

export async function signIn(email: string, password: string): Promise<AuthSession> {
  const payload = await authFetch('/auth/v1/token?grant_type=password', { email: email.trim(), password });
  const session = normalizeSessionPayload(payload);
  if (!session) throw new SupabaseError('unknown', 'Invalid session response');
  recoveryMode = false;
  setStoredSession(session);
  return session;
}

export async function requestPasswordReset(email: string): Promise<void> {
  const redirectTo = currentRedirectUrl();
  const qs = redirectTo ? `?redirect_to=${encodeURIComponent(redirectTo)}` : '';
  await authFetch(`/auth/v1/recover${qs}`, {
    email: email.trim(),
  });
}

export async function updateUserPassword(newPassword: string): Promise<void> {
  const session = await ensureFreshSession();
  if (!session) throw new SupabaseError('invalid_credentials', 'Not signed in', 401);
  await authFetch('/auth/v1/user', { password: newPassword }, session.accessToken, 'PUT');
  recoveryMode = false;
  emitAuth(getAuthSession());
}

/**
 * Inspects URL hash on page load for Supabase auth redirect callbacks
 * (e.g. password recovery, email confirmation, or expired-link errors).
 */
export async function handleAuthRedirectCallback(): Promise<'recovery' | 'confirmed' | 'expired' | null> {
  if (typeof location === 'undefined') return null;
  const rawHash = location.hash.replace(/^#/, '');
  if (!rawHash) return null;

  if (rawHash.includes('error_code=') || rawHash.includes('error=')) {
    history.replaceState(null, '', `${location.pathname}${location.search}#account`);
    return 'expired';
  }
  if (!rawHash.includes('access_token=')) return null;

  const params = new URLSearchParams(rawHash);
  const accessToken = params.get('access_token') ?? '';
  const refreshToken = params.get('refresh_token') ?? '';
  const expiresIn = Number(params.get('expires_in') ?? '3600');
  const type = params.get('type') ?? '';
  if (!accessToken || !refreshToken) return null;

  try {
    const userPayload = await authFetch('/auth/v1/user', undefined, accessToken, 'GET');
    const id = typeof userPayload.id === 'string' ? userPayload.id : '';
    const email = typeof userPayload.email === 'string' ? userPayload.email : '';
    if (!id) return null;

    if (type === 'recovery') recoveryMode = true;
    setStoredSession({
      accessToken,
      refreshToken,
      expiresAt: Date.now() + Math.max(60, expiresIn - 30) * 1000,
      user: { id, email },
    });

    history.replaceState(null, '', `${location.pathname}${location.search}#account`);
    return type === 'recovery' ? 'recovery' : 'confirmed';
  } catch {
    return null;
  }
}

export async function signOut(): Promise<void> {
  const current = getAuthSession();
  recoveryMode = false;
  setStoredSession(null);
  if (current) {
    try {
      await authFetch('/auth/v1/logout', {}, current.accessToken);
    } catch {
      // Local session is already cleared; ignore remote logout failures offline.
    }
  }
}

export async function ensureFreshSession(): Promise<AuthSession | null> {
  const current = getAuthSession();
  if (!current) return null;
  if (Date.now() < current.expiresAt) return current;
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    try {
      const payload = await authFetch('/auth/v1/token?grant_type=refresh_token', {
        refresh_token: current.refreshToken,
      });
      const next = normalizeSessionPayload(payload);
      if (next) {
        setStoredSession(next);
        return next;
      }
      setStoredSession(null);
      return null;
    } catch (err) {
      if (err instanceof SupabaseError && (err.code === 'invalid_credentials' || err.status === 400 || err.status === 401)) {
        setStoredSession(null);
        return null;
      }
      throw err;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

export async function restSelect<T>(table: string, query = 'select=*'): Promise<T[]> {
  const cfg = getSupabaseConfig();
  if (!cfg) throw new SupabaseError('not_configured', 'Supabase is not configured');
  const session = await ensureFreshSession();
  if (!session) throw new SupabaseError('invalid_credentials', 'Not signed in', 401);

  let res: Response;
  try {
    res = await fetch(`${cfg.url}/rest/v1/${table}?${query}`, {
      method: 'GET',
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${session.accessToken}`,
        Accept: 'application/json',
      },
    });
  } catch {
    throw new SupabaseError('offline', 'Network request failed');
  }

  if (!res.ok) {
    const msg = await res.text().catch(() => '');
    throw new SupabaseError(res.status === 401 ? 'invalid_credentials' : 'unknown', msg || `HTTP ${res.status}`, res.status);
  }
  return (await res.json()) as T[];
}

export async function restUpsert<T extends Record<string, unknown>>(
  table: string,
  rows: T[],
  onConflict: string,
): Promise<void> {
  if (!rows.length) return;
  const cfg = getSupabaseConfig();
  if (!cfg) throw new SupabaseError('not_configured', 'Supabase is not configured');
  const session = await ensureFreshSession();
  if (!session) throw new SupabaseError('invalid_credentials', 'Not signed in', 401);

  let res: Response;
  try {
    res = await fetch(`${cfg.url}/rest/v1/${table}?on_conflict=${encodeURIComponent(onConflict)}`, {
      method: 'POST',
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${session.accessToken}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify(rows),
    });
  } catch {
    throw new SupabaseError('offline', 'Network request failed');
  }

  if (!res.ok) {
    const msg = await res.text().catch(() => '');
    throw new SupabaseError(res.status === 401 ? 'invalid_credentials' : 'unknown', msg || `HTTP ${res.status}`, res.status);
  }
}

export async function fetchProfile(): Promise<UserProfile | null> {
  const session = getAuthSession();
  if (!session) return null;
  const rows = await restSelect<UserProfile>('profiles', `select=id,email,display_name&id=eq.${encodeURIComponent(session.user.id)}`);
  return rows[0] ?? null;
}

export async function updateDisplayName(displayName: string): Promise<void> {
  const session = await ensureFreshSession();
  if (!session) throw new SupabaseError('invalid_credentials', 'Not signed in', 401);
  const clean = displayName.trim().slice(0, 60);
  await restUpsert(
    'profiles',
    [
      {
        id: session.user.id,
        email: session.user.email,
        display_name: clean || null,
        updated_at: new Date().toISOString(),
      },
    ],
    'id',
  );
}
