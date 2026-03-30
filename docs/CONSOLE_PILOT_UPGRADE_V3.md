# Console Pilot upgrade (V3) – execution model, timeout, per-row files

## Root causes addressed

1. **Async scraper not awaited** – Previously fixed: `injectAndRunForBatch` awaits `result` when it is a Promise before resolving to the background script.
2. **Row timeout too short** – Default was 60s; long Amazon-style scrapers need minutes. **Default is now 180s (3 min)**, configurable per agent (**min 90s**).
3. **Injection vs completion** – Row status and POST now happen only after the scraper Promise resolves (or timeout), with explicit `scriptStartedAt` / `scriptCompletedAt` / `scraperDurationMs` in stored metadata.
4. **Early injection** – Added **post-load stabilization** (`POST_LOAD_STABILIZATION_MS`, 2500ms) after `tab` complete and before URL-stability polling.
5. **Per-row durability** – On `success` with non-empty `data.reviews`, the **extension** builds a CSV and triggers `chrome.downloads.download` immediately after posting the row to the backend. **`no_data` and failures do not download** an empty review CSV.

## Lifecycle (per row)

1. Validate URL (`Filtered links`) → `invalid_input` if missing  
2. Navigate → `navigation_start` / `load_complete` (timeline)  
3. Post-load delay → `post_load_stabilization_complete`  
4. URL stabilization → `stabilization_complete` or `timeout`  
5. Capture tab URL/title; probe → `probe_start` / `probe_result`  
6. Classify: `probe_failed`, `final_url_mismatch`, `review_page_not_ready`, or continue  
7. `runInjectedScriptWithTimeout(tabId, code, rowContext, scraperTimeoutMs)` → fully awaits Promise  
8. Classify: `success`, `no_data`, `timeout`, `script_runtime_error`  
9. Optional per-row CSV download (success + reviews)  
10. `postRowResult` with slim `resultData` (no full review payload in DB)  
11. Random inter-row delay  

## Files changed

| Area | File | Changes |
|------|------|--------|
| Backend DB | `backend/src/db.ts` | `agents.scraperTimeoutMs`; `batch_run_rows`: `readyStateBeforeInjection`, `scriptStartedAt`, `scriptCompletedAt`, `fileSaved` |
| Backend API | `backend/src/routes/scripts.ts` | Create/update Console Pilot agents with `scraperTimeoutMs` (90s–30m, default 3m); `toScriptResponse` |
| Backend API | `backend/src/routes/batchRuns.ts` | Batch payload includes `scraperTimeoutMs`; row POST accepts new fields + `outputPath` merge |
| Types | `backend/src/types.ts` | Agent + BatchRunRow optional fields |
| Extension | `extension/background.js` | Constants, post-load delay, timeline, `runInjectedScriptWithTimeout`, `classifyConsolePilotScraperOutcome`, per-row CSV download, slim `resultData`, sync script error short-circuit in `injectAndRunForBatch` |
| Dashboard | `dashboard/src/api.ts`, `AgentForm.tsx` | `scraperTimeoutMs` field for Console Pilot |

## Agent setting: `scraperTimeoutMs`

- **Default:** 180000 (empty in form → backend default on create)  
- **Min:** 90000  
- **Max:** 1800000 (30 min)  
- Passed in `POST /api/batch-runs` response under `agent.scraperTimeoutMs` for the extension.

## Scraper result contract (for per-row file)

For automatic row CSV download, return:

```js
{ status: 'success', message: '...', data: { reviews: [ { ... }, ... ], filename: 'optional_name.csv', reviewCount, asin, marketplace } }
```

- **`no_data`:** no download (even if `filename` present).  
- **`success`** with **empty `reviews`:** no row CSV download (avoid empty files).

## Retest

1. Rebuild backend, restart server; reload extension.  
2. Edit Console Pilot agent → set **Scraper timeout** (e.g. 180000 or 300000).  
3. Run a multi-row batch; confirm service worker logs show `timeline` phases and `scraper_resolved` after long runs.  
4. Confirm `success` rows with reviews produce a **download per row** plus batch log at end.  
5. Confirm `no_data` rows have **no** review CSV download.  
6. Inspect DB/API row: `scriptStartedAt`, `scriptCompletedAt`, `readyStateBeforeInjection`, `fileSaved`, `outputPath`.
