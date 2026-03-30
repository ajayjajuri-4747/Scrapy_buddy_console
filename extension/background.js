/**
 * Scrapy Buddy – background service worker (MV3).
 * - Polls backend for pending executions (dashboard/scheduled), runs on active tab or opens URL.
 * - Handles RUN_ON_TAB from popup: create execution (popup_run_now), inject into exact tabId, report result.
 * - Handles START_BATCH_RUN: run Console Pilot batch row-by-row; GET_BATCH_PROGRESS for popup.
 */

/* global chrome */

const API_BASE = 'http://localhost:4000';
const POLL_MS = 2000;
const FILTERED_LINKS_KEY = 'Filtered links';

// Console Pilot lifecycle: stabilization and probe
const MAX_NAVIGATION_WAIT_MS = 30000;
/** Fixed delay after tab `complete` before URL stabilization (ms). */
const POST_LOAD_STABILIZATION_MS = 2500;
const STABILIZATION_WINDOW_MS = 3000;
const URL_STABLE_FOR_MS = 1500;
const PROBE_RETRY_COUNT = 2;
const PROBE_RETRY_DELAY_MS = 1500;

/** Scraper Promise timeout: min 90s, default 3m (overridden per agent scraperTimeoutMs). */
const MIN_SCRAPER_TIMEOUT_MS = 90000;
const DEFAULT_SCRAPER_TIMEOUT_MS = 180000;

let pollTimer = null;

function batchLog(...args) {
  console.log('[Scrapy Buddy Batch]', ...args);
}

/** Console Pilot batch progress for popup. */
let batchProgress = {
  running: false,
  batchRunId: null,
  agentName: null,
  totalRows: 0,
  currentRowIndex: 0,
  currentUrl: null,
  currentStatus: null,
  currentStage: null,
  completed: false,
  message: null,
};

function apiUrl(path) {
  return `${API_BASE}${path}`;
}

async function fetchJson(path, options = {}) {
  const res = await fetch(apiUrl(path), {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  if (res.status === 204) return null;
  const text = await res.text();
  if (!text) return null;
  return JSON.parse(text);
}

/** Poll backend for one pending execution (dashboard_run_now or scheduled); run it. */
async function pollAndRun() {
  const job = await fetchJson('/api/executions/pending');
  if (!job || !job.executionId) return;

  const { executionId, code, executionMode, targetUrl } = job;
  let tabId = null;

  try {
    if (executionMode === 'open_and_run' && targetUrl) {
      const tab = await chrome.tabs.create({ url: targetUrl, active: true });
      tabId = tab.id;
      await waitForTabLoad(tabId);
    } else {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab || !tab.id) {
        await reportResult(executionId, 'error', [], null, 'No active tab');
        return;
      }
      tabId = tab.id;
      if (tab.status !== 'complete') await waitForTabLoad(tabId);
    }

    const injectResult = await injectAndRun(tabId, code);
    await reportResult(
      executionId,
      injectResult.error ? 'error' : 'success',
      injectResult.logs || [],
      injectResult.result != null ? JSON.stringify(injectResult.result) : null,
      injectResult.error || null
    );
  } catch (err) {
    await reportResult(executionId, 'error', [], null, String(err.message));
  }
}

function waitForTabLoad(tabId) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Tab load timeout')), MAX_NAVIGATION_WAIT_MS);
    function listener(id, changeInfo) {
      if (id !== tabId) return;
      if (changeInfo.status === 'complete') {
        clearTimeout(timeout);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId).then((tab) => {
      if (tab.status === 'complete') {
        clearTimeout(timeout);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    });
  });
}

/** Normalize URL for stability comparison: strip hash and optional trailing slash. */
function normalizeUrlForCompare(url) {
  if (!url || typeof url !== 'string') return '';
  try {
    const u = url.trim();
    const hashIdx = u.indexOf('#');
    const withoutHash = hashIdx >= 0 ? u.slice(0, hashIdx) : u;
    return withoutHash.replace(/\/?$/, '') || withoutHash;
  } catch (_) {
    return String(url);
  }
}

/** Wait until the tab's URL has remained stable for urlStableForMs within stabilizationWindowMs. */
async function waitForUrlStable(tabId, stabilizationWindowMs, urlStableForMs) {
  const deadline = Date.now() + stabilizationWindowMs;
  let lastUrl = null;
  let stableSince = null;
  const pollMs = 200;
  while (Date.now() < deadline) {
    const tab = await chrome.tabs.get(tabId);
    const current = normalizeUrlForCompare(tab.url);
    if (current !== lastUrl) {
      lastUrl = current;
      stableSince = Date.now();
    } else if (stableSince != null && Date.now() - stableSince >= urlStableForMs) {
      return;
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
  throw new Error('URL did not stabilize within window');
}

/** Lightweight probe run in page: returns pageType, ready, finalUrl, title. Generic, no site-specific logic. */
function runProbeInPage(tabId) {
  return new Promise((resolve) => {
    chrome.scripting.executeScript(
      { target: { tabId }, world: 'MAIN', func: runProbeInPageFunc, args: [] },
      (results) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, pageType: 'unknown', ready: false, message: chrome.runtime.lastError.message, finalUrl: '', title: '', signals: {} });
          return;
        }
        const out = results && results[0] && results[0].result;
        if (out && typeof out === 'object') {
          resolve(out);
        } else {
          resolve({ ok: false, pageType: 'unknown', ready: false, message: 'Probe returned no result', finalUrl: '', title: '', signals: {} });
        }
      }
    );
  });
}

function runProbeInPageFunc() {
  const finalUrl = typeof location !== 'undefined' ? location.href : '';
  const title = typeof document !== 'undefined' ? (document.title || '') : '';
  const readyState = typeof document !== 'undefined' ? document.readyState : '';
  const bodyText = typeof document !== 'undefined' && document.body ? (document.body.innerText || '').slice(0, 2000).toLowerCase() : '';
  const path = typeof location !== 'undefined' ? (location.pathname || '').toLowerCase() : '';
  const hasSignin = /sign\s*in|log\s*in|login/.test(bodyText) || /signin|login/.test(path);
  const hasCaptcha = /captcha|robot|unusual traffic/.test(bodyText) || /captcha/.test(path);
  let pageType = 'unknown';
  if (hasSignin) pageType = 'signin';
  else if (hasCaptcha) pageType = 'captcha';
  else if (/\/review|\/reviews|product-reviews/.test(path)) pageType = 'review_page';
  else if (/\/dp\/|\/gp\/|\/product\//.test(path)) pageType = 'product_page';
  const ready = readyState === 'complete' && !hasSignin && !hasCaptcha;
  return {
    ok: true,
    pageType,
    ready,
    message: ready ? 'Page ready' : (hasSignin ? 'Sign-in page' : hasCaptcha ? 'Captcha or block' : 'Page not ready'),
    finalUrl,
    title,
    documentReadyState: readyState,
    signals: { hasSignin: hasSignin || undefined, hasCaptcha: hasCaptcha || undefined },
  };
}

/**
 * Inject and run user code in the page context. Optionally pass input data (rows, fileName) for ask_when_triggered.
 * inputData: { rows: array, fileName: string } or null/undefined.
 */
function injectAndRun(tabId, code, inputData) {
  return new Promise((resolve) => {
    chrome.scripting.executeScript(
      {
        target: { tabId },
        world: 'MAIN',
        func: runUserCodeInPage,
        args: [code, inputData || null],
      },
      (results) => {
        if (chrome.runtime.lastError) {
          resolve({ error: chrome.runtime.lastError.message, logs: [] });
          return;
        }
        if (results && results[0] && results[0].result) {
          resolve(results[0].result);
        } else {
          resolve({ error: 'No result from script', logs: [] });
        }
      }
    );
  });
}

function runUserCodeInPage(code, inputData) {
  if (inputData && (inputData.rows || inputData.fileName !== undefined)) {
    window.__SCRAPY_BUDDY_INPUT__ = {
      rows: inputData.rows || [],
      fileName: inputData.fileName || '',
    };
  }
  const logs = [];
  const origLog = console.log;
  console.log = (...args) => {
    logs.push(args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' '));
    origLog.apply(console, args);
  };
  let result = undefined;
  let err = null;
  try {
    const fn = new Function('var result;\n' + code + '\n;return typeof result !== "undefined" ? result : undefined;');
    result = fn();
  } catch (e) {
    err = e.message || String(e);
  }
  console.log = origLog;
  return { logs, result, error: err };
}

async function reportResult(executionId, status, logs, resultJson, errorMessage) {
  await fetchJson(`/api/executions/${executionId}/result`, {
    method: 'POST',
    body: JSON.stringify({ status, logs, resultJson, errorMessage }),
  });
}

// --- Console Pilot batch execution ---

/**
 * Page-side wrapper injected via executeScript (MV3, world: MAIN).
 *
 * CRITICAL: this function is declared `async` so that Chrome's executeScript
 * waits for the returned Promise to settle before calling the background callback.
 * The user script typically does:
 *   result = (async () => { ... await ...; return { status, ... }; })();
 * That async IIFE produces a Promise assigned to `result`. We detect it and
 * `await` it HERE, inside the page context, so the final plain object travels
 * across the structured-clone boundary — not the un-serialisable Promise.
 */
async function runUserCodeInPageWithRow(code, rowContext) {
  console.log('PAGE_WRAPPER_ENTER');
  if (rowContext) {
    window.__SCRAPY_BUDDY_ROW__ = {
      row: rowContext.row || {},
      rowIndex: rowContext.rowIndex ?? 0,
      totalRows: rowContext.totalRows ?? 0,
    };
  }
  const logs = [];
  const origLog = console.log;
  console.log = (...args) => {
    logs.push(args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' '));
    origLog.apply(console, args);
  };
  let result = undefined;
  let err = null;
  try {
    console.log('PAGE_USER_FN_CREATED');
    const fn = new Function('var result;\n' + code + '\n;return typeof result !== "undefined" ? result : undefined;');
    console.log('PAGE_USER_FN_CALLED');
    const maybePromise = fn();
    const isPromise = maybePromise != null && typeof maybePromise.then === 'function';
    console.log('PAGE_RESULT_IS_PROMISE', isPromise);
    if (isPromise) {
      console.log('PAGE_AWAITING_USER_PROMISE');
      result = await maybePromise;
      console.log('PAGE_USER_PROMISE_RESOLVED');
    } else {
      result = maybePromise;
    }
  } catch (e) {
    err = e.message || String(e);
  } finally {
    console.log = origLog;
  }
  origLog.call(console, 'PAGE_WRAPPER_RETURNING_RESULT', typeof result, result && result.status);
  return { logs, result, error: err };
}

/**
 * Background-side: calls executeScript and logs everything that comes back so
 * we can prove exactly what value crossed the structured-clone boundary.
 * Because runUserCodeInPageWithRow is async and awaits internally, by the time
 * this callback fires the result is already a plain resolved object.
 */
function injectAndRunForBatch(tabId, code, rowContext) {
  return new Promise((resolve) => {
    batchLog('INJECTION_START tabId=' + tabId);
    chrome.scripting.executeScript(
      {
        target: { tabId },
        world: 'MAIN',
        func: runUserCodeInPageWithRow,
        args: [code, rowContext],
      },
      (results) => {
        batchLog('INJECTION_RETURNED');
        if (chrome.runtime.lastError) {
          batchLog('EXECUTE_SCRIPT_RAW_RESULT error:', chrome.runtime.lastError.message);
          resolve({ result: null, error: chrome.runtime.lastError.message });
          return;
        }
        batchLog('EXECUTE_SCRIPT_RAW_RESULT array length:', results ? results.length : 'null');
        const first = results && results[0];
        batchLog('EXECUTE_SCRIPT_FIRST_ITEM:', JSON.stringify(first && first.result ? { error: first.result.error, typeof_result: typeof first.result.result, result_status: first.result.result && first.result.result.status } : first));
        const out = first && first.result;
        if (!out) {
          batchLog('EXECUTE_SCRIPT_FIRST_ITEM_RESULT: null/missing');
          resolve({ result: null, error: 'No result from script' });
          return;
        }
        batchLog('EXECUTE_SCRIPT_FIRST_ITEM_RESULT:', JSON.stringify({ error: out.error, typeof_result: typeof out.result, is_plain_obj: out.result !== null && typeof out.result === 'object' && typeof out.result.then !== 'function', result_status: out.result && out.result.status }));
        if (out.error) {
          batchLog('script error:', out.error);
          resolve({ result: null, error: out.error });
          return;
        }
        batchLog('SCRIPT_RESULT_RESOLVED status=' + (out.result && out.result.status));
        resolve({ result: { result: out.result, logs: out.logs }, error: null });
      }
    );
  });
}

/** Map structured scraper result to batch row status (after Promise resolved). */
function classifyConsolePilotScraperOutcome(scriptResult, scriptError, timedOut) {
  if (timedOut) return 'timeout';
  if (scriptError) return 'script_runtime_error';
  if (!scriptResult || typeof scriptResult !== 'object') return 'script_runtime_error';
  const s = scriptResult.status;
  if (s === 'success') return 'success';
  if (s === 'no_data') return 'no_data';
  if (s === 'error') return 'script_runtime_error';
  return 'script_runtime_error';
}

/**
 * Run Console Pilot scraper in page; fully awaits the result.
 * injectAndRunForBatch only resolves once runUserCodeInPageWithRow (async) settles.
 * @returns { scriptResult, scriptError, timedOut, logs, scriptStartedAt, scriptCompletedAt, scraperDurationMs }
 */
async function runInjectedScriptWithTimeout(tabId, code, rowContext, timeoutMs) {
  const t = Math.max(MIN_SCRAPER_TIMEOUT_MS, Number(timeoutMs) || DEFAULT_SCRAPER_TIMEOUT_MS);
  const scriptStartedAt = Date.now();
  const scriptStartedIso = new Date(scriptStartedAt).toISOString();
  batchLog('SCRIPT_RESULT_AWAIT_START timeoutMs=' + t);
  let timedOut = false;
  let injectResult;
  try {
    injectResult = await Promise.race([
      injectAndRunForBatch(tabId, code, rowContext),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), t)),
    ]);
    batchLog('SCRIPT_RESULT_AWAIT_DONE ok error=' + (injectResult?.error || 'none'));
  } catch (e) {
    timedOut = String(e.message || e).toLowerCase().includes('timeout');
    injectResult = { result: null, error: timedOut ? 'timeout' : (e.message || String(e)) };
    batchLog('SCRIPT_RESULT_AWAIT_DONE', timedOut ? 'TIMEOUT' : injectResult.error);
  }
  const scriptCompletedAt = Date.now();
  const scriptCompletedIso = new Date(scriptCompletedAt).toISOString();
  const scraperDurationMs = scriptCompletedAt - scriptStartedAt;
  const scriptError = injectResult.error;
  const scriptResult = injectResult.result && injectResult.result.result;
  const logs = injectResult.result && injectResult.result.logs;
  return {
    scriptResult,
    scriptError,
    timedOut,
    logs,
    scriptStartedAt: scriptStartedIso,
    scriptCompletedAt: scriptCompletedIso,
    scraperDurationMs,
  };
}

function escapeCsvCell(v) {
  const s = (v ?? '').toString().replace(/\r?\n/g, ' ').trim();
  return `"${s.replace(/"/g, '""')}"`;
}

/** Build CSV from array of row objects (keys from first row). */
function buildReviewsCsvFromRows(rows) {
  if (!rows || !rows.length) return '';
  const headers = Object.keys(rows[0]);
  const headerLine = headers.join(',');
  const lines = rows.map((r) => headers.map((h) => escapeCsvCell(r[h])).join(','));
  return [headerLine, ...lines].join('\n');
}

/**
 * Download per-row review CSV from extension (background). Returns { file_saved, output_file, file_save_error }.
 */
async function downloadRowReviewsCsv(suggestedFilename, csvText) {
  const base = sanitizeFilename(suggestedFilename || 'row_reviews');
  const filename = base.endsWith('.csv') ? base : `${base}.csv`;
  if (!csvText) return { file_saved: false, output_file: null, file_save_error: 'empty_csv' };
  try {
    const dataUrl = 'data:text/csv;charset=utf-8,' + encodeURIComponent('\uFEFF' + csvText);
    await chrome.downloads.download({ url: dataUrl, filename, saveAs: false });
    batchLog('file_saved', filename);
    return { file_saved: true, output_file: filename, file_save_error: null };
  } catch (e) {
    batchLog('file_save_error', e.message || String(e));
    return { file_saved: false, output_file: filename, file_save_error: e.message || String(e) };
  }
}

async function postRowResult(batchRunId, rowIndex, payload) {
  const body = {
    status: payload.status,
    message: payload.message || null,
    durationMs: payload.durationMs ?? null,
    resultData: payload.resultData ?? null,
    finalUrlBeforeInjection: payload.finalUrlBeforeInjection ?? null,
    pageTitleBeforeInjection: payload.pageTitleBeforeInjection ?? null,
    injectionStarted: payload.injectionStarted === true || payload.injectionStarted === 1 ? 1 : payload.injectionStarted === false || payload.injectionStarted === 0 ? 0 : null,
  };
  if (payload.startedAt != null) body.startedAt = typeof payload.startedAt === 'string' ? payload.startedAt : new Date(payload.startedAt).toISOString();
  if (payload.readyStateBeforeInjection != null) body.readyStateBeforeInjection = payload.readyStateBeforeInjection;
  if (payload.scriptStartedAt != null) body.scriptStartedAt = payload.scriptStartedAt;
  if (payload.scriptCompletedAt != null) body.scriptCompletedAt = payload.scriptCompletedAt;
  if (payload.fileSaved === true || payload.fileSaved === 1) body.fileSaved = 1;
  else if (payload.fileSaved === false || payload.fileSaved === 0) body.fileSaved = 0;
  if (payload.outputPath != null) body.outputPath = payload.outputPath;
  await fetch(apiUrl(`/api/batch-runs/${batchRunId}/rows/${rowIndex}/result`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function getUrlFromRow(row) {
  const fromUrl = row && (row.url != null ? row.url : row[FILTERED_LINKS_KEY]);
  if (fromUrl != null && String(fromUrl).trim()) return String(fromUrl).trim();
  return null;
}

function randomDelay(minMs, maxMs) {
  const min = Math.max(0, minMs || 0);
  const max = Math.max(min, maxMs || min);
  const ms = min + Math.random() * (max - min);
  return new Promise((r) => setTimeout(r, ms));
}

function formatDateForFilename() {
  const d = new Date();
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${day}_${month}_${year}`;
}

function sanitizeFilename(name) {
  return String(name || 'batch').replace(/[^\w\-\.]/g, '_').slice(0, 80);
}

async function downloadBatchLog(batchRunId, agentName) {
  try {
    const run = await fetchJson(`/api/batch-runs/${batchRunId}`);
    if (!run || !run.rows) return;
    const headers = ['rowIndex', 'requested_url', 'final_url_before_injection', 'page_title_before_injection', 'injection_started', 'status', 'message', 'startedAt', 'finishedAt', 'durationMs'];
    const rows = run.rows.map((r) => {
      const row = [
        r.rowIndex,
        (r.url ?? '').replace(/"/g, '""'),
        (r.finalUrlBeforeInjection ?? '').replace(/"/g, '""'),
        (r.pageTitleBeforeInjection ?? '').replace(/"/g, '""'),
        r.injectionStarted === 1 ? 'true' : 'false',
        r.status ?? '',
        (r.message ?? '').replace(/"/g, '""'),
        r.startedAt ?? '',
        r.finishedAt ?? '',
        r.durationMs ?? '',
      ];
      return row.map((c) => `"${String(c)}"`).join(',');
    });
    const csv = [headers.join(','), ...rows].join('\r\n');
    const dataUrl = 'data:text/csv;charset=utf-8,' + encodeURIComponent('\uFEFF' + csv);
    const filename = `batch_log_${sanitizeFilename(agentName)}_${formatDateForFilename()}.csv`;
    await chrome.downloads.download({ url: dataUrl, filename, saveAs: false });
  } catch (_) {}
}

async function runBatchLoop(batchRunId, agent, rows, onStarted) {
  const { name: agentName, code, executionMode, minDelayMs, maxDelayMs } = agent;
  const scraperTimeoutMs =
    agent.scraperTimeoutMs != null && Number(agent.scraperTimeoutMs) >= MIN_SCRAPER_TIMEOUT_MS
      ? Number(agent.scraperTimeoutMs)
      : DEFAULT_SCRAPER_TIMEOUT_MS;
  const totalRows = rows.length;
  const executionModeVal = String(executionMode || 'active_tab').trim();

  batchLog('START_BATCH_RUN received', { batchRunId, agentName, executionMode: executionModeVal, totalRows });
  batchLog('row 0 URL', rows[0] ? getUrlFromRow(rows[0]) : 'no row 0');

  batchProgress = {
    running: true,
    batchRunId,
    agentName,
    totalRows,
    currentRowIndex: 0,
    currentUrl: null,
    currentStatus: null,
    currentStage: null,
    completed: false,
    message: null,
  };

  let tabId = null;

  try {
    if (executionModeVal === 'open_url_from_csv_and_start') {
      batchLog('entering open_url_from_csv_and_start path');
      const firstUrl = rows[0] && getUrlFromRow(rows[0]);
      if (!firstUrl) {
        batchLog('first row has no URL, posting invalid_input');
        await postRowResult(batchRunId, 0, { status: 'invalid_input', message: 'First row has no Filtered links URL' });
        batchProgress.running = false;
        batchProgress.completed = true;
        batchProgress.message = 'Batch stopped: invalid input.';
        if (onStarted) onStarted(new Error('First row has no URL'));
        return;
      }
      batchLog('creating tab with first URL', firstUrl);
      const tab = await chrome.tabs.create({ url: firstUrl, active: true });
      tabId = tab.id;
      batchLog('tab create success', tabId);
      await waitForTabLoad(tabId);
      batchLog('page load complete for first URL');
      // onStarted() called after first row stabilization below
    } else {
      batchLog('entering active_tab path');
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab || !tab.id) {
        batchLog('no active tab');
        batchProgress.running = false;
        batchProgress.completed = true;
        batchProgress.message = 'Batch stopped: no active tab (use Active tab mode).';
        if (onStarted) onStarted(new Error('No active tab'));
        return;
      }
      tabId = tab.id;
      if (tab.status !== 'complete') await waitForTabLoad(tabId);
      if (onStarted) onStarted();
    }

    for (let i = 0; i < rows.length; i++) {
      batchLog('NEXT_ROW_START row=' + i + ' of ' + (rows.length - 1));
      const row = rows[i];
      const url = getUrlFromRow(row);
      batchProgress.currentRowIndex = i;
      batchProgress.currentUrl = url || null;
      batchProgress.currentStatus = 'running';

      if (!url) {
        await postRowResult(batchRunId, i, { status: 'invalid_input', message: 'Row has no Filtered links URL' });
        batchProgress.currentStatus = 'invalid_input';
        await randomDelay(minDelayMs, maxDelayMs);
        continue;
      }

      const requestedUrl = url;
      let finalUrlBeforeInjection = null;
      let pageTitleBeforeInjection = null;
      let injectionStarted = false;
      let probePageType = null;
      let probeReady = null;
      const rowStartTime = Date.now();

      try {
        const tabExists = await chrome.tabs.get(tabId).then(() => true).catch(() => false);
        if (!tabExists) {
          await postRowResult(batchRunId, i, { status: 'navigation_interrupted', message: 'Tab was closed' });
          batchProgress.currentStatus = 'navigation_interrupted';
          break;
        }

        const timeline = [];
        const pushT = (phase) => {
          timeline.push({ phase, at: new Date().toISOString(), elapsedMs: Date.now() - rowStartTime });
          batchLog('timeline', phase);
        };

        const alreadyOnFirstUrl = executionModeVal === 'open_url_from_csv_and_start' && i === 0;
        if (!alreadyOnFirstUrl) {
          pushT('navigation_start');
          batchProgress.currentStage = `Navigating to row ${i + 1} of ${totalRows}`;
          await chrome.tabs.update(tabId, { url });
          await waitForTabLoad(tabId);
        }
        pushT('load_complete');

        batchProgress.currentStage = 'Post-load stabilization';
        batchLog('post-load delay', POST_LOAD_STABILIZATION_MS, 'ms');
        await new Promise((r) => setTimeout(r, POST_LOAD_STABILIZATION_MS));
        pushT('post_load_stabilization_complete');

        batchProgress.currentStage = 'Waiting for URL to stabilize';
        try {
          await waitForUrlStable(tabId, STABILIZATION_WINDOW_MS, URL_STABLE_FOR_MS);
        } catch (stabErr) {
          batchLog('stabilization failed', stabErr.message);
          pushT('url_stabilization_failed');
          await postRowResult(batchRunId, i, {
            status: 'timeout',
            message: stabErr.message || 'URL did not stabilize',
            durationMs: Date.now() - rowStartTime,
            finalUrlBeforeInjection: null,
            pageTitleBeforeInjection: null,
            injectionStarted: false,
            startedAt: new Date(rowStartTime).toISOString(),
            resultData: JSON.stringify({ row_index: i, requested_url: requestedUrl, timeline }),
          });
          batchProgress.currentStatus = 'timeout';
          if (onStarted && executionModeVal === 'open_url_from_csv_and_start' && i === 0) onStarted(stabErr);
          await randomDelay(minDelayMs, maxDelayMs);
          continue;
        }
        pushT('stabilization_complete');

        if (onStarted && executionModeVal === 'open_url_from_csv_and_start' && i === 0) {
          onStarted();
        }
        const tab = await chrome.tabs.get(tabId);
        finalUrlBeforeInjection = tab.url || null;
        pageTitleBeforeInjection = tab.title || null;

        batchProgress.currentStage = 'Running page probe';
        pushT('probe_start');
        let probe = await runProbeInPage(tabId);
        let probeAttempts = 1;
        while (!probe.ready && probe.ok && probeAttempts < PROBE_RETRY_COUNT + 1) {
          batchLog('probe not ready, retry', probeAttempts);
          await new Promise((r) => setTimeout(r, PROBE_RETRY_DELAY_MS));
          probe = await runProbeInPage(tabId);
          probeAttempts++;
        }
        pushT('probe_result');

        if (!probe.ok) {
          await postRowResult(batchRunId, i, {
            status: 'probe_failed',
            message: probe.message || 'Probe failed',
            durationMs: Date.now() - rowStartTime,
            finalUrlBeforeInjection,
            pageTitleBeforeInjection,
            readyStateBeforeInjection: probe.documentReadyState || null,
            injectionStarted: false,
            resultData: JSON.stringify({
              row_index: i,
              requested_url: requestedUrl,
              probe_page_type: probe.pageType,
              probe_ready: probe.ready,
              timeline,
            }),
            startedAt: new Date(rowStartTime).toISOString(),
          });
          batchProgress.currentStatus = 'probe_failed';
          await randomDelay(minDelayMs, maxDelayMs);
          continue;
        }

        if (probe.pageType === 'signin' || probe.pageType === 'captcha') {
          await postRowResult(batchRunId, i, {
            status: 'final_url_mismatch',
            message: probe.message || (probe.pageType === 'signin' ? 'Landed on sign-in page' : 'Landed on captcha/block'),
            durationMs: Date.now() - rowStartTime,
            finalUrlBeforeInjection,
            pageTitleBeforeInjection,
            readyStateBeforeInjection: probe.documentReadyState || null,
            injectionStarted: false,
            resultData: JSON.stringify({
              row_index: i,
              requested_url: requestedUrl,
              probe_page_type: probe.pageType,
              probe_ready: probe.ready,
              timeline,
            }),
            startedAt: new Date(rowStartTime).toISOString(),
          });
          batchProgress.currentStatus = 'final_url_mismatch';
          await randomDelay(minDelayMs, maxDelayMs);
          continue;
        }

        if (!probe.ready) {
          await postRowResult(batchRunId, i, {
            status: 'review_page_not_ready',
            message: probe.message || 'Page not ready after stabilization and probe retries',
            durationMs: Date.now() - rowStartTime,
            finalUrlBeforeInjection,
            pageTitleBeforeInjection,
            readyStateBeforeInjection: probe.documentReadyState || null,
            injectionStarted: false,
            resultData: JSON.stringify({
              row_index: i,
              requested_url: requestedUrl,
              probe_page_type: probe.pageType,
              probe_ready: false,
              timeline,
            }),
            startedAt: new Date(rowStartTime).toISOString(),
          });
          batchProgress.currentStatus = 'review_page_not_ready';
          await randomDelay(minDelayMs, maxDelayMs);
          continue;
        }

        probePageType = probe.pageType;
        probeReady = probe.ready;
        const readyStateBeforeInjection = probe.documentReadyState || '';

        batchProgress.currentStage = 'Injecting scraper';
        injectionStarted = true;
        const rowContext = { row, rowIndex: i, totalRows };
        batchLog('script injection started', 'row', i);

        let scraperOut;
        try {
          scraperOut = await runInjectedScriptWithTimeout(tabId, code, rowContext, scraperTimeoutMs);
        } catch (unexpected) {
          batchLog('runtime_interrupted', unexpected.message || String(unexpected));
          await postRowResult(batchRunId, i, {
            status: 'runtime_interrupted',
            message: unexpected.message || String(unexpected),
            durationMs: Date.now() - rowStartTime,
            finalUrlBeforeInjection,
            pageTitleBeforeInjection,
            readyStateBeforeInjection,
            injectionStarted: true,
            startedAt: new Date(rowStartTime).toISOString(),
            resultData: JSON.stringify({ row_index: i, requested_url: requestedUrl, timeline, error: 'scraper_runner_exception' }),
          });
          batchProgress.currentStatus = 'runtime_interrupted';
          await randomDelay(minDelayMs, maxDelayMs);
          continue;
        }

        pushT('scraper_resolved');
        const durationMs = Date.now() - rowStartTime;
        const { scriptResult, scriptError, timedOut, scriptStartedAt, scriptCompletedAt, scraperDurationMs } = scraperOut;

        const status = classifyConsolePilotScraperOutcome(scriptResult, scriptError, timedOut);
        const message =
          (scriptResult && scriptResult.message) ||
          scriptError ||
          (timedOut ? `Scraper timed out after ${scraperTimeoutMs} ms` : '');

        const data = scriptResult && scriptResult.data && typeof scriptResult.data === 'object' ? scriptResult.data : {};
        const reviews = Array.isArray(data.reviews) ? data.reviews : [];
        const reviewCount = typeof data.reviewCount === 'number' ? data.reviewCount : reviews.length;

        let fileSaved = false;
        let outputFile = null;
        let fileSaveError = null;
        if (status === 'success' && reviews.length > 0) {
          const csvText = buildReviewsCsvFromRows(reviews);
          const fname = data.filename || `row_${i}_reviews_${formatDateForFilename()}`;
          const dl = await downloadRowReviewsCsv(fname, csvText);
          fileSaved = dl.file_saved;
          outputFile = dl.output_file;
          fileSaveError = dl.file_save_error;
          pushT('file_saved');
        }

        const slimMeta = {
          row_index: i,
          requested_url: requestedUrl,
          probe_page_type: probePageType,
          probe_ready: probeReady,
          scraperDurationMs,
          reviewCount,
          asin: data.asin,
          marketplace: data.marketplace,
          filename_suggested: data.filename,
          output_file: outputFile,
          file_saved: fileSaved,
          file_save_error: fileSaveError,
          timeline,
        };

        const resultData = JSON.stringify(slimMeta);

        batchLog('ROW_FINALIZE row=' + i + ' status=' + status);
        batchLog('row classified as', status, 'message:', message || '(none)');
        batchProgress.currentStatus = status;
        batchLog('posting row result to backend', 'row', i);
        await postRowResult(batchRunId, i, {
          status,
          message,
          durationMs,
          resultData,
          finalUrlBeforeInjection,
          pageTitleBeforeInjection,
          readyStateBeforeInjection,
          scriptStartedAt,
          scriptCompletedAt,
          injectionStarted: true,
          fileSaved,
          outputPath: fileSaved && outputFile ? outputFile : null,
          startedAt: new Date(rowStartTime).toISOString(),
        });
        pushT('result_saved');
        batchLog('row posted, moving to next row');
      } catch (navErr) {
        batchProgress.currentStage = null;
        await postRowResult(batchRunId, i, {
          status: 'navigation_interrupted',
          message: String(navErr.message),
          durationMs: Date.now() - rowStartTime,
          finalUrlBeforeInjection: finalUrlBeforeInjection ?? null,
          pageTitleBeforeInjection: pageTitleBeforeInjection ?? null,
          injectionStarted,
          startedAt: new Date(rowStartTime).toISOString(),
        });
        batchProgress.currentStatus = 'navigation_interrupted';
        await randomDelay(minDelayMs, maxDelayMs);
        continue;
      }

      batchProgress.currentStage = 'Row complete';
      if (i < rows.length - 1) {
        await randomDelay(minDelayMs, maxDelayMs);
      }
    }

    batchLog('batch completion, downloading log');
    await downloadBatchLog(batchRunId, agentName);
    batchProgress.running = false;
    batchProgress.completed = true;
    batchProgress.message = `Batch complete. ${totalRows} row(s) processed.`;
    batchLog('batch complete', batchProgress.message);
  } catch (err) {
    batchLog('batch failure', err.message || String(err));
    batchProgress.running = false;
    batchProgress.completed = true;
    batchProgress.message = 'Batch stopped: ' + (err.message || String(err));
    if (onStarted) onStarted(err);
  }
}

function startPolling() {
  if (pollTimer) return;
  pollTimer = setInterval(pollAndRun, POLL_MS);
}

// Start polling when extension loads
startPolling();

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'POLL_NOW') {
    pollAndRun().then(() => sendResponse({ ok: true })).catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }

  if (msg.type === 'GET_BATCH_PROGRESS') {
    sendResponse({
      running: batchProgress.running,
      batchRunId: batchProgress.batchRunId,
      agentName: batchProgress.agentName,
      totalRows: batchProgress.totalRows,
      currentRowIndex: batchProgress.currentRowIndex,
      currentUrl: batchProgress.currentUrl,
      currentStatus: batchProgress.currentStatus,
      currentStage: batchProgress.currentStage,
      completed: batchProgress.completed,
      message: batchProgress.message,
    });
    return false;
  }

  if (msg.type === 'START_BATCH_RUN') {
    const { batchRunId, agent, rows } = msg;
    if (!batchRunId || !agent || !Array.isArray(rows) || rows.length === 0) {
      sendResponse({ error: 'Missing batchRunId, agent, or rows' });
      return false;
    }
    if (batchProgress.running) {
      sendResponse({ error: 'A batch is already running' });
      return false;
    }
    (async () => {
      try {
        await runBatchLoop(batchRunId, agent, rows, (err) => {
          if (err) {
            batchLog('onStarted called with error', err.message);
            sendResponse({ error: err.message || String(err), started: false });
          } else {
            batchLog('onStarted called, tab ready');
            sendResponse({ ok: true, started: true });
          }
        });
      } catch (e) {
        batchLog('runBatchLoop threw', e);
        try {
          sendResponse({ error: e.message || String(e), started: false });
        } catch (_) {}
      }
    })();
    return true;
  }

  // Popup: run script on exact tab (no polling). Uses popup-run endpoint; optional file for ask_when_triggered.
  if (msg.type === 'RUN_ON_TAB') {
    const { scriptId, tabId, tabUrl, fileArrayBuffer, fileName } = msg;
    if (!scriptId || !tabId) {
      sendResponse({ error: 'Missing scriptId or tabId' });
      return false;
    }
    (async () => {
      try {
        const form = new FormData();
        form.append('agentId', String(scriptId));
        form.append('targetTabId', String(tabId));
        form.append('targetUrl', tabUrl || '');
        if (fileArrayBuffer && fileName) {
          form.append('file', new Blob([fileArrayBuffer]), fileName);
        }
        const res = await fetch(apiUrl('/api/executions/popup-run'), { method: 'POST', body: form });
        const text = await res.text();
        if (!res.ok) {
          let err = text;
          try {
            const j = JSON.parse(text);
            err = j.error || text;
          } catch (_) {}
          sendResponse({ error: err });
          return;
        }
        const createRes = JSON.parse(text);
        if (!createRes || !createRes.id) {
          sendResponse({ error: 'Backend did not return execution id' });
          return;
        }
        const { id: executionId, code, inputRows, inputFileName } = createRes;
        const inputData = inputRows ? { rows: inputRows, fileName: inputFileName || '' } : null;
        const injectResult = await injectAndRun(tabId, code, inputData);
        const status = injectResult.error ? 'error' : 'success';
        await reportResult(
          executionId,
          status,
          injectResult.logs || [],
          injectResult.result != null ? JSON.stringify(injectResult.result) : null,
          injectResult.error || null
        );
        sendResponse({ executionId, status, error: injectResult.error || null });
      } catch (e) {
        sendResponse({ error: e.message || String(e) });
      }
    })();
    return true; // async sendResponse
  }
});
