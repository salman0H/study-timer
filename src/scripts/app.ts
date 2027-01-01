/** App shell: routing, language/theme, shortcuts, tick loop and background checks. */
import { gsap } from 'gsap';
import { ready, getData, subscribe, refresh } from '../lib/store';
import { markUserActivity, onPhaseEnd, reset, resolveGap, skip, tick, timerOf, toggle } from '../lib/engine';
import { applyLang, dur, t, time } from '../lib/i18n';
import { applyTheme } from '../lib/theme';
import { keepAwake } from '../lib/wakelock';
import { chime, notify } from '../lib/sound';
import { ask, confirmDialog, toast } from '../lib/ui';
import { reviewOverdue } from '../lib/review';
import { overdue } from '../lib/planner';
import { initCloudSync } from '../lib/cloudSync';
import { handleAuthRedirectCallback } from '../lib/supabase';

const TABS = ['timer', 'study', 'plan', 'report', 'settings', 'account'];
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

function route() {
  const id = TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'timer';
  document.body.dataset.view = id;
  document.querySelectorAll<HTMLElement>('[data-view]').forEach((v) => {
    const show = v.dataset.view === id;
    const wasHidden = v.hidden;
    v.hidden = !show;
    if (show && wasHidden && !reduced) {
      if (id === 'account') {
        const panel = v.querySelector<HTMLElement>('.auth-panel');
        const visual = v.querySelector<HTMLElement>('.auth-visual');
        if (visual) gsap.fromTo(visual, { opacity: 0 }, { opacity: 1, duration: 0.35, ease: 'power2.out' });
        if (panel) gsap.fromTo(panel, { y: 64, opacity: 0 }, { y: 0, opacity: 1, duration: 0.48, ease: 'power3.out', clearProps: 'transform' });
      } else {
        gsap.fromTo(v, { opacity: 0, y: 6 }, { opacity: 1, y: 0, duration: 0.25, ease: 'power2.out' });
      }
    }
  });
  document.querySelectorAll<HTMLElement>('[data-tab]').forEach((a) => a.setAttribute('aria-current', String(a.dataset.tab === id)));
}

const dialogOpen = () => !!document.querySelector<HTMLDialogElement>('#app-dialog')?.open;
const focusOpen = () => !document.getElementById('focus-overlay')?.hidden;
const isTimerView = () => document.body.dataset.view === 'timer';
const typing = (e: Event) => (e.target as HTMLElement).closest('input, textarea, select, [contenteditable]');

function shortcuts(e: KeyboardEvent) {
  if (e.metaKey || e.ctrlKey || e.altKey || dialogOpen() || typing(e)) return;
  if (e.code === 'Escape') {
    if (focusOpen()) document.dispatchEvent(new CustomEvent('focus-close'));
    return;
  }
  // Only trigger timer keyboard shortcuts while on the Timer view (or inside full-screen Focus overlay).
  if (!isTimerView() && !focusOpen()) return;
  // e.code works on any keyboard layout (Persian included).
  switch (e.code) {
    case 'Space':
      // Also blocks the native "click focused button" so Space never hits Reset by accident.
      e.preventDefault();
      if (!e.repeat) {
        const tm = timerOf();
        if (tm.status !== 'running' && !(tm.subjectId ?? getData().settings.subjectId)) toast(t('noSubjectWarn'));
        toggle();
      }
      break;
    case 'KeyF':
      document.dispatchEvent(new CustomEvent('focus-view'));
      break;
    case 'Escape':
      document.dispatchEvent(new CustomEvent('focus-close'));
      break;
    case 'KeyR':
      void confirmDialog(t('confirmReset'), t('reset'), true).then((ok) => {
        if (!ok) return;
        const ended = reset();
        if (ended) document.dispatchEvent(new CustomEvent('timer-reset', { detail: ended }));
      });
      break;
    case 'KeyN':
      skip();
      break;
  }
}

let asking = false;
async function handleGap(gap: { gapFrom: number; gapTo: number }) {
  if (asking) return;
  asking = true;
  const { action } = await ask({
    title: t('sleepTitle'),
    body: t('sleepBody', { from: time(gap.gapFrom), to: time(gap.gapTo), dur: dur(gap.gapTo - gap.gapFrom) }),
    actions: [
      { id: 'discard', label: t('discard') },
      { id: 'keep', label: t('countIt'), variant: 'primary' },
    ],
  });
  resolveGap(gap.gapFrom, gap.gapTo, action === 'keep');
  asking = false;
}

function heartbeat() {
  const gap = tick();
  if (gap) void handleGap(gap);
}

ready.then(async () => {
  let lang = '';
  let theme = '';
  subscribe(
    (d) => {
      if (d.settings.lang !== lang) applyLang((lang = d.settings.lang));
      if (d.settings.theme !== theme) applyTheme((theme = d.settings.theme) as typeof d.settings.theme);
      keepAwake(timerOf(d).status === 'running');
    },
    { early: true },
  );
  refresh();

  const authCallback = await handleAuthRedirectCallback();
  route();
  initCloudSync();

  if (authCallback === 'recovery') {
    toast(t('authRecoveryReady'));
  } else if (authCallback === 'confirmed') {
    toast(t('authEmailConfirmed'));
  } else if (authCallback === 'expired') {
    toast(t('authLinkExpired'));
  }

  addEventListener('hashchange', route);
  addEventListener('keydown', shortcuts);
  addEventListener('keyup', (e) => e.code === 'Space' && (isTimerView() || focusOpen()) && !typing(e) && !dialogOpen() && e.preventDefault());

  onPhaseEnd(({ phase }) => {
    const s = getData().settings;
    if (s.sound) chime();
    if (s.notify) notify(t('phaseDone', { phase: t(phase) }), t('appName'));
  });

  // Track real user presence so an unattended stopwatch cannot log ghost hours overnight.
  const touchActivity = () => markUserActivity();
  addEventListener('pointerdown', touchActivity, { passive: true });
  addEventListener('keydown', touchActivity, { passive: true });
  addEventListener('touchstart', touchActivity, { passive: true });

  // Ticks are cheap; real time comes from timestamps, so throttling is harmless.
  heartbeat();
  setInterval(heartbeat, 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      markUserActivity();
      heartbeat();
    }
  });

  // Ask about finished plans when the app opens and whenever we are not studying.
  const maybeReview = () => timerOf().status !== 'running' && overdue().length && void reviewOverdue();
  setTimeout(maybeReview, 600);
  setInterval(maybeReview, 60_000);
});
