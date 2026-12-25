export type Lang = 'fa' | 'en';
export type ThemePref = 'light' | 'dark' | 'system';
export type Mode = 'stopwatch' | 'pomodoro' | 'countdown';
export type Phase = 'focus' | 'break';
export type TimerStatus = 'idle' | 'running' | 'paused';
export type PlanStatus = 'pending' | 'done' | 'partial' | 'missed' | 'dropped';
export type SubjectCategory = 'study' | 'extra';

/**
 * Evidence-based study techniques grouped by relative utility (Dunlosky et al., Bjork, Paivio/Mayer):
 * - High utility: retrieval, spaced_review
 * - Moderate utility: interleaved, self_explain, elaboration, dual_coding
 * - Low utility: passive_read
 */
export type StudyTechnique =
  | 'retrieval'      // Active recall / practice testing
  | 'spaced_review'  // Distributed review session
  | 'interleaved'    // Mixing related problem types or topics
  | 'self_explain'   // Self-explanation / Feynman-style explanation
  | 'elaboration'    // Elaborative interrogation (asking why/how)
  | 'dual_coding'    // Visual summaries, diagrams, or concept maps
  | 'passive_read';  // Rereading or highlighting only

/** Learner familiarity level used for scaffolding and avoiding cognitive overload. */
export type MasteryLevel = 'novice' | 'intermediate' | 'mastered';

/** Distinguishes initial encoding from follow-up spaced review blocks. */
export type PlanKind = 'initial' | 'review';

/** 1–5 self-rating scale for calibrating desirable difficulty (3 = optimal challenge). */
export type CognitiveScale = 1 | 2 | 3 | 4 | 5;

/** Checkable sub-goal used to segment a plan into manageable chunks (ideally 3–5). */
export interface PlanChunk {
  id: string;
  text: string;
  done: boolean;
}

export interface Subject {
  id: string;
  name: string;
  color: string;
  /** Distinguishes core academic subjects ('study') from extracurricular activities ('extra'). */
  category?: SubjectCategory;
  /** Optional default book/activity title for extracurricular items. */
  defaultBookTitle?: string;
  /** Optional total pages of the book for extracurricular reading activities. */
  totalPages?: number;
  /** Optional short note or goal for an extracurricular activity. */
  activityNote?: string;
  archived?: boolean;
  /** Optional target or exam date (epoch ms) for calculating spacing gaps (10–20% rule). */
  examDate?: number;
  /** Current self-assessed familiarity with this subject. */
  mastery?: MasteryLevel;
}

/** One continuous block of focused study or extracurricular activity (epoch ms). */
export interface Session {
  id: string;
  subjectId: string;
  start: number;
  end: number;
  mode: Mode;
  /** Linked planner block ID when started from the planner. */
  planId?: string;
  /** Cognitive study technique applied during this session. */
  technique?: StudyTechnique;
  /** Optional prediction or guiding question entered before starting (generation effect). */
  preQuestion?: string;
  /** Brief free-recall summary captured at the end of the session (retrieval practice). */
  recallNote?: string;
  /** Perceived effort rating (1 = effortless/fluency risk, 3 = desirable difficulty, 5 = overloaded). */
  difficulty?: CognitiveScale;
  /** Post-retrieval confidence in retaining the material. */
  confidence?: CognitiveScale;
  /** Optional book or activity title for extracurricular sessions. */
  bookTitle?: string;
  /** Optional number of pages read during an extracurricular reading session. */
  pagesRead?: number;
  /** Optional memorable quote or takeaway captured after an extracurricular session. */
  goldenQuote?: string;
}

/** Recorded pause-to-resume interval during a focus session (epoch ms). */
export interface PauseGap {
  id: string;
  subjectId: string | null;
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
  /** Whether this block represents initial learning or a spaced review. */
  kind?: PlanKind;
  /** Recommended or chosen study technique for this block. */
  technique?: StudyTechnique;
  /** Small checkable sub-goals (3–5 items to manage working memory load). */
  chunks?: PlanChunk[];
  /** Shared topic key linking successive review cycles of the same material. */
  topicKey?: string;
  /** Review iteration index in a spacing chain (0 = initial study, 1, 2, 3...). */
  reviewStep?: number;
  /** ID of the originating plan from which this review block was generated. */
  sourcePlanId?: string;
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
  /** Show optional pre-session question and post-session recall prompts. */
  enableCognitivePrompts?: boolean;
  /** Default study technique pre-selected for new sessions. */
  defaultTechnique?: StudyTechnique;
  /** Fallback spaced-review intervals in days when no exam date is set (e.g. [1, 3, 7, 14]). */
  spacingIntervalsDays?: number[];
  /** Optional Google OAuth Web Client ID for requesting read-only Google Calendar access. */
  googleClientId?: string;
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
  /** Timestamp when the current focus phase was paused, used to measure pause-to-resume gaps. */
  pausedAt?: number | null;
  /** Cognitive metadata attached to the active timer session. */
  technique?: StudyTechnique;
  preQuestion?: string;
  planId?: string;
  /** Optional book or title entered for an active extracurricular session. */
  bookTitle?: string;
}

export interface AppData {
  version: 2;
  settings: Settings;
  subjects: Subject[];
  sessions: Session[];
  /** Recorded gaps between pausing and resuming focus sessions. */
  pauses?: PauseGap[];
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
  kind?: PlanKind;
  technique?: StudyTechnique;
  /** Accepts either raw checklist labels (e.g. schedule imports) or normalized plan chunks. */
  chunks?: (string | PlanChunk)[];
  topicKey?: string;
  reviewStep?: number;
  sourcePlanId?: string;
}
