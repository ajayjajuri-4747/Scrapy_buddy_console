# Console Pilot Phase C: Extension-Side Batch Execution

Phase C adds extension popup and background support for Console Pilot: two popup views (Page Agents | Console Pilot), starting a batch from the popup, and row-by-row execution in the background with progress and batch log download.

## Architecture

- **Popup:** Two tabs — "Page Agents" (existing behavior) and "Console Pilot". Console Pilot view lists only `category === 'console_pilot'` agents; "Run batch" starts a batch via `POST /api/batch-runs` (saved input or with file for ask_when_triggered), then sends `START_BATCH_RUN` to the background with `{ batchRunId, agent, rows }`. Progress is shown by polling `GET_BATCH_PROGRESS` every 2s when the Console Pilot view is active or after starting a batch.
- **Background:** Handles `START_BATCH_RUN` (runs batch asynchronously, responds immediately) and `GET_BATCH_PROGRESS` (returns in-memory progress). Batch loop: resolve or create tab by `executionMode`; for each row get URL from `row["Filtered links"]`, navigate, wait load, inject script with `window.__SCRAPY_BUDDY_ROW__ = { row, rowIndex, totalRows }`, wait result with 60s timeout; map result to backend row status; `POST /api/batch-runs/:id/rows/:rowIndex/result`; random delay between `minDelayMs` and `maxDelayMs`; continue on failure. On completion, build batch log CSV and trigger `chrome.downloads.download`.

## Files Changed

| File | Change |
|------|--------|
| `extension/manifest.json` | Added `downloads` permission. |
| `extension/popup.html` | View tabs (Page Agents / Console Pilot), progress section. |
| `extension/popup.css` | Styles for `.view-tabs`, `.view-tab`, `.progress-section`, `.progress-text`. |
| `extension/popup.js` | View state `currentView`; Console Pilot list and "Run batch" (saved / file); `startConsolePilotBatch()` calling API then `START_BATCH_RUN`; progress polling and `GET_BATCH_PROGRESS`; Page Agents flow unchanged. |
| `extension/background.js` | `batchProgress` state; `injectAndRunForBatch` / `runUserCodeInPageWithRow`; `mapScriptResultToRowStatus`, `postRowResult`, `getUrlFromRow`, `randomDelay`, `downloadBatchLog`, `runBatchLoop`; handlers for `GET_BATCH_PROGRESS` and `START_BATCH_RUN`. |

## Popup State and Batch Driver

- **currentView:** `'page'` or `'console_pilot'`. Switched by tab buttons; re-renders list and section title.
- **Console Pilot Run:** Popup calls `POST /api/batch-runs` (FormData: `agentId`, `createdBy: 'extension_popup'`, optional `file`). Response: `{ batchRunId, agent, rows }`. Popup sends `chrome.runtime.sendMessage({ type: 'START_BATCH_RUN', batchRunId, agent, rows })`. Background responds `{ ok: true }` immediately and runs `runBatchLoop()` in the background.
- **Progress:** Stored in background only: `batchProgress = { running, batchRunId, agentName, totalRows, currentRowIndex, currentUrl, currentStatus, completed, message }`. Popup calls `GET_BATCH_PROGRESS` on load in Console Pilot view and after starting a batch; when `running` is true it polls every 2s. UI shows agent name, row X of Y, hostname/URL, status; when completed, shows `message` (e.g. "Batch complete. N row(s) processed.").

## Batch Execution Flow (Background)

1. **Tab:** `active_tab` → use current active tab; `open_url_from_csv_and_start` → create tab with first row URL and wait load.
2. **Per row:** Get URL from `row["Filtered links"]`. If missing, post `invalid_input` and continue. Check tab still exists; navigate (skip navigation for first row when mode is open_url_from_csv_and_start). Wait for tab load. Inject script with `__SCRAPY_BUDDY_ROW__`; wait up to 60s. Map script result to backend status (`success` | `no_data` | `script_error` | `timeout` | `navigation_interrupted`). POST row result with `status`, `message`, `durationMs`, `resultData`. Random delay between `minDelayMs` and `maxDelayMs`. Continue to next row (continue after row failure).
3. **Completion:** Fetch `GET /api/batch-runs/:id`, build CSV (rowIndex, url, status, message, startedAt, finishedAt, durationMs), download as `batch_log_{agentName}_{dd_mm_yyyy}.csv`. Set `batchProgress.completed` and `message`.

## Status Mapping

- Script returns `result = { status: "success"|"no_data"|"error", message, data? }`. Map: `success`→`success`, `no_data`→`no_data`, `error`→`script_error`. Script throw or no result → `script_error`. Timeout → `timeout`. Tab closed / navigation error → `navigation_interrupted`.

## Batch Log Download

- After all rows are processed, background fetches the run and rows from the API, builds a CSV with headers and one row per batch row, and calls `chrome.downloads.download` with a data URL. Filename: `batch_log_{sanitizedAgentName}_{dd_mm_yyyy}.csv`. No subfolder in V1 (saves to default Downloads directory).

## Test Instructions

1. Backend and dashboard running (`npm run start` or `start.ps1`). Load extension in Chrome (Developer mode → Load unpacked → select `extension` folder).
2. Create a Console Pilot agent in the dashboard: input mode With input or Ask when triggered; upload CSV with a "Filtered links" column; set execution mode (Active tab or Open URL from CSV and start); set min/max delay.
3. Open popup. Switch to "Console Pilot" tab. You should see the Console Pilot agent(s). For saved input, click "Run batch"; for ask when triggered, click "Run batch" and choose a CSV with "Filtered links".
4. Popup shows "Batch started (N row(s)). Running in background." and progress section updates (agent name, row X of Y, URL/hostname, status). Re-open popup to see current progress; when done, "Batch complete. N row(s) processed." and a batch log CSV should download.
5. Verify Page Agents view and "Run" on a page agent still work (same tab, popup-run flow). Verify Request/Automation agents are unchanged.

## Limitations (V1)

- No subfolder in Downloads (e.g. `{agent_name}_Reviews_{date}/`); single file `batch_log_...csv` in default Downloads.
- No pause/resume or retries. Row-level failures are reported; batch continues.
- Progress is in-memory in the service worker; if the extension is reloaded during a run, progress is lost and the batch may be left half-done (backend row results are still posted up to the last completed row).
