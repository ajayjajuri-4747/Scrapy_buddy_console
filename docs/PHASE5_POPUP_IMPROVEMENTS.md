# Phase 5 – Chrome Extension Popup Improvements

## Summary

- Popup shows **only Page Agents** whose URL patterns match the current tab.
- Header: "Scrapy Buddy"; subheader: current page **hostname**.
- Single section: **Matching Page Agents** with Run button per agent.
- **ask_when_triggered:** file picker for CSV/XLSX/XLS; file is sent with the execution request.
- **Execution feedback:** Running / Success / Error in a small feedback strip.
- Styling aligned with the dashboard (colors, typography); no decorative images.

No "Other Page Agents" section; if no agents match, a short message suggests opening the dashboard.

---

## Required manifest permissions

From `extension/manifest.json`:

- **permissions:** `activeTab`, `scripting`, `tabs`
  - **activeTab:** access to the current tab when the user invokes the extension (e.g. click icon).
  - **scripting:** inject scripts into the tab (`chrome.scripting.executeScript`).
  - **tabs:** query tabs (e.g. active tab, URL) and pass `tabId` for injection.

- **host_permissions:** `http://localhost:4000/*`, `https://*/*`, `http://*/*`
  - **localhost:4000:** backend API (scripts list, popup-run, execution result).
  - **https/http:** needed so the popup can show the current page URL/hostname (and for future use).

No new permissions were added in Phase 5.

---

## How the popup communicates with background.js

1. **Fetching agents:** The popup calls `fetch('http://localhost:4000/api/scripts')` from the popup context (allowed by host_permissions). No background involvement.

2. **Run on this tab:** The popup sends a single message to the background:
   - `chrome.runtime.sendMessage({ type: 'RUN_ON_TAB', scriptId, tabId, tabUrl [, fileArrayBuffer, fileName ] })`
   - For **ask_when_triggered**, the user picks a file; the popup reads it as `ArrayBuffer`, then includes `fileArrayBuffer` and `fileName` in the message.
   - The background replies asynchronously with `{ executionId?, status?, error? }`.

3. **Flow:**
   - Popup → `sendMessage(RUN_ON_TAB, …)` → Background
   - Background → `POST /api/executions/popup-run` (FormData with agentId, targetTabId, targetUrl, optional file) → Backend
   - Backend → creates execution, returns `{ id, code, inputRows?, inputFileName? }`
   - Background → `injectAndRun(tabId, code, inputData)` into the tab
   - Background → `POST /api/executions/:id/result` with status, logs, result
   - Background → `sendResponse(...)` back to popup
   - Popup updates the feedback UI (Running → Success / Error).

---

## How background.js injects the script into the correct tab

1. **Target tab:** The popup always uses the **current tab** (`chrome.tabs.query({ active: true, currentWindow: true })`). It sends that `tabId` in `RUN_ON_TAB`. The background uses only this `tabId` for injection (no polling or “active tab” at run time).

2. **Injection:**  
   `chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: runUserCodeInPage, args: [code, inputData] })`  
   - **target: { tabId }** – the tab chosen in the popup.
   - **world: 'MAIN'** – page context (same as page scripts), so the script can use the page’s DOM and JS.
   - **func / args** – the runner function and its arguments (code string + optional input object) are serialized and run in the page; `inputData` is set as `window.__SCRAPY_BUDDY_INPUT__` before running the user code.

3. **Input for ask_when_triggered:**  
   If the backend returned `inputRows` (and optionally `inputFileName`), the background passes `inputData = { rows, fileName }` into the injector. The page script sees `window.__SCRAPY_BUDDY_INPUT__ = { rows, fileName }` and can read it (e.g. for CSV/Excel data).

4. **Result:** The injected function captures logs and `result`, then the background sends them to the backend via `POST /api/executions/:id/result`.

---

## How to test popup execution

1. **Backend and dashboard:** From repo root run `.\start.ps1` or `npm run start` so the API is at `http://localhost:4000`.

2. **Load the extension:** Chrome → `chrome://extensions` → Enable “Developer mode” → “Load unpacked” → select the `extension` folder.

3. **Create a matching Page Agent:**  
   Dashboard → Page Agents → Create Agent. Set **URL Pattern** to match the page you’ll use (e.g. `["https://example.com/*"]` or `["*"]` for any). Save.

4. **Open a matching page:** e.g. `https://example.com`.

5. **Open the popup:** Click the Scrapy Buddy icon. You should see:
   - Header “Scrapy Buddy”
   - Subheader with hostname (e.g. `example.com`)
   - Section “Matching Page Agents” with your agent and a “Run” button.

6. **Run without input:** Click “Run”. Feedback should go Running → Success (or Error if the script throws). Check Execution History in the dashboard for the run.

7. **Run with file (ask_when_triggered):**  
   - Edit the agent: set **Input mode** to “Ask when triggered”, save.  
   - In the popup, click “Run” for that agent; a file picker should open.  
   - Choose a CSV or Excel file. Feedback should show Running → Success/Error.  
   - In the page script you can read `window.__SCRAPY_BUDDY_INPUT__.rows` and `window.__SCRAPY_BUDDY_INPUT__.fileName`.

8. **No matching agents:** Open a URL that does not match any Page Agent’s URL patterns. The popup should show: “No Page Agents match this page. Open the dashboard to create or manage agents.”

9. **Backend down:** Stop the server and open the popup. You should see an error message and the “Could not load agents…” text.

---

## Files changed (Phase 5)

| File | Change |
|------|--------|
| **backend/src/routes/executions.ts** | Added `uploadPopupRun` multer and `POST /api/executions/popup-run` (multipart: agentId, targetTabId, targetUrl, optional file). Creates execution, returns `{ id, code, inputRows?, inputFileName? }`. |
| **extension/background.js** | RUN_ON_TAB uses popup-run (FormData, optional file); `injectAndRun(tabId, code, inputData)`; `runUserCodeInPage(code, inputData)` sets `window.__SCRAPY_BUDDY_INPUT__`. |
| **extension/popup.html** | Structure: header (title + hostname), section “Matching Page Agents”, list, feedback div, hidden file input. |
| **extension/popup.css** | Dashboard-aligned theme (CSS variables), layout and feedback styles. |
| **extension/popup.js** | Only matching Page Agents; hostname from URL; file picker for ask_when_triggered; RUN_ON_TAB with optional fileArrayBuffer/fileName; feedback UI. Removed “Show all scripts”. |
| **docs/PHASE5_POPUP_IMPROVEMENTS.md** | This file. |
