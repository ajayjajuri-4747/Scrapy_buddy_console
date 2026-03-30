# Phase 4 – Automation Agent Runtime Design

## 1. Runtime design

- **Primary runtime:** Playwright (Chromium). Backend runs user JavaScript in-process with Playwright’s `page` and `context` (BrowserContext) plus `rows` and `input_file_name`.
- **Script contract:** User code runs in an async function with parameters `(page, context, rows, input_file_name, console)`. It can use `await page.goto()`, `page.click()`, etc. Set `result = { ... }` to return data; that is stored as `resultJson`. Use `console.log` / `console.error` for logs (captured).
- **Execution:** Launch headless Chromium, create context and page, run user function with timeout (120s), capture logs and result, close browser. Logs = array of strings from custom console; result = JSON.stringify(result).
- **No Selenium this phase:** Playwright only. Selenium can be added later via scriptLanguage or a separate runner.

## 2. Input contract (CSV/Excel)

- Same as Request Agents: `rows` = array of objects (column headers as keys), `input_file_name` = original file name string.
- Without input: `rows = []`, `input_file_name = ""`.
- Resolved from: saved_input (agent’s saved file), or ask_when_triggered (uploaded file in run-request), or without_input.

## 3. Execution flow (dashboard → backend)

1. User clicks **Run now** on an Automation Agent.
2. If **ask_when_triggered:** dashboard opens file picker (CSV/XLSX/XLS); on select, calls `runAutomationAgentNow(agentId, file)`. Otherwise: `runAutomationAgentNow(agentId)`.
3. Dashboard sends `POST /api/executions/run-automation` (multipart: `agentId`, optional `file`).
4. Backend: load agent, require `category === 'automation'`; create execution_log (status=running, agentCategory=automation, runtime=backend_automation, inputSummary); resolve input and code; call `runAutomationAgent(code, inputRows, inputFileName)`; on completion update execution; return log.
5. Execution History shows the run with Category Automation, Runtime Backend (Automation).

## 4. Files to change

| Area | File | Change |
|------|------|--------|
| Backend | `package.json` | Add `playwright` dependency. |
| Backend | `src/automationRunner.ts` | **New.** runAutomationAgent(): launch Playwright, run user JS with (page, context, rows, input_file_name, console), capture logs and result. |
| Backend | `src/routes/executions.ts` | **New** route `POST /api/executions/run-automation` (multipart agentId, optional file). Create execution, resolve input/code, call automationRunner, update execution. |
| Backend | `src/scheduler.ts` | For automation agents (runAt=scheduled, inputMode ≠ ask_when_triggered): create execution, call runAutomationAgent, update on completion. |
| Dashboard | `src/api.ts` | `runAutomationAgentNow(agentId, file?)`. |
| Dashboard | `src/pages/AgentList.tsx` | Run Now for automation; file picker for ask_when_triggered (pendingAutomationAgentId + automationFileInputRef). |
| Dashboard | `src/pages/ExecutionHistory.tsx` | formatRuntime('backend_automation') → "Backend (Automation)". |
| Docs | `docs/PHASE4_AUTOMATION_RUNTIME.md` | This file; run/test and limitations. |

## 5. Limitations and next steps

- **Playwright only:** No Selenium or other runtimes this phase.
- **Sync run:** HTTP request blocks until automation finishes (up to 120s).
- **Security:** Scripts run in the backend process with full Node/Playwright access; no sandbox.
- **Next:** Optional async execution, configurable timeout, or additional automation runtimes.

---

## 6. Run / test instructions

### Prerequisites

- **Playwright browsers:** From the backend folder run `npx playwright install chromium` once (downloads Chromium for headless run).
- Backend and dashboard running (e.g. `.\start.ps1` or `npm run start` from repo root).

### Test Automation Agent (Run Now)

1. Open dashboard → **Automation Agents** → **Create Agent**.
2. Set **Name** (e.g. "Visit example"), **Code source** = inline, **Input mode** = without_input (or saved_input / ask_when_triggered).
3. In **Code**, paste JavaScript that uses `page` and optionally sets `result`:
   ```javascript
   await page.goto('https://example.com');
   const title = await page.title();
   result = { title, url: page.url() };
   console.log('Page title:', title);
   ```
   With input (rows / input_file_name):
   ```javascript
   console.log('Rows count:', rows.length, 'File:', input_file_name);
   if (rows.length > 0) await page.goto(rows[0].url || 'https://example.com');
   else await page.goto('https://example.com');
   result = { visited: rows.length, firstRow: rows[0] };
   ```
4. Save. On the Automation Agents list, click **Run now**.
   - If **ask_when_triggered:** file picker opens; choose a `.csv` or `.xlsx` file, then the run starts.
5. In **Execution History** the run should show **Category: Automation**, **Runtime: Backend (Automation)**, and logs/result.

### Script contract (for authors)

- Parameters: `page` (Playwright Page), `context` (Playwright BrowserContext), `rows` (array of objects), `input_file_name` (string), `console` (use for logging).
- Set `result = { ... }` to return data (stored as resultJson).
- Use `await` for all Playwright calls (e.g. `await page.goto(...)`).
- Timeout: 120s for the whole run; individual operations use the same default.

### Test scheduled Automation Agent

1. Create an Automation Agent with **Run at** = scheduled, **Schedule (cron)** e.g. `* * * * *`, **Input mode** = without_input or saved_input.
2. Wait for the next cron tick; check **Execution History** for a run with **Runtime: Backend (Automation)** and **Source: scheduled**.
