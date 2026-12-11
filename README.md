# درس بخون بدبخت (Study Timer)

A calm, bilingual (**Persian / English**) study timer with a **Jalali (Persian) calendar planner**, **timestamp-accurate tracking**, **live JSON file sync**, and **weekly reports** — built with **Astro**, **TypeScript**, and **GSAP**.

## Project Overview

Study Timer is designed for distraction-free studying across desktop and mobile devices. It uses a neutral, monochrome palette with self-hosted typography (**Vazirmatn**, **Inter**, and **JetBrains Mono**), zero backend dependencies, and an offline-capable PWA shell that deploys directly to **GitHub Pages**.

## Architecture

```mermaid
flowchart TD
    UI[Astro Views & Focus Overlay] --> Engine[Timestamp Timer Engine]
    UI --> Planner[Jalali Planner & Overdue Review]
    UI --> Report[Weekly Report & CSV/Print]
    Engine --> Store[Reactive Store - IndexedDB]
    Planner --> Store
    Store --> FileSync[Live JSON File Sync - FS Access API]
    Store --> Report
    Engine --> WakeLock[Screen Wake Lock API]
```

### Module Structure

| Module | Responsibility |
|---|---|
| `src/lib/engine.ts` | Timestamp-based timer (Stopwatch, Pomodoro, Countdown) with sleep/gap detection |
| `src/lib/store.ts` | IndexedDB persistence, cross-tab `BroadcastChannel` sync, and reactive subscriptions |
| `src/lib/filesync.ts` | Live auto-sync to a user-selected `study-data.json` via File System Access API |
| `src/lib/jalali.ts` | Jalali date parsing, formatting, and Saturday-start week calculations |
| `src/lib/planner.ts` | Study plan management, status evaluation, and logged-time overlap checks |
| `src/lib/review.ts` | Overdue plan review flow (Done / Partly / Not done -> Reschedule or Drop) |
| `src/lib/importer.ts` | Imports JSON schedules, `.ics` (Google Calendar) files, and v1/v2 backups |
| `src/lib/report.ts` | Saturday–Friday weekly matrix, daily averages, streak calculation, and UTF-8 CSV export |
| `src/lib/wakelock.ts` | Keeps the screen awake while running and releases automatically on pause |
| `src/lib/i18n.ts` | Full Persian (RTL) and English (LTR) localization |

## Core Features

- **Timestamp-Accurate Timer**: Calculates elapsed time from real epoch timestamps (`elapsed + (now - segStart)`), preventing drift when tabs are throttled or devices sleep. Detects long gaps and asks whether to count or discard them.
- **Three Modes**: Stopwatch, Pomodoro (customizable focus/short break/long break), and Countdown. Only active focus time is logged to the selected subject.
- **Fullscreen Focus Mode**: Press `F` for a minimal fullscreen clock with subject and Jalali date/time. Cursor auto-hides after 3 seconds.
- **Screen Wake Lock**: Prevents the screen from sleeping while the timer is running and releases the lock on pause.
- **Jalali Planner & Overdue Check**: Schedule study blocks with Jalali dates, or import `.json` / `.ics` schedules. When a scheduled block passes, the app cross-checks logged study time and asks whether it was completed, partially done, or needs rescheduling.
- **Hybrid JSON Memory**: Auto-saves to IndexedDB in all browsers, with optional live auto-sync to a local `study-data.json` file on Chromium browsers, plus manual JSON backup/restore everywhere.
- **Weekly Reports**: Saturday–Friday Jalali week breakdown with a daily bar chart, subject × day table, completion rate, streak counter, CSV export (Excel-friendly UTF-8 BOM), and print-to-PDF stylesheet.
- **Bilingual & Themed**: Seamless Persian (`rtl`) / English (`ltr`) switching and Light / Dark / System themes.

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
