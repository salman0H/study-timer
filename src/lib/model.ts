import type { AppData, Settings } from './types';

export const PALETTE = ['#4a6fa5', '#6b8f71', '#a5754a', '#8a6aa5', '#a54a5e', '#4a95a5', '#8f8a4a', '#6f6f6f'];

export const uid = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export const defaultSettings = (): Settings => ({
  lang: (localStorage.getItem('st-lang') as Settings['lang']) || 'fa',
  theme: (localStorage.getItem('st-theme') as Settings['theme']) || 'system',
  mode: 'stopwatch',
  focusMin: 25,
  breakMin: 5,
  longBreakMin: 15,
  longEvery: 4,
  countdownMin: 45,
  dailyGoalMin: 240,
  subjectId: null,
  sound: true,
  notify: false,
  enableCognitivePrompts: true,
  spacingIntervalsDays: [1, 3, 7, 14],
});

export const emptyData = (): AppData => ({
  version: 2,
  settings: defaultSettings(),
  subjects: [],
  sessions: [],
  pauses: [],
  plans: [],
  timer: null,
  updatedAt: Date.now(),
});
