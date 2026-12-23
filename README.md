# Focusory

**Focus on your goals. Not on your distractions.**

Focusory is a local-first productivity extension for Brave and Chromium browsers. Set recurring focus schedules, block distracting websites, take limited breaks, capture distractions as tasks, and review how your planned time is going. Your data stays in the browser profile; Focusory has no account or backend.

## Screenshots

Screenshots will be added here. Suggested captures: dashboard, schedule setup, website rules, and the blocked page.

<!-- Add images under docs/screenshots/ and embed them here when available. -->

## Install in Brave

Focusory is currently installed from this project as an unpacked extension:

1. Install [Node.js 22 or newer](https://nodejs.org/) and npm.
2. Clone or download this repository, then open a terminal in the project folder.
3. Build the extension:

   ```bash
   npm install
   npm run build
   ```

4. Open `brave://extensions` and turn on **Developer mode**.
5. Choose **Load unpacked** and select the project's `dist` folder.
6. Focusory opens onboarding. Create an administrator password, then optionally add websites and a first schedule. Pin Focusory from Brave's extensions menu for quick access.

For Chrome or another Chromium browser, open `chrome://extensions` (or the browser's equivalent) and load the same `dist` folder. Chromium 120 or newer is required.

## How to use Focusory

### Add websites

Open **Websites**, choose a suggested site or enter a domain, and select its category. The browser asks for permission for each site you add; Focusory needs that permission to redirect restricted visits to its blocked page. You can add sites while locked. Changes to existing site rules require an administrator unlock.

### Create schedules and schedule types

Open **Schedules** and create a recurring weekly window. Focusory starts with one protected **Focus Mode** type (the former Learning Mode) and a removable **Job Search** type. Focus Mode blocks every enabled configured site. Job Search keeps configured Job Searching sites open and blocks the other configured sites.

You can rename Focus Mode, but cannot delete it. You can remove Job Search and create more reusable schedule types with your own names and site/category allowances. Each schedule uses one type. When no schedule is active, the **Free Time** policy applies; it is relaxed by default and can be changed in Settings.

### Breaks, tasks, and planning

- Start an allowed break from the popup when restrictions are active.
- Capture a distraction on the blocked page to add it to your task inbox without unblocking the site.
- Use **Plan Tasks** to assign tasks to today or a future date and optionally associate them with a scheduled session.
- Use the Pomodoro timer for a timed focus interval followed by an automatic break.

### Settings and protection

Protected changes (such as editing schedules, removing sites, and changing policy) require the administrator password and a short unlock session. The password has no recovery flow. Your settings, schedules, task data, and local activity summaries are stored in the browser profile.

## Development

```bash
npm install
npm run dev       # watch build; reload Focusory at brave://extensions after changes
npm run typecheck
npm test
npm run build
npm run test:e2e # requires Brave; build first
```

See the [Developer Guide](DEVELOPER_GUIDE.md) for the feature inventory, architecture, data model, permissions, security boundaries, test setup, and implementation notes.

## Privacy and limitations

Focusory does not have an account, backend, telemetry, or its own network requests. It only requests optional host access for websites you add. Blocking is enforced within the browser profile where the extension is installed; removing or disabling the extension, using another browser/profile, or revoking a site's permission stops enforcement for that context. Focusory is an accountability tool, not tamper-proof device control.
