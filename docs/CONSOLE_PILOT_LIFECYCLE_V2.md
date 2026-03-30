# Console Pilot – Improved Lifecycle (V2)

## Root cause: why Page Agents seem to work but Console Pilot failed

- **Page Agents** run once on a tab the user has already opened and often manually stabilized (e.g. after login, after waiting for content). The user sees the page and can retry or refresh; injection happens on a page that is already “ready.”
- **Console Pilot** is automated and row-driven: the extension navigates to each URL and injects as soon as the tab reports “complete.” On many sites (e.g. Amazon), the final URL and content can change after `load` (redirects, SPAs). Injecting on `load` alone leads to:
  - Running on the wrong page (e.g. product page instead of review page)
  - Running before the target DOM is ready
  - Generic `script_error` and very short durations (~100 ms) because the script never saw the expected page

So the fix is **not** Amazon-specific URL logic; it is a **stronger pre-injection lifecycle** in the extension: stabilize URL, capture final URL/title, run a lightweight **probe**, then only inject the full scraper when the page is validated.

---

## Row lifecycle (state machine)

For each row:

1. **Navigate** – Go to `row["Filtered links"]` (or reuse tab for first row in “Open URL from CSV and Start”).
2. **Load** – Wait for tab `status === 'complete'` (max `maxNavigationWaitMs`).
3. **Stabilize** – Wait until the final URL has been unchanged for `urlStableForMs` within a window of `stabilizationWindowMs` (or fail with timeout).
4. **Capture** – Read `final_url_before_injection`, `page_title_before_injection` from the tab.
5. **Probe** – Run the lightweight probe in the page; get `{ ok, pageType, ready, message, finalUrl, title, signals }`.
6. **Probe retry** – If probe says not ready but not clearly wrong (e.g. sign-in/captcha), wait `probeRetryDelayMs` and retry up to `probeRetryCount` times.
7. **Classify** – From probe:
   - `!probe.ok` → `probe_failed`
   - `pageType === 'signin' | 'captcha'` → `final_url_mismatch`
   - `!probe.ready` after retries → `review_page_not_ready`
8. **Inject** – Only if probe passed: inject full scraper, wait for result or timeout.
9. **Map result** – `success` | `no_data` | `script_runtime_error` | `timeout` (only `script_runtime_error` when the scraper actually ran and threw/returned error).
10. **POST row result** – With `requested_url`, `final_url_before_injection`, `page_title_before_injection`, `injection_started`, `status`, `message`, and optional `resultData` (probe + script).

---

## Defaults

| Parameter                 | Value  |
|--------------------------|--------|
| maxNavigationWaitMs      | 30000  |
| stabilizationWindowMs    | 3000   |
| urlStableForMs           | 1500   |
| probeRetryCount          | 2      |
| probeRetryDelayMs        | 1500   |

---

## Row statuses

- `success` – Scraper ran and returned success.
- `no_data` – Scraper ran and returned no_data.
- `final_url_mismatch` – Landed on sign-in/captcha or clearly wrong page type.
- `review_page_not_ready` – URL/page type plausible but DOM not ready after stabilization + probe retries.
- `timeout` – Navigation, stabilization, probe, or scraper exceeded timeout.
- `script_runtime_error` – Scraper was injected and ran but threw or returned error.
- `navigation_interrupted` – Tab closed or unexpected navigation.
- `runtime_interrupted` – Extension/worker failed mid-row.
- `probe_failed` – Probe execution failed unexpectedly.
- `invalid_input` – Row has no Filtered links URL.
- `skipped` – Reserved for future use.

---

## Batch log CSV columns

- rowIndex  
- requested_url  
- final_url_before_injection  
- page_title_before_injection  
- injection_started  
- status  
- message  
- startedAt  
- finishedAt  
- durationMs  

This gives enough detail to debug redirects and wrong-page runs.
