# Console Pilot Phase A – Backend Only

## Files changed

| File | Change |
|------|--------|
| **backend/src/types.ts** | Added `'console_pilot'` to `AgentCategory`; `minDelayMs`, `maxDelayMs` on `Agent`; `CONSOLE_PILOT_FILTERED_LINKS_COLUMN`, `BatchRunStatus`, `BatchRunRowStatus`, `BatchRun`, `BatchRunRow`. |
| **backend/src/inputParser.ts** | `validateFilteredLinks(rows)` → `{ valid, columnKey? }`; `BATCH_ROW_STATUSES` for row result validation. |
| **backend/src/db.ts** | ALTER agents: `minDelayMs`, `maxDelayMs`; create `batch_runs` and `batch_run_rows` tables and indexes. |
| **backend/src/routes/scripts.ts** | Accept `category: 'console_pilot'`; for console_pilot reject `without_input`, require `saved_input` or `ask_when_triggered`; validate `minDelayMs`/`maxDelayMs`; include delays in POST/PUT and `toScriptResponse`; on input-file upload for console_pilot validate "Filtered links" column; on input-file delete for console_pilot set `inputMode` to `ask_when_triggered`. |
| **backend/src/routes/batchRuns.ts** | **New.** POST /, GET /, GET /:id, POST /:id/rows/:rowIndex/result. |
| **backend/src/index.ts** | Mount `batchRunsRouter` at `/api/batch-runs`. |

---

## Schema updates

### agents (existing table)

- **minDelayMs** (INTEGER, nullable) – Console Pilot: min delay between rows (ms).
- **maxDelayMs** (INTEGER, nullable) – Console Pilot: max delay between rows (ms).

### batch_runs (new)

| Column | Type | Description |
|--------|------|-------------|
| id | INTEGER PK | |
| agentId | INTEGER FK → agents | |
| startedAt | TEXT | datetime('now') |
| finishedAt | TEXT | Set when all rows processed |
| status | TEXT | running \| completed \| failed \| cancelled |
| totalRows | INTEGER | |
| processedCount | INTEGER | Rows with result posted |
| inputSummary | TEXT | e.g. "saved_input (file.csv, 10 rows)" |
| createdBy | TEXT | dashboard_run_now \| popup_run_now \| scheduled |

### batch_run_rows (new)

| Column | Type | Description |
|--------|------|-------------|
| id | INTEGER PK | |
| batchRunId | INTEGER FK | |
| rowIndex | INTEGER | 0-based |
| url | TEXT | Value from "Filtered links" |
| status | TEXT | pending \| success \| no_data \| script_error \| … |
| message | TEXT | |
| startedAt | TEXT | |
| finishedAt | TEXT | |
| durationMs | INTEGER | |
| outputPath | TEXT | |
| resultData | TEXT | JSON |
| rawRowJson | TEXT | Full row JSON |

---

## Migration behavior for existing DB

- **agents**: `PRAGMA table_info(agents)` is used; if `minDelayMs` / `maxDelayMs` are missing, `ALTER TABLE agents ADD COLUMN minDelayMs INTEGER` and `ADD COLUMN maxDelayMs INTEGER` are run. No data loss; existing rows get NULL for the new columns.
- **batch_runs / batch_run_rows**: Created with `CREATE TABLE IF NOT EXISTS`. No migration of existing data.

---

## Backend API contract

### POST /api/batch-runs

- **Content-type**: multipart/form-data (or application/x-www-form-urlencoded with agentId).
- **Body**: `agentId` (required), `file` (optional; for ask_when_triggered), `createdBy` (optional).
- **Response 201**: `{ batchRunId, agent: { id, name, code, executionMode, minDelayMs, maxDelayMs }, rows: [ { rowIndex, url, "Filtered links", ...row } ] }`.
- **Errors**: 400 if not console_pilot, missing input, or input missing "Filtered links" column; 404 if agent not found.

### GET /api/batch-runs

- **Query**: `agentId` (optional), `limit` (optional, default 50, max 200).
- **Response 200**: Array of batch run objects.

### GET /api/batch-runs/:id

- **Response 200**: Single batch run object with `rows` array (all batch_run_rows for that run).
- **Errors**: 404 if not found.

### POST /api/batch-runs/:id/rows/:rowIndex/result

- **Body**: `{ status, message?, durationMs?, outputPath?, resultData? }`.
- **status**: One of success, no_data, script_error, timeout, navigation_interrupted, runtime_interrupted, invalid_input, skipped.
- **Response 200**: Updated batch_run_row object.
- **Side effect**: Increments batch run’s processedCount; when processedCount === totalRows, sets finishedAt and status = 'completed'.
- **Errors**: 400 if status invalid or run not running or rowIndex out of range; 404 if run or row not found.

---

## Test instructions (Phase A)

1. **Start backend**  
   From repo root: `.\start.ps1` or `cd backend && npm run dev`.

2. **Create a Console Pilot agent (API only)**  
   ```http
   POST /api/scripts
   Content-Type: application/json
   {
     "name": "CP Test",
     "category": "console_pilot",
     "inputMode": "saved_input",
     "minDelayMs": 1000,
     "maxDelayMs": 3000
   }
   ```
   - Expect 201 and body with `category: "console_pilot"`, `inputMode: "saved_input"`, `minDelayMs`, `maxDelayMs`.
   - Try `"inputMode": "without_input"` → 400 with message about Console Pilot requiring saved_input or ask_when_triggered.

3. **Validate delays**  
   - POST with `minDelayMs: -1` or `maxDelayMs: 500` and `minDelayMs: 1000` → 400.

4. **Upload input with "Filtered links"**  
   - Create a CSV with headers: `Filtered links,Name` and one row: `https://example.com,Test`.
   - `POST /api/scripts/:id/input-file` with that file (replace :id with agent id).  
   - Expect 200.  
   - Upload a CSV without a "Filtered links" column → 400.

5. **Start a batch run**  
   - `POST /api/batch-runs` with form `agentId=<id>` (saved_input agent).  
   - Expect 201 with `batchRunId`, `agent`, and `rows` array; each row has `rowIndex`, `url`, and "Filtered links".

6. **List and get batch run**  
   - `GET /api/batch-runs` → list including the run.  
   - `GET /api/batch-runs/:id` → single run with `rows` (status pending).

7. **Post row result**  
   - `POST /api/batch-runs/:id/rows/0/result` with body `{ "status": "success", "message": "ok", "durationMs": 100 }`.  
   - Expect 200 and updated row.  
   - `GET /api/batch-runs/:id` → processedCount 1; if totalRows was 1, status completed and finishedAt set.

8. **Existing categories unchanged**  
   - Create/run page, request, automation agents as before; execution and execution_logs unchanged.
