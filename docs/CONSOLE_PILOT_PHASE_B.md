# Console Pilot Phase B: Dashboard/UI Support

Phase B adds dashboard and UI support for the Console Pilot category only. No extension or backend execution changes.

## Summary

- **Console Pilot** appears as the 4th category in the sidebar.
- Routes: `/console-pilot`, `/console-pilot/new`, `/console-pilot/:id`.
- List and create/edit forms reuse `AgentList` and `AgentForm` with category-specific behavior for `console_pilot`.
- **Run Now** for Console Pilot calls `POST /api/batch-runs` (saved input) or multipart with file (ask when triggered); success shows “Batch created” and row count.

## Files Changed

| File | Change |
|------|--------|
| `dashboard/src/api.ts` | Added `console_pilot` to `AgentCategory`; `ExecutionMode` includes `open_url_from_csv_and_start`; `Agent` has `minDelayMs`/`maxDelayMs`; `StartBatchRunResponse` type; `startBatchRun(agentId, file?)`; `uploadInputFile` parses JSON error body for clear backend messages. |
| `dashboard/src/components/Layout.tsx` | Added nav item “Console Pilot” → `/console-pilot`. |
| `dashboard/src/App.tsx` | Added routes: `console-pilot`, `console-pilot/new`, `console-pilot/:id`. |
| `dashboard/src/pages/AgentList.tsx` | `categoryFromPath` and `CATEGORY_LABELS` for `console_pilot`; Run Now for Console Pilot (saved_input → `startBatchRun(id)`; ask_when_triggered → file picker then `startBatchRun(id, file)`); hidden file input and `handleConsolePilotFileSelected`; list shows execution mode for console_pilot. |
| `dashboard/src/pages/AgentForm.tsx` | `console-pilot` in path → category; Console Pilot form: Execution Mode (active_tab, open_url_from_csv_and_start), URL patterns, Input mode only “With input” / “Ask when triggered”, hint for “Filtered links” column; Min/Max delay (ms) with validation; inline error for input upload (e.g. missing Filtered links); submit payload includes `minDelayMs`/`maxDelayMs` and never `without_input` for console_pilot; delay validation blocks submit. |

## Route Updates

- **Sidebar:** Page Agents, Request Agents, Automation Agents, **Console Pilot**, Execution History.
- **Console Pilot routes:**  
  - `GET /console-pilot` → AgentList (category = console_pilot).  
  - `GET /console-pilot/new` → AgentForm (create).  
  - `GET /console-pilot/:id` → AgentForm (edit).

## Component / Form Behavior

- **AgentList:** Filters agents by `category === 'console_pilot'` when path starts with `/console-pilot`. Run Now:
  - **saved_input:** `startBatchRun(agent.id)` → “Batch created. N row(s) ready. Use the extension to run the batch.”
  - **ask_when_triggered:** Opens file picker (CSV/XLSX/XLS); on select, `startBatchRun(agent.id, file)` → same success message. Backend errors (e.g. missing “Filtered links”) are shown via `alert`.
- **AgentForm (Console Pilot only):**
  - **Execution mode:** Active tab | Open URL from CSV and start.
  - **URL pattern:** Same JSON array as Page agents.
  - **Input mode:** Only “With input (saved file)” and “Ask for input when triggered”; no “Without input”. Hint: input file must contain “Filtered links” column.
  - **Min delay (ms) / Max delay (ms):** Optional numbers; validated: min ≥ 0, max ≥ min; invalid delays disable Save and show error.
  - **Input file upload:** Backend validation errors (e.g. missing “Filtered links”) are parsed from JSON and shown inline under the input file section.
  - Submit sends `minDelayMs`/`maxDelayMs` (or null) and never `without_input` for console_pilot.

## API Calls (Dashboard)

- **Existing:** `getAgents`, `getAgent`, `createAgent`, `updateAgent`, `uploadInputFile`, `deleteInputFile`, etc.
- **New:** `startBatchRun(agentId: number, file?: File)` → `POST /api/batch-runs` (FormData: `agentId`, optional `file`) → returns `{ batchRunId, agent, rows }`. Errors (e.g. 400 Filtered links) are thrown as `Error` with backend message.
- **uploadInputFile:** On non-OK response, response body is parsed as JSON; if `error` is present, that message is thrown so the form can show it inline.

## Run / Test Instructions

1. **Start backend and dashboard** (from repo root):
   ```bash
   npm run start
   ```
   Or use `start.ps1` on Windows if you use the project Node path.

2. **Backend** must be running (e.g. port 4000) and **Phase A** (batch_runs API, Console Pilot agent validation) must be in place.

3. **Dashboard:**
   - Open the app (e.g. Vite default http://localhost:5173).
   - Sidebar should show **Console Pilot** as the 4th item.

4. **Console Pilot list:**
   - Go to **Console Pilot**. You should see the list of Console Pilot agents (initially empty).
   - Click **Create Agent** → form should be “New Console Pilot Agent”.

5. **Create Console Pilot agent:**
   - Name, description.
   - Execution mode: Active tab or Open URL from CSV and start.
   - URL patterns (e.g. `["https://example.com/*"]`).
   - Run at: Manual or Scheduled.
   - Code source: paste or upload.
   - Input mode: only “With input” or “Ask when triggered”.
   - Min/Max delay (ms): leave empty or set e.g. 1000 / 3000; try invalid (e.g. max < min) → Save disabled and error shown.
   - Save. For “With input”, upload a CSV with a “Filtered links” column; if you upload one without it, you should see the backend error inline after Save.

6. **Run Now:**
   - From Console Pilot list, **Run now** on an agent with saved input → “Batch created. N row(s) ready…”
   - For “Ask when triggered”, **Run now** → file picker → choose CSV with “Filtered links” → same message. Choose a file without “Filtered links” → error alert with backend message.

7. **Other categories:** Page, Request, and Automation agents and their Run Now flows should behave as before.

## Limitations / Next Steps

- No batch progress UI yet (e.g. “running row x of y”); Phase B is “Batch created” only.
- Extension batch execution and live progress are planned for a later phase.
