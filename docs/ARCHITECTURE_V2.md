# Scrapy Buddy V2 – Architecture (Automation Studio)

## Product direction

Upgrade from a console-script MVP to a **local automation studio** with three agent categories. The product remains **local-first**; the Chrome extension stays dedicated to **Page Agents only**. Request and Automation agents run entirely in the dashboard/backend.

---

## 1. Agent categories and runtime ownership

| Category | Purpose | Where it runs | Trigger / runner |
|----------|---------|----------------|------------------|
| **Page Agents** | Live-page / console-style scripts (DOM, `document`, current page) | Browser tab via extension injection | Extension popup + dashboard "Run now" → extension polls and injects |
| **Request Agents** | Backend scripts: HTTP requests, curl, API logic, Python-style flows | Backend Node (or future Python) runtime | Dashboard "Run now" / scheduler → backend executes |
| **Automation Agents** | Browser automation / web simulation (Selenium-style) | Backend automation runtime (e.g. Playwright/Puppeteer) | Dashboard "Run now" / scheduler → backend runs headless browser |

**Rule:** The extension is **only** for Page Agents. Request and Automation agents are created and run from the dashboard/backend only. No extension changes for those categories.

---

## 2. How the existing MVP maps into the new model

- Current **Scripts** → become **Page Agents** (category = `page`).
- Existing fields map 1:1: name, description, executionMode, urlPatterns, runAt, code, enabled, createdAt, updatedAt.
- New fields added for all agents: `category`, `codeSourceType`, `inputMode`, saved/uploaded file metadata; for Page only: executionMode, urlPatterns stay.
- **Execution flow** for Page Agents is unchanged: dashboard or popup creates execution → extension polls (or popup sends RUN_ON_TAB) → inject in tab → report result. Execution log already has executionSource, executionMode, targetTabId, targetUrl.
- **Request** and **Automation** executions are new: created and run by backend only, no extension involvement.

---

## 3. Data model (agents)

Single **agents** table (replacing or evolving from **scripts**). One row per agent; category determines which fields are used and which runtimes apply.

### 3.1 Agents table (schema)

| Column | Type | Used by | Notes |
|--------|------|---------|--------|
| `id` | INTEGER PK | all | |
| `category` | TEXT | all | `page` \| `request` \| `automation` |
| `name` | TEXT | all | |
| `description` | TEXT | all | |
| `executionMode` | TEXT | page only | `active_tab` \| `open_url_and_run`; NULL for request/automation |
| `urlPatterns` | TEXT (JSON array) | page only | e.g. `["https://example.com/*"]`; NULL for others |
| `runAt` | TEXT | all | `manual` \| `scheduled` |
| `scheduleCron` | TEXT | all | When runAt = scheduled; optional |
| `codeSourceType` | TEXT | all | `inline` \| `uploaded_file` |
| `code` | TEXT | all | Inline source; or fallback/cache when codeSourceType = uploaded_file |
| `uploadedCodeFileName` | TEXT | all | Original filename when code from file |
| `uploadedCodeStoredPath` | TEXT | all | Relative path in backend storage (e.g. `uploads/code/{id}_{filename}`) |
| `inputMode` | TEXT | all | `without_input` \| `saved_input` \| `ask_when_triggered` |
| `savedInputFileName` | TEXT | all | Original filename when inputMode = saved_input |
| `savedInputStoredPath` | TEXT | all | Relative path in backend (e.g. `uploads/input/{id}_{filename}`) |
| `savedInputMimeType` | TEXT | all | Optional: e.g. text/csv, application/vnd.openxmlformats... |
| `scriptLanguage` / `runtimeType` | TEXT | all | e.g. `javascript` (page), `node` (request), `playwright` (automation); can be single field or split by category |
| `enabled` | INTEGER | all | 1 / 0 |
| `createdAt` | TEXT | all | |
| `updatedAt` | TEXT | all | |

**Design choice:** One table keeps listing/filtering by category simple and allows shared execution history. Category-specific fields are nullable and validated per category.

---

## 4. Execution model

### 4.1 Execution logs (existing table, extended)

Keep **execution_logs** with optional extension for non-page runs:

| Column | Usage |
|--------|--------|
| `id`, `scriptId` → **agentId** | Rename or keep scriptId as FK to agents.id |
| `startedAt`, `finishedAt`, `status`, `targetUrl`, `logs`, `resultJson`, `errorMessage` | As today |
| `executionSource`, `executionMode`, `targetTabId` | Page only (or NULL) |
| **agentCategory** | NEW: `page` \| `request` \| `automation` (denormalized for display) |
| **runtime** | NEW: optional label e.g. `extension` \| `backend_node` \| `backend_playwright` |
| **inputSummary** | NEW: optional e.g. "saved_input (file.csv)" or "ask_when_triggered (uploaded.xlsx)" for auditing |

Page executions continue to be created by dashboard (pending) or popup (RUN_ON_TAB); Request/Automation executions are created only by dashboard or scheduler and run in backend.

### 4.2 Runtime mapping

| Category | Runtime | How execution is created | How it runs |
|----------|---------|---------------------------|-------------|
| Page | Extension (browser tab) | Dashboard POST execution (pending) or popup RUN_ON_TAB | Extension polls or popup; injects script in tab |
| Request | Backend (Node) | Dashboard "Run now" or scheduler | Backend runs script (e.g. Node VM or subprocess); no browser |
| Automation | Backend (e.g. Playwright) | Dashboard "Run now" or scheduler | Backend starts headless browser, runs automation script |

---

## 5. Input handling (CSV / Excel first-class)

### 5.1 Supported input formats (MVP/V2)

- **.csv** – first-class
- **.xlsx** – first-class  
- **.xls** – first-class (if backend can parse; e.g. xlsx library that supports both)

Other file types can be accepted as “opaque” (store and pass path or raw bytes) in a later phase.

### 5.2 Input modes (all categories)

| Mode | Meaning | When file is chosen | Who chooses |
|------|---------|---------------------|-------------|
| `without_input` | No input file | N/A | — |
| `saved_input` | One file stored with agent | At create/edit time | User uploads in dashboard; can replace/delete/re-upload |
| `ask_when_triggered` | File chosen at run time | When user clicks "Run" | Dashboard: file picker before run; Popup (Page): file picker before run if feasible |

### 5.3 Storage

- **Backend** owns all file storage under e.g. `backend/uploads/`:
  - `uploads/code/{agentId}_{sanitizedFilename}` for uploaded code files
  - `uploads/input/{agentId}_{sanitizedFilename}` for saved input files
- DB stores only metadata: original filename, stored path, optional mime type. No BLOB in DB.
- **Replace / delete:** Agent edit API allows clearing or uploading new file; backend deletes or overwrites stored file and updates metadata.

### 5.4 Runtime contract (what the script receives)

Recommendation for MVP/V2:

| Category | Input delivery | Rationale |
|----------|----------------|-----------|
| **Page** | Script receives **parsed input** (e.g. array of rows) via a well-known global or argument so injected code can use it. Extension fetches input from backend (by execution id or agent id + file) or receives it in RUN_ON_TAB payload after dashboard/popup uploads file. | Page scripts run in browser; we can pass a JSON payload (e.g. parsed CSV/Excel rows) when injecting. |
| **Request** | Backend passes **file path** and/or **parsed rows** (e.g. array of objects) to the script context. Prefer parsed rows for CSV/Excel so scripts don’t depend on parsing. | Backend has files on disk; can parse once and expose as `input.rows` or similar. |
| **Automation** | Same as Request: **file path** and/or **parsed rows** into the automation context. | Consistency and ease of use. |

**Best practical MVP:**  
- For **saved_input** and **ask_when_triggered**: backend (or extension for Page, after upload) parses CSV/Excel into a **normalized structure** (e.g. array of objects, keys = first row or column).  
- Scripts receive e.g. `input.rows`, `input.fileName`, optionally `input.rawPath` for advanced use.  
- CSV/Excel parsing in backend (Node): use a single library (e.g. xlsx or csv-parse + xlsx) and expose one API: “parse this file path or buffer → rows”.

### 5.5 File picker behavior

- **Dashboard:** "Run now" for an agent with `ask_when_triggered` opens a file input (accept=".csv,.xlsx,.xls"); on select, file is uploaded to backend (e.g. multipart to `/api/agents/:id/run-with-input` or `/api/executions` with body), then execution is created and started with that file.
- **Extension popup (Page only):** If agent has `ask_when_triggered`, popup shows a "Choose input file" (or inline file input) before "Run on this tab". File is read in popup and sent to backend (or base64 in message to background) so that when injecting, the script can receive parsed input. Feasibility: browser file input works in popup; keep file size limit (e.g. 5–10 MB) and same types (.csv, .xlsx, .xls).

---

## 6. Validation rules per agent type

- **All:** name required; category required; runAt in [manual, scheduled]; if runAt = scheduled, scheduleCron required; codeSourceType in [inline, uploaded_file]; inputMode in [without_input, saved_input, ask_when_triggered]; enabled 0 or 1.
- **Page:** executionMode in [active_tab, open_url_and_run]; if open_url_and_run, urlPatterns required (non-empty JSON array). If codeSourceType = uploaded_file, uploadedCodeStoredPath must be set (or file required on create/update).
- **Request / Automation:** executionMode and urlPatterns must be NULL/unused. If codeSourceType = uploaded_file, uploadedCodeStoredPath required. scriptLanguage/runtimeType can default (e.g. node for request, playwright for automation).
- **Input:** If inputMode = saved_input, savedInputStoredPath (and file) required on save. If inputMode = ask_when_triggered, no stored file; file required at run time.

---

## 7. UI structure (dashboard)

### 7.1 Shell and sidebar

- **Shell:** Single app shell with a **sidebar** and main content area. No decorative images; professional, clean layout.
- **Sidebar:** Three fixed categories:
  - **Page Agents**
  - **Request Agents**
  - **Automation Agents**
- Each sidebar item links to a **list route**: e.g. `/page-agents`, `/request-agents`, `/automation-agents`.
- Optional: **Execution history** (global or per-category) and **Settings** in sidebar or top bar.
- **Header:** Logo/product name, maybe “Scrapy Buddy” or “Automation Studio”; no illustration.

### 7.2 Routes (proposed)

| Route | Purpose |
|-------|--------|
| `/` or `/page-agents` | Redirect or default to Page Agents list |
| `/page-agents` | List Page Agents (cards or table) |
| `/page-agents/new` | Create Page Agent (form) |
| `/page-agents/:id` | View/Edit Page Agent |
| `/request-agents` | List Request Agents |
| `/request-agents/new` | Create Request Agent |
| `/request-agents/:id` | View/Edit Request Agent |
| `/automation-agents` | List Automation Agents |
| `/automation-agents/new` | Create Automation Agent |
| `/automation-agents/:id` | View/Edit Automation Agent |
| `/executions` or `/history` | Execution history (filter by category, agent) |

### 7.3 List pages (per category)

- Same structure for all three: title “Page Agents” / “Request Agents” / “Automation Agents”, primary action “Create Agent”.
- List: cards or table with columns: Name, Description (truncated), Run at, Enabled, Last run (optional), Actions (Edit, Run, Delete).
- Professional cards/tables: clear typography, soft palette, status badges (enabled/disabled, last run status), good spacing.

### 7.4 Create / Edit Agent form (dynamic by category)

- **Shared fields (all):** Name, Description, Run at (manual / scheduled), Schedule (if scheduled), Code source (inline / upload file), Code (textarea or uploaded file display + replace/delete), Input mode (without_input / saved_input / ask_when_triggered), Saved input file (if saved_input: upload/replace/delete), Enabled.
- **Page only:** Execution mode (active_tab / open_url_and_run), URL patterns (e.g. JSON array input or tag-style).
- **Request / Automation:** No execution mode or URL patterns.
- Forms: polished inputs, clear labels, validation messages, no decorative images.

### 7.5 Run flow (dashboard)

- **Page Agents:** “Run now” creates a pending execution (and optionally opens URL); extension picks it up. If inputMode = ask_when_triggered, show file picker first, upload file, then create execution with input reference.
- **Request / Automation:** “Run now” calls backend to start execution (and, if ask_when_triggered, with uploaded file). No extension. Status and logs shown in execution history; optional live tail later.

### 7.6 Execution history

- List executions with columns: Agent name, Category (badge), Runtime (extension / backend_node / backend_playwright), Status, Started, Target URL (page), etc.
- Detail view: full logs, result, input summary, error message. Same professional, clean style.

### 7.7 Visual style (summary)

- Modern, professional, business-like.
- No decorative images or playful illustrations.
- Soft professional color palette (e.g. neutrals, one accent).
- Clean sidebar; clear typography and spacing.
- Polished forms; clear status badges; product-grade cards and tables.
- Interactive but not flashy; premium internal-tool feel.

---

## 8. Extension (Page Agents only)

- **Scope:** Only Page Agents. No Request or Automation in the extension.
- **Popup:** 
  - Fetch agents with `category = page` (from backend API).
  - Show current tab URL; list agents matching URL patterns (or “Show all Page Agents”).
  - “Run on this tab” sends RUN_ON_TAB with agent id, tab id, tab URL, code (and if inputMode = ask_when_triggered, file chosen in popup and sent to backend or with message).
- **Background:** Unchanged: poll pending (page executions only), handle RUN_ON_TAB, inject script, report result. If input is provided (e.g. parsed rows), include in injection payload so page script can use it.
- **No** Request or Automation execution logic in the extension.

---

## 9. Files and modules to change (list only)

- **Backend:**  
  - DB: new schema (agents table, migrations from scripts if we keep data); execution_logs add agentCategory, runtime, inputSummary; optional uploads dir and file storage helpers.  
  - Routes: scripts → agents (CRUD by category); execution creation for request/automation; file upload endpoints (code file, input file, run-with-input).  
  - Services: CSV/Excel parsing; execution runners for request (Node) and automation (e.g. Playwright) – stubs or minimal for MVP.  
  - Config: file upload limits, allowed MIME types.

- **Dashboard:**  
  - Router: add /page-agents, /request-agents, /automation-agents, /executions (or /history).  
  - Layout: sidebar with three categories + execution history.  
  - Pages: list and create/edit per category (dynamic form); execution history list + detail.  
  - API client: agents CRUD, upload file, run with optional file.  
  - Shared: form components, file upload component, status badges, table/card components.

- **Extension:**  
  - Popup: fetch “page” agents only; optional file input for ask_when_triggered; pass input to backend or background.  
  - Background: if payload includes input (e.g. parsed rows), pass into injection wrapper so script can read it.  
  - No new agent types in extension.

- **Docs:**  
  - README/ARCHITECTURE update: three categories, runtime mapping, input handling, file storage.

---

## 10. Limitations and tradeoffs (MVP/V2)

- **Scheduling:** Remain basic (cron-style); no fancy DAG or multi-step flows.
- **Request runtime:** MVP can be Node-only (e.g. VM or subprocess); Python later if needed.
- **Automation runtime:** Requires Playwright (or similar) in backend; heavier dependency; optional in MVP (e.g. “Coming soon” or minimal support).
- **Input size:** Limit upload size (e.g. 10 MB) and optionally row count for parsed CSV/Excel to avoid memory issues.
- **Extension file input:** Popup file picker is acceptable for ask_when_triggered; large files may be slow to send to background; consider size limit and format restriction (.csv, .xlsx, .xls).
- **One table for agents:** Simplifies listing and consistency; category-specific validation in API and UI.

---

## 11. Summary

- **Three categories:** Page (extension), Request (backend), Automation (backend).  
- **One agents table** with category and optional fields; execution_logs extended with category/runtime/input summary.  
- **Input:** CSV/Excel first-class; saved_input and ask_when_triggered; parsed rows recommended for script contract.  
- **UI:** Sidebar with Page / Request / Automation Agents; category-specific list and create/edit; execution history; professional, clean, no decorative images.  
- **Extension:** Page Agents only; popup and background adapted for optional input and current behavior preserved.

This gives a clear architecture, data model, and UI structure to implement in phases without generating all code yet.
