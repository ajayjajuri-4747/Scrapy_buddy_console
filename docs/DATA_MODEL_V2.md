# Scrapy Buddy V2 – Data Model Reference

## Agents table (single table, category-driven)

```
id                  INTEGER PRIMARY KEY
category            TEXT NOT NULL     -- 'page' | 'request' | 'automation'
name                TEXT NOT NULL
description         TEXT
executionMode       TEXT              -- 'active_tab' | 'open_url_and_run' (page only)
urlPatterns         TEXT              -- JSON array (page only)
runAt               TEXT NOT NULL     -- 'manual' | 'scheduled'
scheduleCron        TEXT
codeSourceType      TEXT NOT NULL     -- 'inline' | 'uploaded_file'
code                TEXT              -- inline body or fallback
uploadedCodeFileName    TEXT
uploadedCodeStoredPath TEXT           -- e.g. uploads/code/{id}_{name}
inputMode           TEXT NOT NULL     -- 'without_input' | 'saved_input' | 'ask_when_triggered'
savedInputFileName     TEXT
savedInputStoredPath   TEXT
savedInputMimeType     TEXT
scriptLanguage      TEXT              -- e.g. 'javascript' | 'node' | 'playwright'
enabled             INTEGER NOT NULL  -- 1 | 0
createdAt           TEXT
updatedAt           TEXT
```

**Category-specific rules:**
- **page:** executionMode, urlPatterns used; others NULL.
- **request / automation:** executionMode, urlPatterns NULL.

---

## Execution logs (extended)

Keep existing columns; add:

```
agentId             INTEGER (or keep scriptId as FK to agents.id)
agentCategory       TEXT              -- 'page' | 'request' | 'automation'
runtime             TEXT              -- 'extension' | 'backend_node' | 'backend_playwright'
inputSummary        TEXT              -- e.g. "saved_input (data.csv)" or "ask_when_triggered (upload.xlsx)"
```

Existing: id, scriptId/agentId, startedAt, finishedAt, status, executionSource, executionMode, targetTabId, targetUrl, logs, resultJson, errorMessage.

---

## File storage (backend)

- **Code files:** `uploads/code/{agentId}_{sanitizedFilename}`
- **Input files (saved):** `uploads/input/{agentId}_{sanitizedFilename}`
- **Input files (ask_when_triggered):** temporary or `uploads/runs/{executionId}_{filename}` for audit; optional.

DB stores only metadata (fileName, storedPath, mimeType); no BLOB.
