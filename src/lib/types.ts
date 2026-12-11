export type Lang = 'fa' | 'en';
export type ThemePref = 'light' | 'dark' | 'system';
export type Mode = 'stopwatch' | 'pomodoro' | 'countdown';
export type Phase = 'focus' | 'break';
export type TimerStatus = 'idle' | 'running' | 'paused';
export type PlanStatus = 'pending' | 'done' | 'partial' | 'missed' | 'dropped';

export interface Subject {
  id: string;
  name: string;
  color: string;
  archived?: boolean;
}

/** One continuous block of focused study (epoch ms). */
export interface Session {
  id: string;
  subjectId: string;
  start: number;
  end: number;
  mode: Mode;
}

export interface Plan {
  id: string;
  subjectId: string;
  title: string;
  start: number;
  end: number;
  status: PlanStatus;
}

export interface Settings {
  lang: Lang;
  theme: ThemePref;
  mode: Mode;
  focusMin: number;
  breakMin: number;
  longBreakMin: number;
  longEvery: number;
  countdownMin: number;
  dailyGoalMin: number;
  subjectId: string | null;
  sound: boolean;
  notify: boolean;
}

export interface TimerState {
  mode: Mode;
  status: TimerStatus;
  phase: Phase;
  /** Start of the currently running segment, null when not running. */
  segStart: number | null;
  /** Milliseconds accumulated in this phase before segStart. */
  elapsed: number;
  /** Phase length in ms, null for stopwatch. */
  target: number | null;
  /** Completed focus phases (pomodoro). */
  cycle: number;
  subjectId: string | null;
  /** Last time the app confirmed the timer was alive. */
  heartbeat: number;
}

export interface AppData {
  version: 2;
  settings: Settings;
  subjects: Subject[];
  sessions: Session[];
  plans: Plan[];
  timer: TimerState | null;
  updatedAt: number;
}

export interface PlanInput {
  subject: string;
  title: string;
  start: number;
  end: number;
  status?: PlanStatus;
}
