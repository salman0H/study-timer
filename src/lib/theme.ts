import type { ThemePref } from './types';

const media = matchMedia('(prefers-color-scheme: dark)');
let pref: ThemePref = 'system';

const resolve = () => (pref === 'system' ? (media.matches ? 'dark' : 'light') : pref);

export function applyTheme(next: ThemePref) {
  pref = next;
  document.documentElement.dataset.theme = resolve();
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', resolve() === 'dark' ? '#141413' : '#f7f6f3');
}

media.addEventListener('change', () => applyTheme(pref));
