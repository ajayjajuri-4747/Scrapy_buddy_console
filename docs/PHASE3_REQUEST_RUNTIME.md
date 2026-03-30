# Phase 3 – Request Agent Runtime Design

## 1. Runtime design

- **Primary runtime:** Python 3. Backend spawns `python3` (fallback `python`) with a temporary script file and optional input JSON path.
- **Script shape:** Generated file = preamble + user code + footer.
  - **Preamble:** Reads input JSON from `sys.argv[1]` (if present), sets `rows` (list of dicts) and `input_file_name` (string). If no input, `rows = []`, `input_file_name = ""`.
  - **User code:** Agent’s inline code or contents of uploaded script file.
  - **Footer:** If the script defines `result`, write it to the path in env `RESULT_FILE` as JSON (for execution result).
- **Execution:** Run `python3 <script_path> [input_json_path]` with `RESULT_FILE=<temp_result_path>`. Timeout 120s. Capture stdout (→ logs, line‑split), stderr (→ errorMessage on non‑zero exit), exit code. Read result file for `resultJson`.
- **No curl/bash in MVP:** Python only. Curl/bash can be added later (e.g. scriptLanguage + separate runner).

## 2. Input contract (CSV/Excel)

- Backend passes input as a JSON file path (`sys.argv[1]`). JSON shape:
  ```json
  { "rows": [ {"col1": "a", "col2": 1}, ... ], "fileName": "data.csv" }
  ```
- `rows`: array of objects (keys = column headers from CSV/Excel).
- `fileName`: original file name.
- In the Python script, preamble injects `rows` and `input_file_name` so the user script can use them directly.

## 3. Execution flow (dashboard → backend)

1. User clicks **Run now** on a Request Agent.
2. If agent `inputMode === 'ask_when_triggered'`, dashboard shows a file picker (CSV/XLSX/XLS). User selects file (or cancels).
3. Dashboard calls `runRequestAgentNow(agentId, file?)`:
   - **Without file:** `POST /api/executions/run-request` with `agentId` (JSON or form).
   - **With file:** `POST /api/executions/run-request` multipart: `agentId`, `file`.
4. Backend:
   - Load agent; require `category === 'request'`.
   - Create `execution_log`: status=`running`, agentCategory=`request`, runtime=`backend_request`, inputSummary (e.g. `saved_input (x.csv)` or `ask_when_triggered (y.xlsx)`).
   - Resolve input: without_input → no input; saved_input → parse from agent’s saved input file; ask_when_triggered → parse uploaded file (temp path).
   - Resolve code (inline or from uploaded code file).
   - Call `runRequestAgent(agentId, executionId, inputRows?, inputFileName?)`: write temp script + input JSON, spawn Python, capture output, read result file.
   - Update execution_log: status=`success`|`error`, logs, resultJson, errorMessage, finishedAt.
   - Return execution log to client.
5. Dashboard shows success/error (e.g. alert or inline status); Execution History lists the run with category=Request, runtime=Backend (Request).

## 4. Files to change

| Area | File | Change |
|------|------|--------|
| Backend | `src/requestRunner.ts` | **New.** runRequestAgent(): build script (preamble+code+footer), write temp files, spawn Python, capture stdout/stderr/result, cleanup. |
| Backend | `src/routes/executions.ts` | **New** route `POST /api/executions/run-request` (before `/:id/result`): multipart (agentId, optional file). Create execution, resolve input, call requestRunner, update execution. |
| Backend | `src/scheduler.ts` | For agents with category=request and runAt=scheduled, create execution (running) and call requestRunner (same input contract; saved_input or without_input). |
| Backend | `src/index.ts` | Ensure multer/form available for run-request if needed (multer used in executions for run-request). |
| Dashboard | `src/api.ts` | `runRequestAgentNow(agentId, file?: File)`: multipart POST to run-request. |
| Dashboard | `src/pages/AgentList.tsx` | For category=request: show Run Now; if inputMode=ask_when_triggered, file picker then runRequestAgentNow(id, file); else runRequestAgentNow(id). |
| Docs | `docs/PHASE3_REQUEST_RUNTIME.md` | This file; add run/test and limitations. |

## 5. Limitations and next steps

- **Python only:** curl/bash not implemented; add later via scriptLanguage + separate runner if needed.
- **Sync run:** Run-request waits for the script to finish; long runs block the HTTP request. Later: optional async (return 202, run in background, poll or webhook).
- **Python path:** Uses `python` on Windows, `python3` elsewhere; no venv. For production, consider a configurable Python path or venv.
- **Security:** Scripts run with the same privileges as the backend; no sandbox. Restrict who can create Request Agents in production.
- **Next:** Automation Agent runtime (e.g. Playwright) in a later phase.

---

## 6. Run / test instructions

### Prerequisites

- **Python 3** installed and on PATH (backend spawns `python` / `python3` to run Request Agent scripts).
- Backend and dashboard running (e.g. from repo root: `.\start.ps1` or `npm run start`).

### Test Request Agent (Run Now)

1. Open dashboard → **Request Agents** → **Create Agent**.
2. Set **Name** (e.g. "Echo rows"), **Code source** = inline, **Input mode** = without_input (or saved_input / ask_when_triggered).
3. In **Code**, paste a Python script that uses `rows` and optionally sets `result`:
   ```python
   # without input
   result = {"message": "hello", "rows_count": len(rows)}
   print("Done")
   ```
   Or with input (saved_input or ask_when_triggered):
   ```python
   result = {"rows": len(rows), "first": rows[0] if rows else None, "file": input_file_name}
   print("Processed", len(rows), "rows")
   ```
4. Save. On the Request Agents list, click **Run now**.
   - If **ask_when_triggered**: a file picker opens; choose a `.csv` or `.xlsx` file, then the run starts.
5. When the run finishes, open **Execution History**. The new run should show **Category: Request**, **Runtime: Backend (Request)**, **Input:** (if any), and logs/result.

### Test input modes

- **without_input:** Run now with no file; script sees `rows = []`, `input_file_name = ""`.
- **saved_input:** Upload a CSV/Excel in the agent form, save. Run now (no picker); script receives that file’s parsed rows.
- **ask_when_triggered:** Run now → file picker → select CSV/XLSX/XLS; script receives that file’s parsed rows.

### Test scheduled Request Agent

1. Create a Request Agent with **Run at** = scheduled, **Schedule (cron)** e.g. `* * * * *` (every minute), **Input mode** = without_input or saved_input (scheduled runs do not support ask_when_triggered).
2. Wait for the next cron tick; check **Execution History** for a new run with **Runtime: Backend (Request)** and **Source: scheduled**.

### Python input contract (for script authors)

- Preamble injects: `rows` (list of dicts, keys = column headers), `input_file_name` (string).
- To return a result: set `result = <dict or list>` in the script; the runner writes it to `RESULT_FILE` and it is stored as `resultJson` in the execution log.
- stdout → execution logs (line-split); stderr / non-zero exit → errorMessage.
