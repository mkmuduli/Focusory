# Focusory Developer Guide

**Focus on your goals. Not on your distractions.**

This guide describes the product features and implementation for contributors. For installation and everyday usage, start with the [main README](README.md). Schedules, tasks, browsing restriction events and productivity summaries stay in the browser profile's local extension storage; there is no account or backend.

A local-first productivity enforcement extension for Brave and other Chromium browsers. Focusory blocks distracting websites during the focus sessions you define, pauses restrictions for limited breaks and planned holidays, captures the distractions you were about to chase so you can handle them later, and shows you honest numbers about how your time was structured.

No account. No backend. No analytics service. No network requests of its own. Everything lives in your browser profile's extension storage.

---

## Table of contents

1. [Overview](#1-overview)
2. [Features](#2-features)
3. [Screens](#3-screens)
4. [Tech stack](#4-tech-stack)
5. [Architecture](#5-architecture)
6. [Prerequisites](#6-prerequisites)
7. [Getting started: install, develop, build, test](#7-getting-started-install-develop-build-test)
8. [Loading the production build in Brave](#8-loading-the-production-build-in-brave)
9. [First run: the administrator password](#9-first-run-the-administrator-password)
10. [Websites and host permissions](#10-websites-and-host-permissions)
11. [Schedules](#11-schedules)
12. [Capturing distractions and the task inbox](#12-capturing-distractions-and-the-task-inbox)
13. [Breaks](#13-breaks)
14. [Holidays](#14-holidays)
15. [Analytics and what the numbers mean](#15-analytics-and-what-the-numbers-mean)
16. [Permissions](#16-permissions)
17. [Privacy and local data](#17-privacy-and-local-data)
18. [Security model and limitations](#18-security-model-and-limitations)
19. [Troubleshooting](#19-troubleshooting)
20. [Testing](#20-testing)
21. [Project conventions and known trade-offs](#21-project-conventions-and-known-trade-offs)

---

## 1. Overview

Focusory is a Manifest V3 browser extension built around a single, central policy evaluator. Every part of the extension — blocking rules, the toolbar badge, the blocked page, notifications, the dashboard, and analytics — asks that evaluator what the current policy is, so the different screens cannot drift apart.

At any moment Focusory applies this policy priority:

| Priority | Mode | What happens to configured websites |
| --- | --- | --- |
| 1 | **Holiday** (today is a declared holiday) | All recurring restrictions are suspended. Nothing is blocked, and job-search window notifications are suppressed. |
| 2 | **Break** (a break is active) | All restrictions are paused until the break expires or is ended. |
| 3 | **Pomodoro focus session** | Every enabled website is blocked until focus time ends and its automatic break begins. |
| 4 | **Schedule** (a schedule type is active) | **Focus Mode** blocks every enabled website. Job Search and user-created types keep their configured categories and sites open, while blocking the other enabled sites. |
| 5 | **Free time** | With the default **relaxed** policy, nothing is blocked. With the **strict** free-time policy, every enabled website stays blocked. |

The rules behind that ordering live in `src/services/policy.service.ts` and are covered by unit and runtime integration tests.

The main enforcement mechanism is `declarativeNetRequest` (DNR), not JavaScript-only redirects. Focusory installs dynamic rules that redirect top-level navigations to an extension-owned blocked page. A `webNavigation` listener and open-tab checks act only as a fallback for navigations that slip through during a rule transition.

---

## 2. Features

- **Site blocking with `declarativeNetRequest`** — per-domain dynamic rules, updated whenever the policy changes. No broad host access is requested up front; access is requested per site when you add it.
- **Reusable schedule types** — Focusory starts with one protected **Focus Mode** (the former Learning Mode) and a removable **Job Search** type. Focus Mode blocks all enabled sites. Job Search and user-created types can allow selected categories and individual sites. Users can rename Focus Mode, but cannot delete it, and can create additional reusable types. Recurring schedules use these types and are validated so enabled windows never overlap.
- **Administrator password** — PBKDF2-HMAC-SHA-256 with 600,000 iterations, a unique 16-byte salt, and a 256-bit derived key. Stored only as a salted hash. No recovery.
- **Protected operations with a timed unlock session** — removing or changing sites, editing schedules, break policy, holidays, password changes, strict mode, free-time policy, and resets need an active unlock session. Unlocking lasts 60 seconds by default (configurable 15–600 s). The background runtime checks the session on every protected mutation, not just in the UI.
- **Blocked page with distraction capture** — the page says “Not right now. It's time to learn.”, names the attempted site, and offers a single-field capture form with optional details. Saving keeps the site blocked. The page contains no link back to the blocked site.
- **Task inbox** — pending/completed counts, category summary, search, status tabs, filters (category, website, created date range, sort), edit, complete/reopen, postpone reminder, delete. Tasks never require an administrator password.
- **Plan Tasks** — plan optional tasks for today or future dates, associate them with a date-specific occurrence of a recurring session, or keep them standalone. Tasks support pending, in-progress, completed, skipped and postponed states.
- **Pomodoro focus timer** — choose preset or custom focus and break durations, start/pause/resume/end from the popup, and transition to breaks using timestamp-based alarms. Sessions survive popup closure and browser restart.
- **Local reminders and job-search window notifications** — opt-in reminders send one local notification per reminder time; notifications show counts and categories, never task titles, and clicking one opens Focusory's task inbox — never the distracting website.
- **Limited breaks** — configurable durations (default 5, 10, 15, 30 minutes) and a daily limit (default 2). Breaks can only be started while restrictions are actually active. In strict mode a break cannot be ended early.
- **Holiday calendar** — declare future or today's local dates as holidays with an optional reason. Schedules resume automatically the next day. Past dates are rejected; duplicates conflict.
- **Dashboard and analytics** — today's status, upcoming windows, break allowance, pending captures, and range-based charts (daily/weekly blocked attempts, scheduled learning minutes vs. actual break minutes, task throughput, top blocked sites and categories) built with Recharts, loaded on demand.
- **Dark mode by default**, light theme optional and switchable without the administrator password.
- **Resilient local storage** — versioned state, corruption detection with a backup copy before recovery, and refusal to overwrite data written by a newer schema version.

---

## 3. Screens

| Screen | Where it lives | Notes |
| --- | --- | --- |
| Onboarding | Full tab opened on install (`index.html?view=tab#onboarding`) | Two steps: create the administrator password, then optionally add suggested sites and a first focus session. |
| Dashboard | Popup and full tab | Today's mode, next sessions, break allowance, pending captures, quick navigation. |
| Websites | Popup and full tab | Add from common suggestions or a custom domain/URL, choose category, enable/disable, remove, see sites missing host access. |
| Schedules | Popup and full tab | Create, edit, pause/resume, and delete recurring sessions; manage reusable schedule types. |
| Password verify | Modal dialog (`UnlockModal` + `AdminGuardProvider`) | Appears when a protected action needs an active unlock session; supports one automatic re-prompt if the session expires mid-action. |
| Blocked page | `blocked.html`, registered as a web-accessible resource | Loaded in place of the attempted site. Contains the capture form. |
| Plan Tasks | Full dashboard | Create and group date-specific tasks by session occurrence, edit status, and delete. |
| Distraction inbox | Full dashboard | Review captured distractions, search, filters, edit/postpone/delete. |
| Breaks | Popup and full tab | Start an allowed break, see today's break history, end early (unless strict mode is on). |
| Holiday calendar | Popup and full tab | Month calendar; declare or cancel holidays. |
| Analytics | Popup and full tab | Lazy-loaded chart bundle; today / 7 days / 30 days / custom ranges. |
| Settings | Popup and full tab | Unlock/lock, change password, strict mode, free-time policy, unlock duration, break policy, theme, reset protected settings, about. |

The visual language uses green for productive/learning states, red for blocked/restricted states, and blue for job-search contexts, on a dark default theme with an optional light theme.

---

## 4. Tech stack

- **Manifest V3** extension with a module service worker and two HTML entry points (`index.html`, `blocked.html`)
- **React 18** + **TypeScript 5** in strict mode (`noUnusedLocals`, `noUnusedParameters`, no `any` in application code)
- **Tailwind CSS 3** with a small custom component layer (buttons, chips, inputs, modals)
- **Vite 6** multi-entry build (fixed `dist/service-worker.js` name, hashed assets)
- **Recharts 2** for analytics charts, dynamically imported so the popup's initial bundle stays small
- **Vitest 3** + **Testing Library** + **jsdom** for unit, runtime integration, and UI tests (`@vitest/coverage-v8` for coverage)
- **Node 22 built-ins** for the real-browser smoke test: headless Brave is launched with the unpacked `dist/` build and driven over the Chrome DevTools Protocol using `fetch` + `WebSocket` (no Playwright dependency)
- **Zero runtime dependencies beyond React and Recharts**; password hashing uses Web Crypto, icons are generated by a dependency-free script.

---

## 5. Architecture

### 5.1 Source layout

```text
Focusory/
├── public/
│   ├── manifest.json          # MV3 manifest (copied verbatim to dist/)
│   └── icons/                 # Generated PNG icons (16/32/48/128)
├── scripts/
│   └── generate-icons.mjs     # Dependency-free icon generator
├── src/
│   ├── background/
│   │   ├── service-worker.ts  # Wires top-level Chrome event listeners to the runtime
│   │   ├── runtime.ts         # State machine: messages, auth, reconciliation, attempts, tabs, notifications
│   │   ├── blocking-engine.ts # Pure URL/domain matching and open-tab helpers
│   │   ├── rule-manager.ts    # DNR dynamic rule sync + blocked page URL build/parse
│   │   ├── scheduler.ts       # Alarm plan (tick, transition, reminder, auth lock)
│   │   ├── notification-manager.ts
│   │   ├── gateway.ts         # RuntimeGateway interface (Chrome boundary for testability)
│   │   └── chrome-gateway.ts  # Chrome implementation of RuntimeGateway
│   ├── services/              # Pure business logic (no React, no Chrome where avoidable)
│   │   ├── policy.service.ts
│   │   ├── schedule.service.ts
│   │   ├── break.service.ts
│   │   ├── holiday.service.ts
│   │   ├── task.service.ts
│   │   ├── analytics.service.ts
│   │   ├── domain.service.ts
│   │   ├── password.service.ts
│   │   ├── storage.service.ts
│   │   ├── permissions.service.ts
│   │   └── messaging.service.ts
│   ├── blocked/               # Blocked page entry: BlockedPage.tsx, TaskCaptureForm.tsx
│   ├── popup/                 # App shell, Onboarding, AuthControl, pages/*
│   ├── features/              # Feature components (tasks, websites, schedules, holidays, settings, common)
│   ├── components/            # Shared UI primitives, UnlockModal, ModeBadge, ErrorBoundary
│   ├── hooks/                 # ExtensionProvider, AdminGuardProvider, ToastProvider, useNow
│   ├── types/                 # Domain model and typed message contracts
│   ├── utils/                 # Local-date helpers, errors, ids, class names
│   └── styles/index.css
├── tests/
│   ├── *.test.ts              # Service unit tests + background runtime integration tests
│   ├── *.test.tsx             # React Testing Library tests
│   ├── helpers/               # FakeGateway, harness, UI chrome mock + fixtures
│   ├── setup.ts               # jest-dom, WebCrypto adapter, jsdom stubs, cleanup
│   └── e2e/brave-smoke.mjs    # Real headless Brave smoke test over CDP
├── dist/                      # Production build (generated; load this folder in Brave)
├── index.html                 # Popup / tab entry
├── blocked.html               # Blocked page entry
├── vite.config.ts             # Build + Vitest configuration
└── README.md
```

### 5.2 Data flow

- All UI reads and mutations go through the background runtime via `chrome.runtime.sendMessage`. UI code uses the typed `api` wrapper in `src/services/messaging.service.ts`.
- Requests are `{ type, ...payload }`; responses are `{ ok: true, data }` or `{ ok: false, error: { code, message, field? } }`. Client code turns failures into `FocusGuardApiError` with the same code/message/field.
- After any state change the runtime broadcasts `FG_STATE_DIRTY`; `ExtensionProvider` refetches `GET_STATE`. Open views also refresh on focus, on visibility changes, and on a 30-second poll so time-based transitions appear even if a broadcast is missed.
- Every request is serialized through an exclusive queue in the service worker, so concurrent messages and alarms cannot interleave state writes.
- `RuntimeGateway` (`src/background/gateway.ts`) isolates every Chrome API call. Production uses `createChromeGateway()`; tests use an in-memory `FakeGateway` with a controllable clock, so the full runtime can be tested without a browser.

### 5.3 Background service worker and lifecycle

The service worker registers all listeners synchronously at the top level — `onInstalled`, `onStartup`, `alarms.onAlarm`, `runtime.onMessage`, `webNavigation.onCommitted`, `webNavigation.onHistoryStateUpdated`, `notifications.onClicked`, and `permissions.onAdded/onRemoved`. Chromium can therefore wake a suspended worker for any event.

On every wake and every event, the runtime reloads state from `chrome.storage.local`, re-evaluates the policy, and reconciles:

1. **DNR dynamic rules** — one redirect rule per currently blocked domain that has host permission.
2. **Toolbar badge and title** — count of blocked sites and a mode label.
3. **Alarms** — a one-minute safety tick, a `fg:transition` alarm at the next boundary (session start/end, break expiry, midnight), a reminder alarm for the next task reminder, and `fg:auth-lock` when an unlock session ends.
4. **Open tabs** — when the policy changes, already-open tabs on blocked domains are redirected to the blocked page, so a site opened before a session starts does not stay usable.
5. **Notifications** — due task reminders (once per reminder time) and job-search window reminders when a window starts and pending tasks exist (suppressed on holidays).

State is never kept only in worker memory: suspension or browser restart loses nothing. A short-lived dedupe map (3 seconds, keyed by domain and URL) prevents React StrictMode double-effects or quick duplicate opens from recording the same blocked attempt twice.

### 5.4 Policy evaluation and DNR rules

`evaluatePolicy()` is a pure function of state plus the current time and timezone. The runtime converts the blocked-domain list into dynamic DNR rules through `syncDynamicRules()`:

- One rule per blocked configured domain, with sequential IDs starting at 1.
- `resourceTypes: ['main_frame']`, `priority: 1`.
- The condition uses a regex built from the escaped domain that matches the apex and its subdomains over `http`/`https`.
- The action redirects to `${blockedPageUrl}?url=\0`, where `\0` is the original URL. The manifest exposes only `blocked.html` as a web-accessible resource.

Because Chromium only lets an extension redirect a URL it has host access to, the runtime first checks `chrome.permissions.contains` for the domain's origin pattern. Domains without permission get **no rule**; the snapshot flags them via `hostPermissions[domain] === false` and also lists them in `unprotectedDomains`. The Websites screen and dashboard surface a warning so a site is never silently treated as protected.

The blocked page decodes the attempted URL from the query string itself (no `URLSearchParams`, which would turn `+` into spaces) and accepts only `http(s)` URLs. It asks the runtime for a `BlockedContext` (whether the site is still blocked, the reason, the site's label and category, theme). If the policy changed between redirect and page load — for example a break started or a schedule ended — the page shows a neutral “This site isn’t restricted right now” state with a continue link. Otherwise it records the blocked attempt (deduplicated) and shows the capture form.

### 5.5 Password and unlock session

- Algorithm: PBKDF2-HMAC-SHA-256, 600,000 iterations, 16 random salt bytes, 256-bit output. Hash and salt are stored base64-encoded with the algorithm name and iteration count, so existing credentials remain verifiable if defaults change.
- Verification always performs a full derivation and compares bytes in constant time. Malformed stored credentials return `false`.
- Password policy: 8–128 characters, never trimmed, confirmation must match, a new password must differ from the current one.
- The administrator unlock session lives in `chrome.storage.session` (falling back to worker memory if session storage is unavailable) and is checked inside the runtime on every protected mutation. UI guards only decide when to prompt; they are not the security boundary.
- `SETUP_PASSWORD` is allowed only while no password exists, and briefly auto-unlocks the new administrator so onboarding can be finished. `CHANGE_PASSWORD` requires the current password, locks the session afterwards, and cannot be undone.
- `AdminGuardProvider.runProtected` wraps protected UI actions: it prompts when no active unlock exists, and if a mutation still fails with `AUTH_REQUIRED` (session expired in between), it re-prompts once and retries.

### 5.6 Storage

- One key in `chrome.storage.local`: `focusguard:state`, holding `PersistedState` with `schemaVersion: 5`. Migrations add Pomodoro state, date-specific task planning, and reusable schedule types without changing existing task data.
- Shapes are validated and repaired on load where safe (for example dropped invalid entries); a **newer** `schemaVersion` is refused with `STORAGE_ERROR` and never overwritten.
- Corrupt JSON or structurally invalid state is copied to `focusguard:corrupt-backup:<timestamp>`, then a fresh default state is created and `meta.storageRecoveredAt` is set in the snapshot, which the Dashboard surfaces as a notice.
- Partial password credentials (for example a hash with no salt) are treated as corruption rather than silently disabling the password.
- Attempts are capped (10,000, oldest dropped) and break sessions are capped (2,000), so local storage does not grow without bound.

---

## 6. Prerequisites

- **Node.js 22 or newer** and npm (developed with Node 22.14 and npm 10.9). Node 22 is required for the e2e script's built-in `fetch`/`WebSocket`; the build and unit tests work on current LTS releases.
- **Brave** (or another Chromium browser, version 120+) for installing the extension. The e2e script looks for Brave at the standard macOS path, common Linux paths, or `BRAVE_PATH`.
- No global tooling is required; everything is installed locally via `npm install`.

---

## 7. Getting started: install, develop, build, test

```bash
npm install            # install dependencies
npm run dev            # watch build: rebuilds dist/ on changes (reload the extension in brave://extensions)
npm run build          # type-check (src + tests) and produce the production build in dist/
npm run typecheck      # tsc --noEmit only
npm test               # all Vitest suites (unit, runtime integration, UI)
npm run test:watch     # Vitest in watch mode
npm run test:coverage  # coverage report (text + coverage/ HTML report)
npm run test:e2e       # headless Brave smoke test against dist/ (run `npm run build` first)
npm run icons          # regenerate public/icons/*.png from the dependency-free script
```

`npm run dev` is a watch-mode build, not a dev server with hot reloading: extensions load built files, so after a rebuild click the reload icon for Focusory on `brave://extensions` (or reopen the popup/tab).

Overrides for the e2e script:

```bash
BRAVE_PATH="/path/to/brave" npm run test:e2e
```

---

## 8. Loading the production build in Brave

1. Run `npm run build`. The installable extension is the generated `dist/` folder — never load the project root.
2. Open `brave://extensions` in Brave.
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the `dist` folder.
5. Focusory opens its onboarding tab automatically. Pin the extension from Brave's extensions menu so the toolbar badge and popup are easy to reach.
6. After rebuilding, return to `brave://extensions` and click **Reload** on the Focusory card. If you load the extension for the very first time after reinstalling, re-check that optional site access is still listed under the extension's details.

Alternative Chromium browsers can load the same `dist/` folder via `chrome://extensions` in developer mode. The manifest declares `minimum_chrome_version: "120"`.

What ends up in `dist/`:

```text
dist/
├── manifest.json
├── index.html            # popup / full-tab app
├── blocked.html          # blocked page
├── service-worker.js     # MV3 background service worker
├── icons/icon{16,32,48,128}.png
└── assets/               # hashed JS/CSS chunks (analytics charts are a separate lazy chunk)
```

---

## 9. First run: the administrator password

Onboarding has two steps:

1. **Protect your focus rules** — create the administrator password and confirm it. A warning explains that there is no recovery. When you continue, Focusory stores only a salted hash and unlocks the administrator session briefly (for the configured unlock duration, 60 seconds by default) so you can configure the extension.
2. **Set up your first restrictions** — optionally add suggested distraction sites (selecting them triggers Brave's per-site host-permission prompt) and add a first focus session. Both can be skipped and done later. **Finish setup** marks onboarding complete and opens the dashboard.

### What the password protects

| Protected — requires an active unlock session | Unprotected — works while locked |
| --- | --- |
| Remove a website | View dashboard, analytics, tasks, settings, and holidays |
| Change a website's category or enable/disable it | Add websites (still needs the browser's host-permission grant) |
| Edit, delete, pause/resume, or create schedules | Create, edit, complete, reopen, postpone, or delete tasks |
| Change break policy (durations, daily limit) | Start a break (when eligible) and end it early unless strict mode is on |
| Change the admin unlock duration | Toggle dark/light theme |
| Declare or cancel a holiday | Lock settings manually |
| Change the administrator password | — |
| Turn strict mode on or off | — |
| Change the free-time policy (relaxed/strict) | — |
| Reset protected settings | — |

### Unlock session details

- The **Unlock settings** control opens the password dialog. After a successful unlock the session lasts the configured duration (15–600 seconds; default 60). The header shows a countdown and a **Lock** button.
- Every protected mutation is validated against the session in the background runtime. If the session expires while a dialog is open, the save fails with `AUTH_REQUIRED`, the UI prompts once more, and retries after a successful unlock.
- The dialog never reveals whether a particular field was wrong beyond the runtime's message; a wrong password clears the input and shows “That password is incorrect. Please try again.”
- **Change password** requires the current password and a different new password, and locks the session afterwards.

### No recovery

There is no password recovery, reset code, or backdoor, because there is no server and no account. If the administrator password is lost, protected settings cannot be changed through the UI. The only ways out are to find the password or to remove the extension and its local data (which deletes everything Focusory stored). Choose a memorable passphrase and consider having a trusted person set it, as the onboarding copy suggests.

---

## 10. Websites and host permissions

### Adding sites

- Add from the list of common distractions (Entertainment: YouTube, Netflix, Prime Video, Hotstar; Social: Instagram, Facebook, Reddit, X; Job Searching: LinkedIn, Naukri, Indeed, Glassdoor) or enter a custom domain or URL.
- Input is normalized: surrounding whitespace removed, scheme/host parsed, lowercased, `www.`/`m.`/`mobile.` stripped when more than two labels remain. Only `http`/`https` are accepted. Wildcards, embedded credentials, IPv6 literals, and public suffixes are rejected; IPv4 addresses are accepted.
- Duplicate domains (after normalization) conflict with `CONFLICT` on the `domain` field.
- **Adding never requires the administrator password. Removing, recategorizing, or disabling a site does.**

### The host-permission prompt

Focusory declares no `host_permissions`. Instead it declares `optional_host_permissions: ["*://*/*"]` and requests only the specific origins you add:

- When you click **Add selected** or the add-website button, the click handler calls `chrome.permissions.request({ origins: [...] })` synchronously inside the user gesture — Chromium only shows optional-permission prompts during user activation.
- If you deny or dismiss the prompt, nothing is added.
- If you grant it, the runtime records the website and builds DNR rules for it once it becomes blocked according to the policy.
- Removing a website releases its host permission. For IP addresses the pattern is `*://<ip>/*`; for domains it is `*://*.<domain>/*`.

Without host access, Chromium will not let an extension redirect that site's navigations. If access is later revoked (for example from Brave's extension details or site settings), Focusory re-reconciles: the site's rule is dropped and the domain appears in `unprotectedDomains`, with a visible warning on the Websites screen and dashboard. Re-adding access or re-adding the site restores blocking.

Host permissions do not let Focusory read page contents; they are used to request DNR redirects for top-level navigations and to release the permission on removal.

### Categories and what they mean

| Website category | Focus Mode | Job Search | Free time (relaxed) | Free time (strict) |
| --- | --- | --- | --- | --- |
| Entertainment | Blocked | Blocked | Open | Blocked |
| Social media | Blocked | Blocked | Open | Blocked |
| Job searching | Blocked | **Open** | Open | Blocked |
| Other | Blocked | Blocked | Open | Blocked |
| Disabled site | Open | Open | Open | Open |

The default task category offered on the blocked page follows the site's category: entertainment → Entertainment, job-search → Job Search, others → Other. You can always change it while capturing.

---

## 11. Schedules

- Built-in types: **Focus Mode** (blocks every enabled site) and **Job Search** (allows enabled job-search-category sites, blocks the rest). Focus Mode is required and renameable; Job Search can be removed.
- Users can create additional reusable schedule types with category and individual-site allowances. A schedule chooses one type; when no schedule is active, the Free Time policy applies.
- Each session has a name, type, days of week (`0` = Sunday … `6` = Saturday), local start time and end time in `HH:mm`.
- Times are **local wall-clock times** in the device's timezone at evaluation time. Days of week refer to the day the session starts.
- **Overnight sessions** are supported: if `endTime <= startTime`, the session runs into the following day. If `startTime === endTime`, the session is rejected as invalid.
- **No overlaps:** enabled sessions may not overlap in time (including overnight spill-over and touching conditions). Overlapping input fails with `CONFLICT` and field `time`. Disabled sessions do not block scheduling changes but are still validated for shape.
- **Paused sessions** stay in the list but do not affect policy. Pausing/resuming, editing, deleting, and creating sessions are all protected operations.
- A transition alarm is scheduled at the next session start or end so the mode flips promptly even if no other event occurs; the minute tick and the 30-second view poll are safety nets.
- When a job-search window starts and you have pending captured tasks, Focusory sends one local notification (with counts and categories, not titles) per session occurrence. It never opens a website. Holidays suppress this notification.

Timezone caveat: schedules use the device clock and local timezone. Travelling across timezones or changing the system timezone shifts when sessions occur; edit schedules if that matters. See [Security model and limitations](#18-security-model-and-limitations) for clock-tampering caveats.

---

## 12. Capturing distractions and the task inbox

### The blocked page

When a blocked navigation is redirected, the page shows:

- The exact heading **“Not right now. It's time to learn.”**
- Which site you tried to open (host and friendly site name) and why it is blocked (the active learning session, job-search window, strict free-time policy, or break/holiday mismatch).
- The active mode badge.
- A capture form: one required field — **“What did you want to do?”** — and a **Save to inbox** button. Pressing Enter saves.
- Optional **Add details**: notes, category, priority (Low/Medium/High), a reminder date-time with quick presets (such as “In 1 hour” and “Tomorrow, 9:00 AM”), website, and original link.
- No link to the blocked site, and no control that unblocks it.

After saving, the form is replaced by a confirmation (“Saved to your distraction inbox”) that states the site stays blocked and, if a reminder was set, that the notification will never open the site. **Open task inbox** opens the extension's inbox in a tab; returning to focus simply closes the attempt. The page is a dead end, not a detour.

If the policy changed before the page loaded, or the blocked page is opened directly without a valid attempted URL, it shows a neutral state instead of pretending the site is blocked. If the runtime cannot be reached, it shows an error with **Try again** and **Open Focusory**, and still no bypass link.

Blocked attempts are recorded by the runtime when the blocked page loads (deduplicated within 3 seconds for the same domain and URL). Capture does not unblock anything; all blocking behavior is re-derived from the policy.

### The task inbox

- Totals for **Pending** and **Completed**, pending counts by category, and the next reminder time.
- Status tabs: Pending (default), Completed, All.
- Search across title, notes, and website; expandable filters for category, website, created-from/created-to dates, and sort order (priority then reminder then newest, reminder time, or newest first). Active filter count is shown, with a Clear filters / Reset action.
- Per-task actions: complete/reopen (circle button), **Postpone** (new reminder time; one local notification), **Edit** (full task form), **Delete** (confirmation dialog). None of these require the administrator password or affect website blocking.
- A task's “Open …” link opens the original URL in a new tab. If that site is restricted at that moment, Focusory blocks it again — the link is a convenience, not a bypass.

### Reminders and notifications

- A reminder is a local browser notification delivered when a pending task's `reminderAt` is due. Each reminder fires once; completing or deleting a task cancels its pending reminder; postponing sets a fresh reminder.
- Reminder notifications aggregate due tasks and show only counts and category names, never task titles. Clicking a notification focuses or opens Focusory's task inbox.
- Notifications are only delivered while Brave is running and Focusory's alarm can wake the service worker. If the browser was closed at the due time, delivery happens at the next opportunity; the task list always shows the true reminder state.
- Capturing a task **never** unlocks a site, and no reminder ever opens a distracting site automatically.

---

## 13. Breaks

- **Configuration (protected):** up to 8 unique whole-minute durations between 1 and 120 (default `[5, 10, 15, 30]`), and a daily limit between 0 and 10 (default `2`; 0 disables breaks).
- **Starting a break is unprotected.** It requires: onboarding complete, a duration that is currently configured, no other active break, at least one break left today, and **active restrictions right now** (`blockedDomains` non-empty). If nothing would be paused — relaxed free time, a holiday, or a job-search window where only job-search sites are configured — the runtime refuses with `NO_ACTIVE_RESTRICTIONS` rather than recording a meaningless break.
- While a break is active the policy mode is `break`: no websites are blocked, and the dashboard/badge show the break countdown. The badge clears and rules are removed.
- When the break expires it settles to `completed` with `endedAt = expiresAt`. A transition alarm fires at expiry, and any reconciliation after expiry settles it even if the alarm was missed.
- **Ending early** is allowed only when strict mode is off; in strict mode it fails with `STRICT_MODE`. An early-ended break is marked `ended-early` and still counts toward the daily limit.
- **Strict mode** (protected toggle) means breaks always run to completion. **Free-time policy** (protected) is separate: strict free time keeps enabled sites blocked outside scheduled windows too; holidays and breaks still pause restrictions.
- Daily allowance resets at local midnight. Break minutes in analytics are actual elapsed break time (including early-ended breaks, capped at the current time).

---

## 14. Holidays

- A holiday is a local calendar date (`YYYY-MM-DD`) plus an optional reason (up to 160 characters). Dates in the past are rejected; duplicates conflict. The list is kept sorted by date.
- Declaring or cancelling a holiday is a protected operation.
- On a holiday, all recurring schedules are suspended for that local date: the policy mode is free with reason `holiday`, nothing is blocked, DNR rules are cleared, and job-search window notifications are suppressed. Cancelling the holiday restores the normal schedule evaluation for that date immediately.
- Schedules resume automatically on the next local date; no cleanup is needed. Past holidays remain listed as history.
- A holiday has priority over everything else, including an active break (the break still expires normally, but nothing is blocked while the holiday applies).

---

## 15. Analytics and what the numbers mean

Analytics is computed locally by `buildAnalyticsReport()` from stored blocked attempts, schedules, breaks, tasks, and holidays. Ranges: Today, 7 days, 30 days, or a custom range (up to 366 days, not starting in the future, ending no later than today).

| Metric | How it is calculated | What it does **not** claim |
| --- | --- | --- |
| **Blocked attempts** | Count of recorded visits that landed on the blocked page, grouped by day, website, category, and week. | It is not a count of “times you almost failed” beyond visits that actually hit the blocked page; deduped within 3 seconds. |
| **Scheduled learning minutes** | Elapsed clock time covered by enabled **learning** sessions inside the range, merged when sessions touch, limited to the part of each day that has elapsed, excluding holidays. The focus-session count is the number of learning sessions whose start time has passed and falls inside the range (including one still in progress today). | It is **not** measured attention, studying, or learning quality. It only says how much protected learning time your schedules set aside and that has already passed. |
| **Break minutes** | Actual elapsed break time from break sessions, capped at now and split across local day boundaries. | It is not “rest quality.” |
| **Tasks captured / completed** | Counts by task creation and completion timestamps. | Completion is self-reported. |
| **Holiday count** | Declared holidays that fall inside the range. | — |

Blocked attempts are tracked separately from scheduled learning minutes and break minutes; they are never added together into a single “productivity score.” Weekly charts use Monday-based weeks: the last 8 weeks for blocked attempts and the last 6 weeks for learning/break/task trends.

The charts are rendered with Recharts in a lazily loaded chunk (`AnalyticsPage-*.js`), so the popup starts without downloading the chart library.

---

## 16. Permissions

`public/manifest.json` declares the following:

| Permission / manifest field | Why it is needed |
| --- | --- |
| `storage` | Persist all local state (`chrome.storage.local`) and the short-lived admin unlock session (`chrome.storage.session`). |
| `declarativeNetRequest` | Install dynamic rules that redirect restricted sites to `blocked.html`; blocking is done by the browser's network layer, not by injected content scripts. |
| `alarms` | Wake the service worker for mode transitions (session start/end, break expiry, midnight), periodic reconciliation, task reminders, job-search window notifications, and admin session expiry. |
| `notifications` | Deliver opt-in local task reminders and job-search window notifications. |
| `webNavigation` | Defense-in-depth fallback: detect top-level navigations that committed despite DNR (for example during a rule transition or BFCache restore) and redirect them. |
| `tabs` | Enforce policy on tabs that are already open when a session or break starts/ends (update restricted tabs to the blocked page, focus/open Focusory's own task tab on notification click). |
| `optional_host_permissions: ["*://*/*"]` | Lets Focusory request access for one specific site at a time when you add it. No host access is granted at install time and no broad host permission is declared. Removing a site releases its permission. |
| `web_accessible_resources: blocked.html` (matches `<all_urls>`) | The DNR redirect target must be web-accessible so a navigation from any site can land on it. Only the blocked page is exposed — no scripts, styles, or other resources. |
| `action` popup, `background.service_worker` (module), icons | Standard MV3 extension entry points and toolbar UI. |

There is no `host_permissions`, no `content_scripts`, no `scripting` permission, no `cookies`, no `history`, no `bookmarks`, no `downloads`, no `management`, no `webRequest`, and no remote code. Focusory does not inject scripts into web pages and does not read page content.

---

## 17. Privacy and local data

- **Nothing leaves your device.** Focusory makes no network requests of its own: no telemetry, no sync, no update pings, no remote config, no accounts. The only network traffic is the browsing you do yourself.
- **What is stored locally (`focusguard:state`):** administrator password hash/salt/algorithm/iterations, unlock duration, strict mode, free-time policy, break policy, schedule definitions, configured websites, captured tasks (titles, notes, website, original link, category, priority, reminder timestamps), break sessions, declared holidays, blocked attempts (domain, attempted URL, timestamp, category), and UI metadata (theme, onboarding flag, notification dedupe keys, storage recovery timestamp). The admin unlock session is kept separately in `chrome.storage.session`.
- **Plaintext, not encrypted.** The store is protected only by your OS account and browser profile. Tasks and attempted URLs are stored as plain text. Do not capture secrets in task notes.
- **Notifications are discreet:** they report counts and category names, not task titles. Your OS notification settings still control whether notification contents appear on a lock screen.
- **Backups on corruption** are written locally under `focusguard:corrupt-backup:<timestamp>`; they are not uploaded anywhere. Delete them from extension storage via DevTools if you do not want to keep recovered data.
- **Removing the extension** removes its local storage (subject to browser behavior). Because there is no backup service, deleted data cannot be restored.

---

## 18. Security model and limitations

Focusory is an **accountability and friction tool enforced at the browser-extension level**. It is designed to make impulsive unblocking awkward and to keep honest promises visible. It is not an OS-level, tamper-proof parental-control or endpoint-security product. Read this section before relying on it.

### What Focusory is designed to withstand

- Impulsive changes through the UI: protected actions require the administrator password, verified in the background runtime, with short unlock sessions.
- Service-worker suspension and browser restarts: all state and auth survive in storage; alarms and events re-reconcile rules.
- Direct access to the blocked page: there is no bypass link; capture never unblocks; a stale or forged URL on the blocked page cannot unblock a site or inject links (only `http(s)` attempts are shown as text/continue targets, and only when the policy says the site is open).
- Storage corruption: corrupt state is backed up, never overwritten silently by defaults; newer schema versions are refused.
- Password handling: passwords are never stored, logged, or included in state snapshots/messages other than the password-check requests. Storage holds only a PBKDF2 hash with a unique salt.

### Limitations you should know about

1. **You (or anyone with access to the browser profile) can disable or remove the extension.** `brave://extensions` allows turning Focusory off or uninstalling it, which removes all restrictions immediately. A determined user can also open another browser, another profile, a private window where the extension is not enabled, or another device. Focusory does not and cannot prevent that. If you need stronger enforcement, combine it with OS-level controls, device administration, or a trusted person holding the administrator password and browser management rights.
2. **The local store is editable with developer tools.** Anyone with access to the browser profile's extension storage (via extension DevTools or the profile files) can edit `chrome.storage.local`: adding holidays, clearing attempts, changing settings, replacing the password hash, or deleting data. The hash is not a cryptographic integrity seal over the rest of the state. There is no server to attest time or state.
3. **The device clock and timezone drive schedules.** Changing the system clock forward past a session or declaring a holiday under false pretenses can open access. Those actions are logged only insofar as they change local state; there is no independent time authority.
4. **Blocking requires per-site host permission.** DNR cannot redirect a site Focusory does not have host access to. If a permission is denied initially or revoked later, the site is not blocked; Focusory shows it as unprotected but cannot enforce it. Re-granting access fixes it.
5. **DNR rules only cover `http`/`https` top-level navigations (`main_frame`) of configured domains and their subdomains.** They do not block subresources, embedded iframes, native applications, browser-internal pages, or content already loaded and cached/playing. Open-tab enforcement and the navigation fallback are JavaScript defense-in-depth and only run while the service worker can wake; DNR remains the primary mechanism. Very short transitions can leave a brief window in which a tab opened at the exact boundary is caught by the fallback rather than DNR.
6. **No password recovery is deliberate.** A forgotten password cannot be recovered by design. Removing the extension and its local data is the only reset, and it erases tasks, history, and settings too.
7. **Offline guessing of the hash is possible if the profile data is copied.** PBKDF2 with 600,000 iterations and a 16-byte salt makes guessing slower, but a weak passphrase can still be cracked offline. Use a strong, unique passphrase.
8. **Local data is not encrypted at rest.** Task notes, original URLs, and blocked-attempt history are plaintext in browser storage. Anyone with filesystem access to the profile can read them.
9. **Analytics measure time, not attention.** “Learning minutes” are elapsed scheduled learning time excluding holidays; they do not prove you studied, focused, or learned anything. Blocked attempts count visits that hit the blocked page and may undercount attempts that never loaded it.
10. **No cross-device sync or backup.** Rules, schedules, holidays, tasks, and history are per browser profile. Reinstalling or switching profiles starts fresh.
11. **Notifications depend on Brave and your OS.** Reminders and job-search window alerts are delivered only while Brave is running and allowed to notify; Focusory never opens a site automatically, even on notification click (it opens its own task inbox).
12. **The blocked page is web-accessible.** Any site can navigate a tab to `blocked.html` (with arbitrary query text). Focusory handles this safely — the page asks the runtime for the real context, and unblocked or invalid attempts get a neutral state with no automatic redirect — but it is not a private, secret URL.
13. **Task “Open…” links can reach restricted sites.** The link opens the original URL in a new tab. If the site is restricted at that moment it is blocked again; if it is not restricted (for example during a break or after a session), it opens. This is intended behavior, not a leak.

---

## 19. Troubleshooting

**The extension won't load in Brave**
- Make sure you ran `npm run build` and selected the `dist/` folder (the one containing `manifest.json`), not the repository root.
- Check the error shown on the Focusory card at `brave://extensions`. Brave must be version 120 or newer (`minimum_chrome_version`).
- If an old build is loaded, click **Reload** on the extension card after rebuilding.

**A site isn't blocked during a learning session**
- Open **Websites** and check for the host-access warning next to the site or the unprotected-domains notice. If Brave's permission was denied or later revoked, remove and re-add the site (or grant site access in the extension's details) so the permission prompt appears again.
- Confirm the site is enabled and its category makes sense for the current window (job-search windows keep job-search sites open).
- Confirm the session is actually active at the current local time and not paused, and that today is not a declared holiday or an active break. The dashboard and toolbar badge show the current mode.
- DNR blocks the site's domain and subdomains (for `example.com`, `www.example.com` is covered; `example.co.uk` is not). If you added the wrong domain, remove it and add the correct one.
- A site already open before the session started is redirected by open-tab enforcement; if it survives, reload that tab once. Subresources and embeds inside another unblocked page are not top-level navigations and are not blocked by DNR.
- Other browsers/profiles/private windows where Focusory is not installed or enabled are unaffected.

**Clicking Add website does nothing, or nothing is added**
- The optional host-permission prompt must appear from a direct click. If it is dismissed or denied, Focusory adds nothing by design. Click again and choose **Allow**.
- Sites with invalid input (wildcards, credentials, IPv6, public suffixes, non-http(s) schemes) are rejected with an inline message. Use a plain domain like `example.com` or a full `https://` URL.

**I forgot the administrator password**
- There is no recovery. Protected settings (removing/changing sites, schedules, holidays, break policy, strict mode, free-time policy, unlock duration, password) stay locked. You can still view the dashboard/tasks/analytics, manage tasks, add websites, take eligible breaks, and toggle the theme.
- If you were already unlocked, you can change the password from **Settings** before the session expires.
- Otherwise the only reset is to remove Focusory in `brave://extensions` and load it again, which deletes all local Focusory data.

**Password dialog says the background service is unavailable**
- The MV3 service worker may be starting up or was reloaded. Retry once; if it persists, reload the extension on `brave://extensions` or reopen the popup/tab. No data is lost by reloading.

**Schedules seem off, especially around midnight or travel**
- Schedules use local wall-clock time and the day the session **starts**. Overnight sessions continue into the next day and are shown accordingly. A DST change keeps wall-clock times (a 02:00 session stays at 02:00), so its duration in hours may shift by one hour.
- Travel across timezones changes local times; edit the schedule times if needed. The transition alarm is recalculated on every wake and state change; the minute tick and 30-second view refresh catch up if an alarm was delayed.

**A break can't be started**
- Breaks pause active restrictions, so there must be something to pause: you need at least one currently blocked site (an active learning session, a job-search window blocking some enabled site, or strict free time). During a holiday, relaxed free time, or a job-search window with only job-search sites configured, breaks are refused as unnecessary.
- Other refusal reasons: a break is already running; today's limit is used up (default 2); the chosen duration is not in the administrator's configured list; onboarding is not finished. The UI shows the runtime's explanation.
- If **End break** is refused, strict mode is on — breaks always run to completion there.

**A reminder or job-search notification didn't appear**
- Brave must be running and allowed to show notifications by your OS. Reminders fire once when due; completed tasks and tasks without a reminder are skipped. Use **Postpone** to set a new reminder time.
- If Focusory's worker was suspended, the alarm wakes it; if Brave was closed, delivery happens when it next runs and the inbox shows the reminder state.
- Job-search window notifications are sent only when the window starts, only if pending tasks exist, and never on holidays.
- Notification clicks open Focusory's task inbox, never the site from the task.

**The blocked page shows “We couldn’t load this page”**
- The runtime could not be reached to evaluate the policy. Click **Try again**. If it persists, reload the extension. The page deliberately shows no link back to the site in this state.

**The blocked page says “This site isn’t restricted right now”**
- The policy changed between the redirect and the page load (session ended, break started, holiday applies), or the page was opened directly without a valid attempted URL. While that is true, restrictions are not supposed to apply, so a continue link is offered only for a valid `http(s)` attempted URL.

**Storage recovery**
- If the stored state was corrupt, Focusory saved a copy under `focusguard:corrupt-backup:<timestamp>` in `chrome.storage.local`, started with default state, and shows a storage-recovered notice on the Dashboard. Inspect the backup via the extension's service-worker DevTools console:
  ```js
  await chrome.storage.local.get(null)
  ```
- If storage was written by a newer Focusory version (`schemaVersion` greater than 5), the extension refuses to overwrite it and surfaces `STORAGE_ERROR`. Upgrade the extension rather than downgrading.

**Analytics look empty or different from expectations**
- Blocked attempts only appear after visits actually land on the blocked page; reminders, tasks, and breaks never count as blocked attempts. Scheduled learning minutes only count for enabled learning sessions and exclude holidays; future portions of today are not counted yet. Historical data only exists from the time Focusory was installed and running. See [Analytics and what the numbers mean](#15-analytics-and-what-the-numbers-mean).

**The popup is blank right after reloading the extension**
- The service worker is still starting. Reopen the popup or use the **Try again** button on the fatal-error screen. If you use the extension's full-tab view (`index.html?view=tab`), it refreshes on focus and every 30 seconds.

**Websites tab shows “unprotected” even though I added the site before**
- The host permission was revoked or the extension was reloaded without it. Use the UI to re-add or regrant access; the runtime will rebuild the DNR rules automatically when permissions change.

---

## 20. Testing

All automated tests run with `npm test` (Vitest + jsdom) and do not require a browser. `npm run test:e2e` additionally drives real headless Brave.

### Test suites

| File | Tests | What it covers |
| --- | --- | --- |
| `tests/domain.test.ts` | 30 | Domain normalization, URL parsing, matching, regex building, category labels. |
| `tests/password.test.ts` | 8 | PBKDF2 credential creation/verification, unique salts, validation, malformed credentials, constant-time compare path. |
| `tests/schedule.service.test.ts` | 15 | Weekly windows, overnight sessions, active/next transitions, overlap validation. |
| `tests/policy.service.test.ts` | 10 | Priority order: holiday > break > learning/job-search schedule > free relaxed/strict. |
| `tests/task.service.test.ts` | 10 | Task filtering/search/sort, pending summary, next reminder, validation. |
| `tests/break.service.test.ts` | 14 | Policy validation, active break, daily allowance, expiry settlement, early end. |
| `tests/storage.service.test.ts` | 12 | Schema load/migrate/refuse-newer, corruption backup, credential validation, caps. |
| `tests/rule-manager.test.ts` | 9 | DNR dynamic rule generation, blocked-page URL build/parse, regex escaping. |
| `tests/analytics.service.test.ts` | 8 | Range validation, learning/break minutes, holidays, weekly series, totals. |
| `tests/runtime-auth.test.ts` | 14 | Password setup rules, unlock expiry/wrong password, protected request matrix, lock, restart persistence, password change, unlock duration. |
| `tests/runtime-blocking.test.ts` | 17 | Host-permission gate, add batch, remove/disable/recategorize, DNR rules per mode, transitions and alarms, restarts, revoked permissions, blocked-page attempts and dedupe, capture never unblocks, analytics separation, open-tab enforcement, navigation fallback. |
| `tests/runtime-breaks.test.ts` | 12 | Break eligibility, duration validation, daily limit and reset, strict/non-strict early end, policy protection, restart persistence. |
| `tests/runtime-tasks.test.ts` | 11 | Task CRUD while locked, reminders once and never auto-open, notification click, postponement, job-search window notifications, holiday suppression, reset protected settings. |
| `tests/runtime-schedules-holidays.test.ts` | 6 | Overlap conflicts, schedule protection and persistence, holiday declaration/cancel, suspension and next-day resume, notification suppression. |
| `tests/blocked-page.test.tsx` | 9 | Exact blocked heading, attempted site, no bypass links, quick capture + details + reminder payloads, save success, validation/server errors, neutral/error states with retry, theme, non-http URL rejection. |
| `tests/onboarding.test.tsx` | 4 | Password validation/mismatch, runtime error display, successful setup advancing to configuration, resume when a password already exists. |
| `tests/unlock.test.tsx` | 11 | Unlock modal validation/wrong/correct/unavailable errors, protected-action prompt flow (unlock → mutate), no prompt while unlocked, cancel, re-prompt on expired session, non-auth errors, API error mapping. |
| `tests/task-inbox.test.tsx` | 8 | Totals and reminder notice, status/search filtering and reset, complete/reopen, error handling, delete confirmation, edit, postpone, empty state. |

The tests use:

- **`tests/helpers/fake-gateway.ts`** — an in-memory `RuntimeGateway` with a controllable clock, alarms, permissions, DNR rules, notifications, and storage. Constructing a new runtime over the same gateway simulates service-worker suspension and browser restart; restoring from `chrome.storage.session` covers restart behavior.
- **`tests/helpers/harness.ts`** — a high-level harness (`createHarness`) with the clock fixed at Tuesday 2026-03-10 09:00 in `America/New_York`, 1,000 PBKDF2 iterations for speed (production uses 600,000), and helpers to add sites/schedules/tasks and advance time.
- **`tests/helpers/ui.ts`** — a `chrome` mock that routes the real `sendRequest` envelope through test handlers, records outgoing messages, supports `FG_STATE_DIRTY` broadcasts, and provides snapshot/task/schedule fixtures.
- **`tests/setup.ts`** — jest-dom matchers, cleanup, `matchMedia`/`ResizeObserver`/`scrollIntoView` stubs, and a Node WebCrypto adapter that copies typed arrays into Node buffers so PBKDF2 works across the jsdom realm.

### Coverage

`npm run test:coverage` writes a text summary and an HTML report under `coverage/` (ignored by git). At the time of writing, the suite has **208 tests across 18 files**, all passing. Statement coverage overall is about 57%, concentrated where it matters most:

- `src/background/runtime.ts`: ~93% statements
- the core services (policy, schedule, break, holiday, task, analytics, domain, password, storage, DNR rule manager): ~92–100%; `messaging.service.ts` is about 87% (the `openExtensionTab` helpers are covered by the e2e smoke), and `permissions.service.ts` is only exercised indirectly
- React UI coverage focuses on blocked page/capture, onboarding, the unlock and protected-action flow, and the task inbox; other presentational pages (dashboard, breaks, holidays, analytics charts, websites, schedules, settings) are type-checked and rendered in the build but do not have individual component tests.

### Real-browser smoke test (`npm run test:e2e`)

`tests/e2e/brave-smoke.mjs` launches headless Brave (`--headless=new`) with a temporary profile and the unpacked `dist/` build, then drives the Chrome DevTools Protocol using Node 22's built-in `fetch` and `WebSocket`. It verifies:

1. Brave loads the MV3 extension and starts the module service worker.
2. The onboarding tab opens in the extension origin and renders step 1 with the no-recovery notice.
3. Filling the password form and submitting goes through real WebCrypto PBKDF2 (600,000 iterations) and `chrome.storage.local`; onboarding step 2 appears.
4. Only a salted PBKDF2 hash is stored — the plaintext password is not present anywhere in the stored data.
5. Finishing onboarding persists `onboardingComplete` and opens the dashboard.
6. Navigating to Analytics loads the lazy-loaded chart chunk inside the extension tab.

The smoke test was run against the production build in headless Brave on macOS (Chromium 159 engine) and passed. It does **not** automate actual website blocking, because DNR redirects require per-domain optional host permissions that must be granted through a genuine browser permission prompt. That behavior is covered by the runtime integration tests using the fake gateway (which issues/permissions and inspects DNR rules directly).

### What is not verified by automation

- Real-world blocking of live third-party websites in Brave with user-granted optional host permissions (DNR rule shape and permission gating are unit/runtime tested, not exercised against live sites).
- OS-level notification rendering and lock-screen privacy settings.
- Long-duration soak behavior across real browser restarts, sleep/wake, and system clock changes (covered with a controllable clock in tests, not over wall-clock days).
- Accessibility audit tooling and visual regression screenshots; components use semantic roles/labels and are exercised through role/text queries in RTL tests.

---

## 21. Project conventions and known trade-offs

- **Business logic lives outside React.** Policy, schedules, breaks, holidays, tasks, analytics, password hashing, storage validation, and DNR rule generation are pure-ish modules in `src/services` and `src/background`; components render state and delegate mutations to `api` calls.
- **Strict TypeScript, no `any`.** Request/response shapes are derived from `RequestPayloads`/`ResponseData`, so a new request type gets compile-time checking across the runtime, `api` wrapper, and tests. `RequestMessage` is a discriminated union, including payload-less messages.
- **Input validation at both ends.** UI forms validate for immediate feedback; the runtime re-validates everything (types, lengths, ranges, conflicts, permissions, auth) before touching state.
- **Async and failure handling.** Every mutation is awaited; runtime errors are serialized with a stable code and optional field; UI shows field errors, form alerts, error toasts, and retry paths. Across extension contexts, `sendMessage` failures become `RUNTIME_ERROR` messages instead of unhandled rejections.
- **No fake functionality.** Every button in the UI calls a real runtime request. The e2e smoke test intentionally leaves live-site blocking and notification rendering as documented, manually verifiable behavior rather than simulating them.
- **The popup chunk is split.** Recharts is loaded only when Analytics is opened. `src/popup/App.tsx` wraps that page in `Suspense`.
- **Icons are generated, not binary blobs dropped in.** `npm run icons` regenerates `public/icons/*.png` (emerald rounded square, white shield, dark check) with a small PNG encoder and supersampling — no image dependency.
- **No `package.json` lint step.** TypeScript strict mode, `noUnusedLocals`/`noUnusedParameters`, and tests catch most issues; there is no ESLint/Prettier configuration in this project.
- **Test counts and coverage numbers** in this README reflect the latest local run. Re-run `npm test` and `npm run test:coverage` after changing code.
