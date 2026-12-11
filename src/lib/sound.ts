/** Soft two-note chime (no audio files) + optional system notification. */
let ctx: AudioContext | null = null;

export function chime() {
  ctx ??= new AudioContext();
  const now = ctx.currentTime;
  [660, 880].forEach((freq, i) => {
    const osc = ctx!.createOscillator();
    const gain = ctx!.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, now + i * 0.22);
    gain.gain.linearRampToValueAtTime(0.18, now + i * 0.22 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.22 + 0.9);
    osc.connect(gain).connect(ctx!.destination);
    osc.start(now + i * 0.22);
    osc.stop(now + i * 0.22 + 1);
  });
}

export async function enableNotifications(): Promise<boolean> {
  if (!('Notification' in window)) return false;
  return (await Notification.requestPermission()) === 'granted';
}

export function notify(title: string, body = '') {
  if ('Notification' in window && Notification.permission === 'granted' && document.visibilityState === 'hidden') {
    new Notification(title, { body, silent: true });
  }
}
