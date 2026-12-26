import { get, set } from 'idb-keyval';
import type { AppData } from './types';
import { normalizeBackup } from './importer';
import { emptyData } from './model';

export { uid, PALETTE } from './model';

const KEY = 'study-timer:data';
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('study-timer') : null;

let data: AppData = emptyData();
const early = new Set<(d: AppData) => void>();
const listeners = new Set<(d: AppData) => void>();
const persistHooks = new Set<(d: AppData) => void>();
let timer: ReturnType<typeof setTimeout> | undefined;
let dirtyForCloud = false;

async function load(): Promise<AppData | null> {
  try {
    return (await get(KEY)) ?? null;
  } catch {
    const raw = localStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : null;
  }
}

async function persist() {
  clearTimeout(timer);
  timer = undefined;
  const notifyCloud = dirtyForCloud;
  dirtyForCloud = false;
  try {
    await set(KEY, data);
  } catch {
    localStorage.setItem(KEY, JSON.stringify(data));
  }
  localStorage.setItem('st-lang', data.settings.lang);
  localStorage.setItem('st-theme', data.settings.theme);
  channel?.postMessage('changed');
  if (notifyCloud) persistHooks.forEach((fn) => fn(data));
}

const emit = () => {
  early.forEach((fn) => fn(data));
  listeners.forEach((fn) => fn(data));
};

export const ready: Promise<AppData> = load().then((saved) => {
  data = (saved && normalizeBackup(saved)) || emptyData();
  return data;
});

export const getData = () => data;

/** Mutates state, schedules a save and notifies subscribers (unless silent). */
export function update(fn: (d: AppData) => void, opts: { silent?: boolean; localOnly?: boolean } = {}) {
  fn(data);
  if (!opts.localOnly) {
    data.updatedAt = Date.now();
    dirtyForCloud = true;
  }
  clearTimeout(timer);
  timer = setTimeout(persist, 250);
  if (!opts.silent) emit();
}

export function replaceData(next: AppData, opts: { localOnly?: boolean } = {}) {
  data = next;
  update(() => {}, opts);
}

/** `early` subscribers (language/theme) run before render subscribers. */
export function subscribe(fn: (d: AppData) => void, opts: { early?: boolean } = {}) {
  const set = opts.early ? early : listeners;
  set.add(fn);
  return () => set.delete(fn);
}

/** Re-render everything without changing data. */
export const refresh = () => emit();

export const onPersist = (fn: (d: AppData) => void) => persistHooks.add(fn);

export const flush = () => timer && persist();

// Keep several open tabs consistent.
channel?.addEventListener('message', async () => {
  const saved = await load();
  if (saved && saved.updatedAt > data.updatedAt) {
    data = normalizeBackup(saved) ?? data;
    emit();
  }
});

addEventListener('pagehide', () => void flush());
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && void flush());
