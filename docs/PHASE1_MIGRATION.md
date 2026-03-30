# Phase 1 Backend – Migration and Compatibility

## What changed

- **agents table** replaces **scripts**. All existing script rows are migrated into agents with `category = 'page'`.
- **execution_logs** still uses **scriptId** (references `agents.id`). New columns: **agentCategory**, **runtime**, **inputSummary**.
- **API paths** are unchanged: `/api/scripts`, `/api/executions` so the extension and current dashboard keep working.
- **File storage**: `backend/uploads/code/` and `backend/uploads/input/` for uploaded code and input files.

## Migration (if database already exists)

1. **Backup** (optional): copy `backend/data/scrapy_buddy.db` and, if present, `backend/data/scrapy_buddy.db-wal` / `-shm`.
2. **Start the backend** once. On first run, `initDb()` will:
   - Create the **agents** table if it does not exist.
   - If **scripts** exists and **agents** is empty: copy all rows from `scripts` into `agents` with `category = 'page'`, `codeSourceType = 'inline'`, `inputMode = 'without_input'`, then **drop** the `scripts` table.
   - Add any missing columns to **execution_logs** (executionSource, executionMode, targetTabId, agentCategory, runtime, inputSummary).
   - Create **uploads/code** and **uploads/input** under `backend/uploads/`.
3. No manual SQL or extra migration scripts are required.

## How existing Page Agent execution still works

- **Extension** still calls:
  - `GET /api/scripts` → now backed by `agents`; response shape is unchanged (id, name, description, code, urlPatterns, executionMode, runAt, scheduleCron, enabled, etc.). **code** is resolved from inline or from the uploaded file.
  - `POST /api/executions` with `scriptId` → backend loads the **agent** by id, checks `category === 'page'`, resolves **code** (inline or from file), creates an execution with **agentCategory = 'page'**, **runtime = 'extension'**. Extension behavior is unchanged.
  - `GET /api/executions/pending` → joins **agents** (not scripts), returns the same payload (executionId, scriptId, scriptName, code, executionMode, targetUrl, …). **code** is resolved via `resolveAgentCode(agent)`.
- **Scheduler** only runs agents with `category = 'page'` and `runAt = 'scheduled'`; it inserts into **execution_logs** with **agentCategory** and **runtime** set.
- **Dashboard** can keep calling the same endpoints; no front-end or extension change is required for Phase 1.

## New backend capabilities (Phase 1)

- **Categories**: agents can be `page` | `request` | `automation`. Only **page** is executed by the extension; request/automation runtimes are not implemented yet.
- **Code from file**: `codeSourceType = 'uploaded_file'` and `uploadedCodeStoredPath`; code is read from disk when needed. Upload via `POST /api/scripts/:id/code-file`, clear via `DELETE /api/scripts/:id/code-file`.
- **Input files**: `inputMode` (without_input | saved_input | ask_when_triggered), **savedInputFileName** / **savedInputStoredPath** / **savedInputMimeType**. Upload via `POST /api/scripts/:id/input-file` (CSV/Excel only), clear via `DELETE /api/scripts/:id/input-file`. Parsing is in **inputParser** (CSV/Excel); not yet passed into execution (Phase 2).
- **Execution logs** store **agentCategory** and **runtime** for clarity in history.

## Files changed (Phase 1)

| File | Change |
|------|--------|
| `backend/package.json` | Added: csv-parse, multer, xlsx, @types/multer. |
| `backend/src/db.ts` | agents table, migration scripts→agents, execution_logs new columns, uploads dirs. |
| `backend/src/types.ts` | Agent, AgentCategory, CodeSourceType, InputMode, ParsedInput; ExecutionLog extended. |
| `backend/src/uploads.ts` | **New.** Paths, sanitize, readCodeFile, deleteStoredFile, resolveAgentCode. |
| `backend/src/inputParser.ts` | **New.** parseCsv, parseExcel, parseInputFile, isAllowedInputExt. |
| `backend/src/routes/scripts.ts` | Uses agents; toScriptResponse (resolved code); POST/PUT new fields; POST/DELETE code-file and input-file. |
| `backend/src/routes/executions.ts` | Uses agents, resolveAgentCode; sets agentCategory, runtime; GET pending/list/detail join agents. |
| `backend/src/scheduler.ts` | Uses agents, filters category='page'. |
| `backend/src/types/express-multer.d.ts` | **New.** Express.Request.file for multer. |
| `.gitignore` | backend/uploads/ |

Extension and dashboard were not modified.
