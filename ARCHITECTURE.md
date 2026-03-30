# Scrapy Buddy – Architecture

## Overview

Self-hosted, local-only browser scripting platform: save JS scripts, run on demand or on schedule, inject into pages, capture logs and results in a dashboard. Supports both dashboard-triggered runs and **popup-triggered runs on the exact current tab** (Tampermonkey-style).

## Execution Flows (four distinct paths)

| Flow | Trigger | How tab is chosen | executionSource | executionMode |
|------|--------|--------------------|-----------------|---------------|
| **1. Dashboard "Run now" (active tab)** | User clicks "Run now" in dashboard, script mode = active_tab | Extension resolves "active tab" at poll time (ambiguous if many tabs) | `dashboard_run_now` | `active_tab` |
| **2. Popup "Run on this tab"** | User opens extension popup on a page, clicks "Run on this tab" | **Exact tab** where popup was opened (tabId fixed) | `popup_run_now` | `specific_tab` |
| **3. Dashboard / scheduler (open URL)** | "Run now" with open_and_run, or scheduled run | Extension opens targetUrl in new tab, then injects | `dashboard_run_now` or `scheduled` | `open_url_and_run` |
| **4. Scheduled** | node-cron at scheduleCron time | Script’s targetUrl or active tab per script config | `scheduled` | `active_tab` or `open_url_and_run` |

- **Dashboard active_tab**: Document in UI that "Run now" uses whichever tab Chrome considers active when the extension runs the job.
- **Popup**: Always runs on the tab where the user opened the popup; no ambiguity.
- **Scheduled**: Unchanged; uses script’s URL or open_and_run behavior.

## Module Responsibilities

| Module | Responsibility |
|--------|----------------|
| **Dashboard (React)** | Script CRUD, "Run now" (creates pending job), execution history with source/mode/tab/URL. |
| **Backend (Node/Express)** | REST API; stores executionSource, executionMode, targetTabId, targetUrl; popup creates execution with status=running. |
| **Extension background** | Polls for pending (dashboard/scheduled); handles RUN_ON_TAB from popup (create execution, inject into given tabId, report result). |
| **Extension popup** | Shows current tab URL; lists scripts (matching URL or all); "Run on this tab" sends tabId + script to background. |

## Execution metadata (execution_logs)

- **executionSource**: `dashboard_run_now` | `popup_run_now` | `scheduled`
- **executionMode**: `active_tab` | `specific_tab` | `open_url_and_run`
- **targetTabId**: Chrome tab ID (nullable; set for `specific_tab` / popup)
- **targetUrl**: Page URL where script ran (or URL opened for open_url_and_run)

## Popup flow

1. User opens popup on a tab → popup gets `tab.id` and `tab.url` via `chrome.tabs.query`.
2. Popup fetches `GET /api/scripts` from backend.
3. Filter scripts by urlPatterns vs current URL; option "Show all scripts".
4. User clicks "Run on this tab" → popup sends message to background: `{ type: 'RUN_ON_TAB', scriptId, tabId, tabUrl, code }`.
5. Background: POST `/api/executions` with `executionSource: 'popup_run_now'`, `targetTabId`, `targetUrl`, status `running`; then inject into `tabId`; POST result; optionally notify popup for immediate feedback.

## Communication

- **Dashboard ↔ Backend**: REST.
- **Extension popup ↔ Backend**: REST (GET scripts, POST execution for popup-run).
- **Extension popup ↔ Background**: `chrome.runtime.sendMessage` (RUN_ON_TAB), background may reply or send EXECUTION_RESULT.
- **Extension background ↔ Backend**: REST (poll pending, POST result).
