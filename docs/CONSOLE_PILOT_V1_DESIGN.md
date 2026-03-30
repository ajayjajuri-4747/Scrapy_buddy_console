# Console Pilot V1 – Architecture & Design

## 1. Architecture overview

Console Pilot is a **fourth agent category** in Scrapy Buddy: extension-driven, batch, page-context execution. Each row from an input file (CSV/XLSX/XLS) is processed in sequence: open the row’s URL (from required column **Filtered links**), inject and run the agent’s script in that page, capture a structured result, log the row outcome, wait a random delay, then continue. No site-specific URL logic: **Filtered links** is the single source of navigation.

---

## 2. Four-category system

| Category         | Runtime        | Trigger              | Input model                    | Use case                          |
|-----------------|----------------|----------------------|--------------------------------|-----------------------------------|
| **page**        | Extension      | Single run, one tab  | Optional (saved / ask)         | One-off page scripts (Tampermonkey-style) |
| **request**     | Backend Python | Dashboard / schedule | Optional (saved / ask)         | API/HTTP/curl-style scripts       |
| **automation**  | Backend Playwright | Dashboard / schedule | Optional (saved / ask)     | Full-browser automation           |
| **console_pilot** | Extension   | Dashboard / popup    | **Required** (saved or ask)    | Batch: many URLs, one script, row-by-row in page context |

Rules:

- **Console Pilot is extension-only** (like Page Agents). No backend runner for Console Pilot.
- The **existing Scrapy Buddy extension** can support both Page Agents and Console Pilot in one extension: e.g. one popup with a switch/tabs “Page Agents” | “Console Pilot” so the popup only lists agents of the selected type. No mixing of Request/Automation in the extension.
- **Input is mandatory** for Console Pilot: “With Input” (saved file) or “Ask for Input When Triggered”. “Without Input” is not offered for this category.

---

## 3. Backend vs extension responsibility

### Backend

- **Agent CRUD** for `category = 'console_pilot'` (same `/api/scripts` surface; category filter in dashboard).
- **Validation**: For Console Pilot input uploads, require a **Filtered links** column (case-insensitive or normalized). Reject save/run if missing.
- **Delay config**: Store `minDelayMs` and `maxDelayMs` on the agent (new columns).
- **Batch run lifecycle**:
  - **Start batch**: POST creates a `batch_run` and optionally accepts multipart input file (for ask_when_triggered). Validate `Filtered links`, parse rows, persist batch run + rows (or row count and JSON payload for extension).
  - **Row result**: Extension POSTs each row result (status, message, duration, etc.); backend updates `batch_run_row` and batch run progress.
  - **End batch**: Extension notifies completion or backend infers from “all rows processed”.
- **No execution of Console Pilot script in backend**; no Python/Playwright for this category.

### Extension

- **Console Pilot popup (or view)**: List only Console Pilot agents (matching current page URL pattern if desired, or “Show all Console Pilot” for V1). Trigger “Run batch” with optional file picker (ask_when_triggered).
- **Batch driver**: Receive batch run id + rows (or fetch rows by batch run id). For each row in order:
  1. Navigate to `row["Filtered links"]` (in current tab for “Active Tab”, or open first tab for “Open URL from CSV and Start”).
  2. Wait for load (with timeout).
  3. Inject script; expose row (e.g. `window.__CONSOLE_PILOT_ROW__`) and expect structured `result` (see below).
  4. Map script result + errors to row status: success, no_data, script_error, timeout, navigation_interrupted, runtime_interrupted.
  5. POST row result to backend.
  6. Random delay between `minDelayMs` and `maxDelayMs`.
  7. Continue to next row even on failure.
- **Batch log CSV**: Build CSV (row index, Filtered links, status, message, started_at, finished_at, duration_ms, output path if any). Save to Downloads via `chrome.downloads` into folder `{agent_name}_Reviews_{dd_mm_yyyy}/` with file `batch_log_{agent_name}_{dd_mm_yyyy}.csv`. (V1: folder + batch log only; per-row file downloads optional later.)
- **Progress UX**: Show “Running row X of Y”, current URL, and optionally counts by status.

---

## 4. Data model changes

### 4.1 Agents table

- **category**: Allow `'console_pilot'` in addition to `page`, `request`, `automation`.
- **inputMode** (for Console Pilot): Only `saved_input` (“With Input”) or `ask_when_triggered` (“Ask for Input When Triggered”). Dashboard/API validate: for `console_pilot`, reject `without_input`.
- **minDelayMs** (new, nullable): Integer, min delay between rows (ms).
- **maxDelayMs** (new, nullable): Integer, max delay between rows (ms). Backend can enforce `maxDelayMs >= minDelayMs`.

Default delays if null: e.g. min 1000, max 3000.

### 4.2 Batch run model

**batch_runs**

| Column        | Type    | Description |
|---------------|---------|-------------|
| id            | PK      | Batch run id |
| agentId       | FK → agents | Console Pilot agent |
| startedAt     | datetime | When batch started |
| finishedAt    | datetime? | When batch finished (all rows attempted) |
| status        | text    | running \| completed \| failed \| cancelled |
| totalRows     | int     | Number of input rows |
| processedCount| int     | Rows processed so far |
| inputSummary  | text?   | e.g. filename, row count |
| createdBy     | text?   | dashboard_run_now \| popup_run_now \| scheduled |

**batch_run_rows**

| Column       | Type    | Description |
|--------------|---------|-------------|
| id           | PK      | |
| batchRunId   | FK → batch_runs | |
| rowIndex     | int     | 0-based index in input |
| url          | text    | Value of Filtered links for this row |
| status       | text    | success \| no_data \| script_error \| timeout \| navigation_interrupted \| runtime_interrupted \| invalid_input \| skipped |
| message      | text?   | Human-readable reason |
| startedAt    | datetime? | |
| finishedAt   | datetime? | |
| durationMs   | int?    | |
| outputPath   | text?   | If extension saved a file for this row |
| resultData   | text?   | JSON of script result `data` (optional) |
| rawRowJson   | text?   | Optional copy of full row for batch log (or reconstruct from url + metadata) |

Indexes: `batchRunId`, `(batchRunId, rowIndex)`.

---

## 5. Batch log schema (CSV)

Generated by the extension (and optionally by backend for export). Saved under:

`Downloads/{agent_name}_Reviews_{dd_mm_yyyy}/batch_log_{agent_name}_{dd_mm_yyyy}.csv`

Columns (example):

- **row_index**
- **Filtered links** (URL)
- **status** (success | no_data | script_error | timeout | navigation_interrupted | runtime_interrupted | invalid_input | skipped)
- **message**
- **started_at** (ISO or formatted)
- **finished_at**
- **duration_ms**
- **output_file** (if any)
- Plus any optional metadata columns from the input (name, region, SKU, etc.) when available.

One CSV row per input row; order same as input. If a row fails, still append a row to the log and continue.

---

## 6. Injected script result contract

Console Pilot scripts run in the page context and must return a **structured result** (no free-form console dump as the primary outcome).

**Required shape (in page context):**

```js
// Script sets `result` (or returns it) with this shape:
result = {
  status: "success" | "no_data" | "error",   // required
  message: "human readable message",          // required
  data: { ... }                              // optional, extracted data
};
```

**Extension-level status mapping:**

| Script / event              | Extension status              |
|----------------------------|------------------------------|
| result.status === "success" | success                       |
| result.status === "no_data" | no_data                       |
| result.status === "error"   | script_error (use result.message) |
| Script throws               | script_error                  |
| Script timeout              | timeout                       |
| Tab navigates/reloads before completion | navigation_interrupted |
| Extension/runtime disconnects | runtime_interrupted        |
| Invalid or missing Filtered links | invalid_input            |
| Skipped (e.g. duplicate URL) | skipped                     |

The extension injects the current row (e.g. `window.__CONSOLE_PILOT_ROW__ = row`) so the script can read `row["Filtered links"]` and other columns. The script must set `result` (or return it) in the agreed shape; the extension reads it and maps to the status set above.

---

## 7. API changes (summary)

- **GET/POST/PUT /api/scripts**: Already category-aware; allow `category: 'console_pilot'`. For POST/PUT with `console_pilot`, validate inputMode in `['saved_input','ask_when_triggered']` and validate input file has “Filtered links” when uploading input.
- **New: POST /api/batch-runs** (start batch)  
  - Body/multipart: agentId, optional file (for ask_when_triggered).  
  - Backend: load agent (must be console_pilot), resolve input (saved or from file), validate “Filtered links”, create batch_runs + batch_run_rows (or store rows in a JSON column on batch_runs).  
  - Response: `{ batchRunId, agent: { id, name, code, executionMode, minDelayMs, maxDelayMs }, rows: [ { rowIndex, Filtered links, ... } ] }`.
- **New: POST /api/batch-runs/:id/rows/:rowIndex/result**  
  - Body: `{ status, message?, durationMs?, outputPath?, resultData? }`.  
  - Backend: update batch_run_rows and batch_runs.processedCount; if processedCount === totalRows, set batch_runs.finishedAt and status completed/failed.
- **New: GET /api/batch-runs/:id**  
  - For progress: return batch run + row summaries (rowIndex, status, message, durationMs) so dashboard/popup can show “row X of Y” and status counts.

---

## 8. Extension flow (Console Pilot)

1. **Popup**: User selects “Console Pilot” view; sees only Console Pilot agents. Optional “Show all Console Pilot” (same pattern as Page Agents). “Run” opens file picker if agent is ask_when_triggered.
2. **Start batch**: Popup (or dashboard) calls POST /api/batch-runs with agentId + optional file. Backend returns batchRunId + agent config + rows.
3. **Execution mode**:
   - **Active tab**: Use current tab; navigate to first row’s Filtered links and start.
   - **Open URL from CSV and Start**: Open new tab with first row’s Filtered links, then start.
4. **Loop**: For each row (in order):
   - Navigate to row["Filtered links"] (same tab).
   - Wait for load (timeout → row status timeout).
   - Set `window.__CONSOLE_PILOT_ROW__ = row`; inject script; read `result`; map to status; clear row.
   - POST row result to backend.
   - Update local progress (“Row X of Y”, status counts).
   - Random delay (minDelayMs–maxDelayMs).
5. **Completion**: When all rows done, build batch log CSV and download to `{agent_name}_Reviews_{dd_mm_yyyy}/batch_log_{agent_name}_{dd_mm_yyyy}.csv`.
6. **Errors**: On row failure, log and continue; on navigation_interrupted or runtime_interrupted, mark row and continue if possible.

---

## 9. Implementation plan (phases)

### Phase A – Backend: schema and API (no UI yet)

- Add `minDelayMs`, `maxDelayMs` to agents (migration).
- Add `batch_runs` and `batch_run_rows` tables.
- Input validation: “Filtered links” required for console_pilot input (upload and at batch start).
- POST /api/batch-runs (create run, validate input, return batchRunId + agent + rows).
- POST /api/batch-runs/:id/rows/:rowIndex/result (record row result, update progress).
- GET /api/batch-runs/:id (batch run + row status list).
- Keep existing categories and APIs unchanged.

### Phase B – Dashboard: Console Pilot category and form

- Add `console_pilot` to category type and sidebar (“Console Pilot”).
- Routes: /console-pilot-agents, /console-pilot-agents/new, /console-pilot-agents/:id.
- Agent form for Console Pilot:
  - Name, description.
  - Execution mode: Active Tab | Open URL from CSV and Start.
  - URL pattern (optional for filtering in popup).
  - Run mode: Manual | Scheduled.
  - Code: paste or upload.
  - Input mode: **With Input** | **Ask for Input When Triggered** only (no “Without Input”).
  - Random delay: Min (ms), Max (ms).
- Validate: Console Pilot input file must have “Filtered links”; show error on upload if missing.
- “Run now” for Console Pilot: call POST /api/batch-runs (with optional file for ask_when_triggered); then either redirect to a “batch progress” view or show “Batch started” and link to Execution/Batch history.

### Phase C – Extension: Console Pilot popup and batch driver

- Popup: Add “Console Pilot” view (tabs or toggle with Page Agents). List only Console Pilot agents; optional “Show all Console Pilot”.
- Trigger: “Run” with optional file (ask_when_triggered). Call POST /api/batch-runs, get batchRunId + rows.
- Batch driver in background (or offscreen): For each row, navigate → inject → get result → POST row result → delay → next. Implement status mapping (success, no_data, script_error, timeout, navigation_interrupted, runtime_interrupted).
- Progress: Show “Row X of Y”, current URL, and optionally status counts (in popup or a small progress panel).
- Batch log: Build CSV and download via chrome.downloads to `{agent_name}_Reviews_{dd_mm_yyyy}/batch_log_...`.
- Permissions: Ensure host_permissions for backend; optional “downloads” for saving batch log.

### Phase D – Dashboard: batch history and progress (optional for V1)

- List batch runs (e.g. under Execution History or “Batch runs”).
- GET /api/batch-runs?agentId=&limit= to list; GET /api/batch-runs/:id for detail.
- Show progress (processedCount/totalRows, status counts) and link to batch run rows.

---

## 10. Design notes and simplifications for V1

- **Single extension**: One Scrapy Buddy extension with two popup “modes”: Page Agents and Console Pilot. No mixing of Request/Automation in the extension.
- **Filtered links**: Single required column; no Amazon or site-specific URL logic in extension or backend.
- **Defer**: Pause/resume, retries, screenshots, live streaming progress, advanced download renaming by row “name” column. V1: focus on row-driven batch, validation, structured status, random delay, and batch logging.
- **Downloads**: V1 = create folder and batch log CSV via chrome.downloads; per-row file saves can be added later (script could set result.data.downloadUrl or result.data.outputFileName and extension could try to save; if complex, defer).

This document is the single source of truth for Console Pilot V1; implementation will follow Phases A → B → C → D with existing categories left working.
