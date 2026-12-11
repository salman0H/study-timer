/** Keeps the screen awake while the timer runs; re-acquires after tab switches. */
type Sentinel = { release(): Promise<void>; addEventListener(t: 'release', fn: () => void): void };
type WakeNav = Navigator & { wakeLock?: { request(type: 'screen'): Promise<Sentinel> } };

const nav = navigator as WakeNav;
export const wakeSupported = !!nav.wakeLock;

let sentinel: Sentinel | null = null;
let wanted = false;
const listeners = new Set<(active: boolean) => void>();
const emit = () => listeners.forEach((fn) => fn(!!sentinel));
export const onWakeChange = (fn: (active: boolean) => void) => listeners.add(fn);

async function acquire() {
  if (!nav.wakeLock || sentinel || document.visibilityState !== 'visible') return;
  try {
    sentinel = await nav.wakeLock.request('screen');
    sentinel.addEventListener('release', () => {
      sentinel = null;
      emit();
    });
  } catch {
    sentinel = null;
  }
  emit();
}

export function keepAwake(on: boolean) {
  wanted = on;
  if (on) void acquire();
  else if (sentinel) void sentinel.release();
}

document.addEventListener('visibilitychange', () => wanted && void acquire());
