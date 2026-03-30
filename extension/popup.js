/**
 * Scrapy Buddy popup.
 * Two views: Page Agents (run on this tab) and Console Pilot (start batch, run row-by-row in background).
 */

const API_BASE = 'http://localhost:4000';

let currentTab = null;
let agents = [];
/** 'page' | 'console_pilot' */
let currentView = 'page';
/** When false: show only matching Page Agents. When true: show all Page Agents. */
let showAllPageAgents = false;
let progressPollTimer = null;

function getHostname(url) {
  if (!url) return '';
  try {
    const u = new URL(url);
    return u.hostname || url;
  } catch (_) {
    return url;
  }
}

function urlMatchesPatterns(url, urlPatternsStr) {
  if (!url) return false;
  let patterns = [];
  try {
    patterns = JSON.parse(urlPatternsStr || '[]');
  } catch (_) {
    return false;
  }
  if (!Array.isArray(patterns) || patterns.length === 0) return true;
  return patterns.some((p) => {
    if (p === '*' || p === '*://*/*') return true;
    const prefix = p.replace(/\*+$/, '');
    return url === p || url.startsWith(prefix);
  });
}

/** All agents with category === 'page'. */
function getAllPageAgents() {
  return agents.filter((a) => (a.category || 'page') === 'page');
}

/** Page Agents whose URL patterns match the current tab. */
function getMatchingAgents() {
  const pageAgents = getAllPageAgents();
  const url = currentTab ? currentTab.url : '';
  return pageAgents.filter((a) => urlMatchesPatterns(url, a.urlPatterns));
}

/** Agents to display for Page view: matching only, or all (matching first). */
function getPageAgentsToShow() {
  const matching = getMatchingAgents();
  const all = getAllPageAgents();
  if (showAllPageAgents) {
    const matchingIds = new Set(matching.map((a) => a.id));
    const others = all.filter((a) => !matchingIds.has(a.id));
    return [...matching, ...others];
  }
  return matching;
}

/** Console Pilot agents only. */
function getConsolePilotAgents() {
  return agents.filter((a) => (a.category || '') === 'console_pilot');
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function setFeedback(type, text) {
  const el = document.getElementById('feedback');
  el.className = 'feedback ' + type;
  el.textContent = text || '';
  el.style.display = text ? 'block' : 'none';
}

function setViewTabs(view) {
  document.getElementById('tab-page').classList.toggle('active', view === 'page');
  document.getElementById('tab-console-pilot').classList.toggle('active', view === 'console_pilot');
}

function showProgressSection(show) {
  const section = document.getElementById('progress-section');
  section.style.display = show ? 'block' : 'none';
}

function updateProgressUI(data) {
  const section = document.getElementById('progress-section');
  const textEl = document.getElementById('progress-text');
  if (!data || !data.running) {
    if (data && data.completed && data.message) {
      section.style.display = 'block';
      textEl.textContent = data.message;
      textEl.className = 'progress-text progress-complete';
    } else {
      section.style.display = 'none';
    }
    return;
  }
  section.style.display = 'block';
  textEl.className = 'progress-text';
  const parts = [];
  if (data.agentName) parts.push(data.agentName);
  if (data.totalRows != null && data.currentRowIndex != null) {
    parts.push(`Row ${data.currentRowIndex + 1} of ${data.totalRows}`);
  }
  if (data.currentStage) parts.push(data.currentStage);
  else if (data.currentUrl) parts.push(getHostname(data.currentUrl) || data.currentUrl);
  if (data.currentStatus) parts.push(data.currentStatus);
  textEl.textContent = parts.join(' · ') || 'Running…';
}

async function pollBatchProgress() {
  try {
    const res = await chrome.runtime.sendMessage({ type: 'GET_BATCH_PROGRESS' });
    updateProgressUI(res);
    if (res && res.running) {
      progressPollTimer = setTimeout(pollBatchProgress, 2000);
    } else {
      progressPollTimer = null;
    }
  } catch (_) {
    progressPollTimer = null;
  }
}

function startProgressPolling() {
  if (progressPollTimer) clearTimeout(progressPollTimer);
  pollBatchProgress();
}

function renderAgents() {
  const list = document.getElementById('agent-list');
  const emptyMsg = document.getElementById('empty-msg');
  const sectionTitle = document.getElementById('section-title');

  if (currentView === 'console_pilot') {
    sectionTitle.textContent = 'Console Pilot agents';
    document.getElementById('toggle-view').style.display = 'none';
    const consoleAgents = getConsolePilotAgents();
    if (consoleAgents.length === 0) {
      list.innerHTML = '';
      emptyMsg.textContent = 'No Console Pilot agents. Create one in the dashboard.';
      emptyMsg.style.display = 'block';
      return;
    }
    emptyMsg.style.display = 'none';
    list.innerHTML = consoleAgents
      .map(
        (a) => `
    <li data-agent-id="${a.id}" class="matching">
      <div>
        <span class="name">${escapeHtml(a.name)}</span>
        ${a.inputMode === 'ask_when_triggered' ? '<div class="needs-file">Requires file (CSV/Excel with Filtered links)</div>' : ''}
      </div>
      <button class="run-btn" data-agent-id="${a.id}">Run batch</button>
    </li>
  `
      )
      .join('');
    list.querySelectorAll('.run-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const agentId = Number(btn.dataset.agentId);
        const agent = consoleAgents.find((a) => a.id === agentId);
        if (!agent) return;
        if (agent.inputMode === 'ask_when_triggered') {
          const input = document.getElementById('input-file');
          input.dataset.agentId = String(agentId);
          input.dataset.forConsolePilot = '1';
          input.value = '';
          input.click();
        } else {
          startConsolePilotBatch(agentId, null, null);
        }
      });
    });
    startProgressPolling();
    return;
  }

  // Page Agents view
  const matching = getMatchingAgents();
  const toShow = getPageAgentsToShow();
  const allPageAgents = getAllPageAgents();

  sectionTitle.textContent = showAllPageAgents ? 'All Page Agents' : 'Matching Page Agents';
  document.getElementById('toggle-view').textContent = showAllPageAgents ? 'Show matching only' : 'Show all Page Agents';
  document.getElementById('toggle-view').style.display = allPageAgents.length === 0 ? 'none' : 'inline-block';

  if (toShow.length === 0) {
    list.innerHTML = '';
    if (!showAllPageAgents && matching.length === 0) {
      emptyMsg.textContent = 'No Page Agents match this page.';
      emptyMsg.style.display = 'block';
      if (allPageAgents.length > 0) {
        document.getElementById('toggle-view').style.display = 'inline-block';
      }
    } else {
      emptyMsg.textContent = 'No Page Agents yet. Open the dashboard to create agents.';
      emptyMsg.style.display = 'block';
    }
    return;
  }

  emptyMsg.style.display = 'none';
  const matchingIds = new Set(matching.map((a) => a.id));
  list.innerHTML = toShow
    .map(
      (a) => {
        const isMatching = matchingIds.has(a.id);
        return `
    <li data-agent-id="${a.id}" class="${isMatching ? 'matching' : 'other'}">
      <div>
        <span class="name">${escapeHtml(a.name)}</span>
        ${!isMatching ? '<div class="needs-file">Does not match this page</div>' : ''}
        ${a.inputMode === 'ask_when_triggered' ? '<div class="needs-file">Requires file (CSV/Excel)</div>' : ''}
      </div>
      <button class="run-btn" data-agent-id="${a.id}">Run</button>
    </li>
  `;
      }
    )
    .join('');

  list.querySelectorAll('.run-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const agentId = Number(btn.dataset.agentId);
      const agent = toShow.find((a) => a.id === agentId);
      if (!agent) return;
      if (agent.inputMode === 'ask_when_triggered') {
        const input = document.getElementById('input-file');
        input.dataset.agentId = String(agentId);
        input.dataset.forConsolePilot = '';
        input.value = '';
        input.click();
      } else {
        runOnThisTab(agentId, null, null);
      }
    });
  });
}

async function startConsolePilotBatch(agentId, fileArrayBuffer, fileName) {
  setFeedback('running', 'Creating batch…');
  const runBtn = document.querySelector(`.run-btn[data-agent-id="${agentId}"]`);
  if (runBtn) runBtn.disabled = true;

  try {
    const form = new FormData();
    form.append('agentId', String(agentId));
    form.append('createdBy', 'extension_popup');
    if (fileArrayBuffer && fileName) {
      form.append('file', new Blob([fileArrayBuffer]), fileName);
    }
    const res = await fetch(`${API_BASE}/api/batch-runs`, { method: 'POST', body: form });
    const text = await res.text();
    if (!res.ok) {
      let err = text;
      try {
        const j = JSON.parse(text);
        err = j.error || text;
      } catch (_) {}
      setFeedback('error', err);
      if (runBtn) runBtn.disabled = false;
      return;
    }
    const data = JSON.parse(text);
    if (!data.batchRunId || !data.agent || !data.rows) {
      setFeedback('error', 'Invalid batch response');
      if (runBtn) runBtn.disabled = false;
      return;
    }
    setFeedback('running', 'Batch created. Waiting for extension to start.');
    const result = await chrome.runtime.sendMessage({
      type: 'START_BATCH_RUN',
      batchRunId: data.batchRunId,
      agent: data.agent,
      rows: data.rows,
    });
    if (result && result.error) {
      setFeedback('error', result.error);
      if (runBtn) runBtn.disabled = false;
      return;
    }
    const n = data.rows.length;
    const started = result && result.started === true;
    setFeedback('success', started ? `Batch started. Processing row 1 of ${n}.` : `Batch started (${n} row(s)). Running in background.`);
    startProgressPolling();
  } catch (e) {
    setFeedback('error', e.message || 'Failed to start batch');
  } finally {
    if (runBtn) runBtn.disabled = false;
  }
}

document.getElementById('tab-page').addEventListener('click', () => {
  currentView = 'page';
  setViewTabs(currentView);
  renderAgents();
});

document.getElementById('tab-console-pilot').addEventListener('click', () => {
  currentView = 'console_pilot';
  setViewTabs(currentView);
  renderAgents();
});

document.getElementById('toggle-view').addEventListener('click', () => {
  showAllPageAgents = !showAllPageAgents;
  renderAgents();
});

document.getElementById('input-file').addEventListener('change', async (e) => {
  const input = e.target;
  const agentId = input.dataset.agentId ? Number(input.dataset.agentId) : null;
  const forConsolePilot = input.dataset.forConsolePilot === '1';
  const file = input.files && input.files[0];
  input.value = '';
  input.dataset.forConsolePilot = '';
  if (!agentId || !file) return;
  const arrayBuffer = await file.arrayBuffer();
  if (forConsolePilot) {
    startConsolePilotBatch(agentId, arrayBuffer, file.name);
  } else {
    runOnThisTab(agentId, arrayBuffer, file.name);
  }
});

async function runOnThisTab(scriptId, fileArrayBuffer, fileName) {
  if (!currentTab || !currentTab.id) return;

  setFeedback('running', 'Running…');
  const runBtn = document.querySelector(`.run-btn[data-agent-id="${scriptId}"]`);
  if (runBtn) runBtn.disabled = true;

  try {
    const payload = {
      type: 'RUN_ON_TAB',
      scriptId,
      tabId: currentTab.id,
      tabUrl: currentTab.url || '',
    };
    if (fileArrayBuffer && fileName) {
      payload.fileArrayBuffer = fileArrayBuffer;
      payload.fileName = fileName;
    }
    const result = await chrome.runtime.sendMessage(payload);

    if (result && result.error) {
      setFeedback('error', result.error);
    } else if (result && result.status === 'error') {
      setFeedback('error', result.error || 'Run failed');
    } else {
      setFeedback('success', 'Success');
    }
  } catch (e) {
    setFeedback('error', e.message || 'Execution failed');
  } finally {
    if (runBtn) runBtn.disabled = false;
  }
}

async function init() {
  const hostnameEl = document.getElementById('hostname');
  hostnameEl.textContent = 'Loading…';
  setViewTabs(currentView);

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) {
      hostnameEl.textContent = 'No active tab';
      document.getElementById('empty-msg').textContent = 'No active tab.';
      document.getElementById('empty-msg').style.display = 'block';
      return;
    }
    currentTab = tab;
    hostnameEl.textContent = getHostname(tab.url) || tab.url || 'No URL';

    const res = await fetch(`${API_BASE}/api/scripts`);
    if (!res.ok) throw new Error('Backend not available. Start the server (e.g. npm run start).');
    agents = await res.json();
    renderAgents();
    if (currentView === 'console_pilot') {
      startProgressPolling();
    }
  } catch (e) {
    hostnameEl.textContent = currentTab ? getHostname(currentTab.url) : 'Error';
    document.getElementById('agent-list').innerHTML = '';
    document.getElementById('empty-msg').textContent =
      'Could not load agents. Is the backend running at ' + API_BASE + '?';
    document.getElementById('empty-msg').style.display = 'block';
    setFeedback('error', e.message || 'Error');
  }
}

init();
