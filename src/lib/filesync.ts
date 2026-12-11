/**
 * Live JSON file sync via the File System Access API (Chromium browsers).
 * The handle is remembered in IndexedDB; permission must be re-granted
 * by a click after the browser restarts.
 */
import { del, get, set } from 'idb-keyval';
import type { AppData } from './types';
import { onPersist } from './store';

type Handle = FileSystemFileHandle & {
  queryPermission(o: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission(o: { mode: 'readwrite' }): Promise<PermissionState>;
};
export type SyncStatus = 'unsupported' | 'none' | 'needs-permission' | 'connected';

const KEY = 'study-timer:file-handle';
export const fileSupported = typeof window !== 'undefined' && 'showSaveFilePicker' in window;

let handle: Handle | null = null;
let status: SyncStatus = fileSupported ? 'none' : 'unsupported';
let writing = Promise.resolve();
const listeners = new Set<() => void>();

export const syncStatus = () => status;
export const fileName = () => handle?.name ?? '';
export const onSyncChange = (fn: () => void) => listeners.add(fn);
const setStatus = (s: SyncStatus) => {
  status = s;
  listeners.forEach((fn) => fn());
};

export async function initFileSync() {
  if (!fileSupported) return;
  handle = (await get(KEY).catch(() => null)) ?? null;
  if (handle) setStatus((await handle.queryPermission({ mode: 'readwrite' })) === 'granted' ? 'connected' : 'needs-permission');
}

/** Opens the picker. Returns the file's current text so the caller can decide what to keep. */
export async function connect(): Promise<string> {
  const picker = (window as unknown as { showSaveFilePicker(o: object): Promise<Handle> }).showSaveFilePicker;
  handle = await picker({ suggestedName: 'study-data.json', types: [{ description: 'JSON', accept: { 'application/json': ['.json'] } }] });
  await set(KEY, handle);
  setStatus('connected');
  return (await handle.getFile()).text();
}

export async function reconnect() {
  if (handle && (await handle.requestPermission({ mode: 'readwrite' })) === 'granted') setStatus('connected');
}

export async function disconnect() {
  handle = null;
  await del(KEY);
  setStatus('none');
}

export function writeFile(d: AppData) {
  if (status !== 'connected' || !handle) return;
  const h = handle;
  writing = writing.then(async () => {
    try {
      const w = await h.createWritable();
      await w.write(JSON.stringify(d, null, 2));
      await w.close();
    } catch {
      setStatus('needs-permission');
    }
  });
}

onPersist(writeFile);
