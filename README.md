# Scrapy Buddy

Local, self-hosted browser scripting platform: save JavaScript page scripts, run them on demand or on a schedule, and view logs and results in a dashboard. Uses a custom Chrome extension and a localhost API + React dashboard.

## Architecture

- **Dashboard (React)** – Script CRUD, "Run now", schedule, execution history. Proxies API to backend.
- **Backend (Node/Express)** – REST API, SQLite, node-cron for scheduled runs. Creates pending executions; extension polls and reports results.
- **Chrome extension (Manifest V3)** – Polls for pending executions, opens URL if needed, injects script into page, sends logs/result back to backend.

## Prerequisites

- **Node.js 18+** – either installed system-wide, or use the copy inside `Scrapy_buddy/nodejs` (see below).
- Chrome browser

## Simplest way to run (one command)

From the **Scrapy_buddy** folder in PowerShell:

```powershell
.\start.ps1
```

This script will:
- Use Node from `Scrapy_buddy/nodejs` if you put it there (no need to add Node to system PATH)
- Install dependencies in backend and dashboard **only the first time** (or when they’re missing)
- Build the backend and start **both** the API and the dashboard in one go

Then open **http://localhost:3000** for the dashboard. The API runs at **http://localhost:4000**.

You only need to run `npm install` again when you add or change dependencies; normal runs are just `.\start.ps1`.

### If you don’t use the script

If Node is already in your PATH and you prefer to run things yourself:

```powershell
cd Scrapy_buddy
npm run install-all   # once, or when dependencies change
npm run start         # builds backend and starts backend + dashboard
```

**Load the extension once:** Chrome → Extensions → Developer mode ON → Load unpacked → select the `Scrapy_buddy/extension` folder. The extension talks to the API at http://localhost:4000.

## Usage

1. **Create a script** – Dashboard → Scripts → New script. Enter name, optional description, and JavaScript code.
2. **Execution mode**
   - **Active tab** – Script runs in the currently active tab. Use "Run now" with the target page already open.
   - **Open URL then run** – Set URL patterns (JSON array, e.g. `["https://example.com"]`). First URL is opened in a new tab, then the script runs after load.
3. **Run now** – Click "Run now" on a script. Backend creates a pending execution; the extension picks it up, opens the URL (if open_and_run), injects the script, and sends logs/result back. Refresh **Execution history** to see the result.
4. **Scheduled** – Set Run at = "Scheduled" and a cron expression (e.g. `0 9 * * *` for 9:00 daily). The backend cron runs every minute and enqueues matching scripts; the extension runs them like "Run now".
5. **Result** – In your script, assign to `result` to return data, e.g. `result = document.title;` or `result = { items: [...] };`. Use `console.log(...)` for logs; both are stored in the execution log.
6. **Extension popup (run on this tab)** – Click the Scrapy Buddy extension icon on any page. The popup shows the current URL and scripts that match that page (by URL patterns). Use "Show all scripts" to list every script. Click **Run on this tab** to run a script on that exact tab only. This avoids ambiguity when multiple tabs are open. Results appear in the dashboard Execution history with source "Popup (this tab)".

## Script and execution models

**Script:** id, name, description, code, urlPatterns (JSON string), executionMode (active_tab | open_and_run), runAt (manual | scheduled), scheduleCron, enabled, createdAt, updatedAt.

**Execution log:** id, scriptId, startedAt, finishedAt, status, executionSource (dashboard_run_now | popup_run_now | scheduled), executionMode (active_tab | specific_tab | open_and_run), targetTabId, targetUrl, logs, resultJson, errorMessage.

## Project layout

```
scrapy_buddy/
├── ARCHITECTURE.md   # Data flow and module roles
├── README.md        # This file
├── backend/         # Express API + SQLite + cron
│   ├── src/
│   │   ├── index.ts
│   │   ├── db.ts
│   │   ├── types.ts
│   │   ├── scheduler.ts
│   │   └── routes/
│   └── data/        # SQLite DB (created at runtime)
├── dashboard/       # React + Vite
│   └── src/
│       ├── App.tsx
│       ├── api.ts
│       └── pages/
└── extension/       # Chrome extension (MV3)
    ├── manifest.json
    ├── background.js
    ├── popup.html
    ├── popup.js
    └── popup.css
```

## Testing the popup (multiple tabs)

1. Start backend and dashboard. Load the extension.
2. Create a script with URL patterns that match a site you’ll open (e.g. `["https://example.com"]` or `["*"]` for all).
3. Open 2–3 tabs to different pages. Go to the tab where you want to run the script.
4. Click the Scrapy Buddy extension icon. The popup shows that tab’s URL and matching scripts.
5. Click **Run on this tab**. The script runs only in that tab. Check Execution history: source = "Popup (this tab)", mode = "This tab (popup)", and the URL/tab are recorded.

## Notes

- All communication is localhost only; no cloud.
- CORS is permissive for the API so both the dashboard and the extension can call it.
- For "Run now" (dashboard) to work, the extension must be loaded and the backend must be running so the extension can poll and post results.
- **Dashboard "Run now" (active tab)** uses whichever tab Chrome considers active when the extension runs the job. For a guaranteed tab, use the **extension popup** on that page and click "Run on this tab".
