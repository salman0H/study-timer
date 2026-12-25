# درس بخون بدبخت (Study Timer)

**Live App:** [https://salman0h.github.io/study-timer/](https://salman0h.github.io/study-timer/)

A calm, bilingual (**Persian / English**) study timer with a **Jalali (Persian) calendar planner**, **extracurricular & reading logs**, **pause-gap tracking**, **evidence-based study methods**, **live JSON file sync**, and **weekly visual reports** — built with **Astro**, **TypeScript**, and **GSAP**.

## Project Overview

Study Timer is designed for distraction-free studying across desktop and mobile devices, including **iPhone PWA** standalone installation. It uses a calm monochrome palette with distinct accents for academic study vs. extracurricular activities, self-hosted typography (**Vazirmatn** with tabular Persian numerals, **Inter**, and **JetBrains Mono**), zero backend dependencies, and an offline-capable service worker deployed directly to **GitHub Pages**.

## Architecture

```mermaid
flowchart TD
    UI[Astro Views & Focus Overlay] --> Engine[Timestamp Timer Engine]
    UI --> Planner[Jalali Planner & Overdue Review]
    UI --> Report[Weekly Visual Reports & CSV/Print]
    Engine --> Store[Reactive Store - IndexedDB]
    Planner --> Store
    Store --> FileSync[Live JSON File Sync - FS Access API]
    Store --> Report
    Engine --> WakeLock[Screen Wake Lock API]
```

### Module Structure

| Module | Responsibility |
|---|---|
| `src/lib/engine.ts` | Timestamp-based timer (Stopwatch, Pomodoro, Countdown), sleep/gap detection, and pause-to-resume gap recording |
| `src/lib/store.ts` | IndexedDB persistence, cross-tab `BroadcastChannel` sync, and reactive subscriptions |
| `src/lib/filesync.ts` | Live auto-sync to a user-selected `study-data.json` via File System Access API |
| `src/lib/jalali.ts` | Jalali date parsing, formatting, and Saturday-start week calculations |
| `src/lib/planner.ts` | Study plan management, spaced-review scheduling, subject/activity management, and logged-time overlap checks |
| `src/lib/gcal.ts` | Direct browser-side read-only Google Calendar OAuth integration for finding free slots |
| `src/lib/review.ts` | Overdue plan review flow (Done / Partly / Not done -> Reschedule or Drop) |
| `src/lib/techniques.ts` | Evidence-based study techniques metadata (Active Recall, Spaced Review, Interleaving, Self-Explanation, etc.) |
| `src/lib/validation.ts` | Typed schema validation for subject/extracurricular creation and post-session reading forms |
| `src/lib/subjectDialog.ts` | Shared Add Subject / Extracurricular Activity modal with dynamic book fields |
| `src/lib/importer.ts` | Imports JSON schedules, `.ics` (Google Calendar) files, and v1/v2 backups (including pauses & extracurricular metadata) |
| `src/lib/report.ts` | Saturday–Friday weekly matrix, study vs. extracurricular splits, pause statistics, reading logs, streaks, and UTF-8 CSV export |
| `src/lib/wakelock.ts` | Keeps the screen awake while running and releases automatically on pause |
| `src/lib/i18n.ts` | Full Persian (RTL) and English (LTR) localization with tabular numeral and sub-minute second formatting |

## Core Features

- **Timestamp-Accurate Timer**: Calculates elapsed time from real epoch timestamps (`elapsed + (now - segStart)`), preventing drift when tabs are throttled or devices sleep. Detects long gaps and asks whether to count or discard them.
- **Three Modes**: Stopwatch, Pomodoro (customizable focus/short break/long break), and Countdown. Only active focus time is logged to the selected subject or activity.
- **Extracurricular Activities & Reading Logs**: Separate non-academic activities (such as reading books) from study subjects. Selecting **Extracurricular** (`فوق‌برنامه`) reveals optional book title, total pages, and activity goal fields inline, and prompts for optional **pages read** and a **golden quote** when a session finishes.
- **Pause-Gap Tracking**: Automatically records the exact duration between pausing and resuming a focus session, summarizing weekly pause time, count, and average gap in the report.
- **Evidence-Based Study Setup**: Dedicated Study view (`#study`) with interactive technique guides/tooltips, optional pre-session guiding questions, end-of-session free-recall notes, and difficulty/confidence ratings.
- **Fullscreen Focus Mode & Screen Wake Lock**: Press `F` for a minimal fullscreen clock with auto-hiding cursor; keeps the screen awake while running and releases automatically on pause.
- **Jalali Planner & Google Calendar Sync**: Schedule study blocks with Jalali dates, generate spaced-review follow-ups, connect Google Calendar (or import `.json` / `.ics`) to find free slots, and review overdue blocks.
- **Weekly Visual Reports**: Saturday–Friday Jalali breakdown with KPI stat cards (7-day sparklines & radial gauges), stacked **Study vs. Extracurricular** bar chart, subject distribution donut chart, weekly books & golden quotes log, zero-scroll mobile card view, UTF-8 CSV export, and print-to-PDF layout.
- **Mobile-First & iPhone PWA**: Bottom-docked navigation bar on mobile with iOS safe-area support, PNG Apple Touch / manifest icons, offline service worker, and clean production builds (`console.*` and `debugger` stripped via Vite).
- **Hybrid JSON Memory**: Auto-saves to IndexedDB in all browsers, with optional live auto-sync to a local `study-data.json` file on Chromium browsers, plus manual JSON backup/restore everywhere.

## Keyboard Shortcuts

| Key | Action |
|---|---|
| `Space` | Start / Pause timer |
| `F` | Toggle fullscreen focus view |
| `Esc` | Exit fullscreen focus view |
| `R` | Reset timer (with confirmation) |
| `N` | Skip to next Pomodoro phase |

## Getting Started

```bash
# Clone the repository
git clone https://github.com/salman0H/study-timer.git
cd study-timer

# Install dependencies
npm install

# Run development server
npm run dev

# Type-check and build for production
npm run build
```

## Schedule Import Format

JSON files accept an array of objects (compatible with `public/samples/schedule.json`):

```json
[
  {
    "subject": "ریاضی",
    "title": "مرور فصل ۳ و حل تمرین",
    "jalaliDate": "1405-09-21",
    "startTime": "10:00",
    "endTime": "12:00"
  }
]
```

Standard `.ics` calendar exports (e.g., from Google Calendar) are also supported.

## License

MIT © 2026
