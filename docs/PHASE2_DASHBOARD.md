# Phase 2 – Dashboard / UI Refactor

## Summary

- **Sidebar** with Page Agents, Request Agents, Automation Agents, Execution History.
- **List pages** per category; **shared Create/Edit form** that adapts by category.
- **Run Now** only for Page Agents (extension flow unchanged).
- **Execution history** shows category, runtime, status, target URL, timestamps.
- No extension or backend API changes; uses existing `/api/scripts` and `/api/executions`.

## Files changed

| File | Change |
|------|--------|
| `dashboard/src/api.ts` | Agent type (category, codeSourceType, inputMode, file names); createAgent, updateAgent, deleteAgent; uploadCodeFile, deleteCodeFile, uploadInputFile, deleteInputFile; runAgentNow, getAgents, getAgent. |
| `dashboard/src/index.css` | Professional theme (CSS variables, sidebar/main colors, buttons, badges, inputs). |
| `dashboard/src/components/Layout.tsx` | **New.** Sidebar nav + Outlet for main content. |
| `dashboard/src/pages/AgentList.tsx` | **New.** Reusable list per category; Run Now only when category is page; Edit/Delete. |
| `dashboard/src/pages/AgentForm.tsx` | **New.** Shared form: name, description, runAt, scheduleCron, enabled, code source (inline/upload), code textarea or file, input mode, saved input file (CSV/Excel); Page-only: executionMode, urlPatterns. |
| `dashboard/src/pages/ExecutionHistory.tsx` | Category and runtime badges; professional cards; formatCategory, formatRuntime. |
| `dashboard/src/App.tsx` | Layout wrapper; routes for page-agents, request-agents, automation-agents (list, new, :id), executions; legacy redirects /script/*, /history. |
| `dashboard/src/pages/ScriptList.tsx` | **Removed.** Replaced by AgentList. |
| `dashboard/src/pages/ScriptEdit.tsx` | **Removed.** Replaced by AgentForm. |

## Route structure

| Route | Screen |
|-------|--------|
| `/` | Redirect to `/page-agents` |
| `/page-agents` | Page Agents list |
| `/page-agents/new` | Create Page Agent |
| `/page-agents/:id` | Edit Page Agent |
| `/request-agents` | Request Agents list |
| `/request-agents/new` | Create Request Agent |
| `/request-agents/:id` | Edit Request Agent |
| `/automation-agents` | Automation Agents list |
| `/automation-agents/new` | Create Automation Agent |
| `/automation-agents/:id` | Edit Automation Agent |
| `/executions` | Execution History |
| `/script/new`, `/script/:id` | Redirect to `/page-agents/new`, `/page-agents/:id` |
| `/history` | Redirect to `/executions` |

## Component structure

- **Layout**: Sidebar (nav links) + main content `<Outlet />`.
- **AgentList**: Used for all three category list routes; derives category from pathname; fetches all agents, filters by category; Run Now only for page.
- **AgentForm**: Used for all create/edit routes; derives category from pathname; shared fields + Page-only executionMode/urlPatterns; file upload for code and input (saved_input).
- **ExecutionHistory**: List + detail with category, runtime, status, URL, timestamps.

## Run / test (dashboard only)

1. Start backend: `cd backend && npm run build && npm start` (or use root `.\start.ps1`).
2. Start dashboard: `cd dashboard && npm run dev`.
3. Open http://localhost:3000.
4. **Sidebar**: Click Page Agents, Request Agents, Automation Agents, Execution History.
5. **Page Agents**: Create Agent, fill name/code (and optionally execution mode, URL patterns, run at, input mode). Save. Run Now (only for Page Agents) — extension should pick up as before.
6. **Request / Automation**: Create Agent; no execution mode or URL patterns; Run Now is hidden (no runtime yet).
7. **Execution History**: Confirm category and runtime appear; select a run to see details.
8. **Legacy**: Visit /history or /script/1 — should redirect to /executions and /page-agents/1.
