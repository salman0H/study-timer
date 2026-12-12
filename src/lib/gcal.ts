/**
 * Client-side Google Calendar read-only integration using Google Identity Services (GIS).
 * Works on static hosting (no backend required) with a Google OAuth Web Client ID.
 */
import type { PlanInput, Settings } from './types';

const GIS_SRC = 'https://accounts.google.com/gsi/client';
const SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';
const EVENTS_API = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';

interface TokenResponse {
  access_token?: string;
  error?: string;
}

interface TokenClient {
  requestAccessToken: (override?: { prompt?: string }) => void;
}

interface GisGlobal {
  google?: {
    accounts?: {
      oauth2?: {
        initTokenClient: (config: {
          client_id: string;
          scope: string;
          callback: (resp: TokenResponse) => void;
          error_callback?: (err: { type?: string }) => void;
        }) => TokenClient;
      };
    };
  };
}

interface CalendarEventItem {
  status?: string;
  transparency?: string;
  summary?: string;
  description?: string;
  start?: { dateTime?: string };
  end?: { dateTime?: string };
}

export type GCalErrorCode = 'offline' | 'script_failed' | 'denied' | 'api_failed' | 'missing_client_id';

export class GCalError extends Error {
  constructor(public code: GCalErrorCode) {
    super(code);
  }
}

let gisPromise: Promise<void> | null = null;

/** Lazily injects the Google Identity Services script only when the user initiates auth. */
function loadGis(): Promise<void> {
  if ((globalThis as unknown as GisGlobal).google?.accounts?.oauth2) return Promise.resolve();
  if (typeof navigator !== 'undefined' && !navigator.onLine) return Promise.reject(new GCalError('offline'));
  if (!gisPromise) {
    gisPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = GIS_SRC;
      script.async = true;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => {
        gisPromise = null;
        reject(new GCalError('script_failed'));
      };
      document.head.append(script);
    });
  }
  return gisPromise;
}

/** Returns the saved user Client ID or the build-time PUBLIC_GOOGLE_CLIENT_ID value. */
export function resolveGoogleClientId(settings: Settings): string {
  const envId = (import.meta.env.PUBLIC_GOOGLE_CLIENT_ID as string | undefined)?.trim() ?? '';
  return settings.googleClientId?.trim() || envId;
}

/** Basic format check for a Google OAuth Web Client ID. */
export const isValidGoogleClientId = (value: string) => /^[a-z0-9._-]+\.apps\.googleusercontent\.com$/i.test(value.trim());

/** Opens Google's OAuth consent popup and resolves with a short-lived read-only access token. */
export async function requestCalendarToken(clientId: string): Promise<string> {
  const clean = clientId.trim();
  if (!clean) throw new GCalError('missing_client_id');
  await loadGis();
  const oauth2 = (globalThis as unknown as GisGlobal).google?.accounts?.oauth2;
  if (!oauth2) throw new GCalError('script_failed');

  return new Promise<string>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clean,
      scope: SCOPE,
      callback: (resp) => {
        if (resp.error || !resp.access_token) reject(new GCalError('denied'));
        else resolve(resp.access_token);
      },
      error_callback: () => reject(new GCalError('denied')),
    });
    client.requestAccessToken({ prompt: 'consent' });
  });
}

/** Requests Google Calendar permission and loads upcoming timed events from the user's primary calendar. */
export async function fetchGoogleCalendarEvents(clientId: string, days = 7): Promise<PlanInput[]> {
  const token = await requestCalendarToken(clientId);
  const now = new Date();
  const until = new Date(now.getTime() + days * 86_400_000);
  const params = new URLSearchParams({
    timeMin: now.toISOString(),
    timeMax: until.toISOString(),
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: '250',
  });

  const res = await fetch(`${EVENTS_API}?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new GCalError('api_failed');

  const json = (await res.json()) as { items?: CalendarEventItem[] };
  const events: PlanInput[] = [];
  for (const item of json.items ?? []) {
    if (item.status === 'cancelled' || item.transparency === 'transparent') continue;
    if (!item.start?.dateTime || !item.end?.dateTime) continue;
    const start = Date.parse(item.start.dateTime);
    const end = Date.parse(item.end.dateTime);
    if (!(start > 0) || !(end > start)) continue;
    events.push({
      subject: (item.summary || 'Calendar').trim().slice(0, 60),
      title: (item.description || '').replace(/\s+/g, ' ').trim().slice(0, 120),
      start,
      end,
    });
  }
  return events;
}
