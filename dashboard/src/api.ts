/**
 * API client for Scrapy Buddy backend (via Vite proxy to localhost:4000).
 * Phase 2: Agent types and file uploads; endpoints unchanged from Phase 1.
 */

const API = '/api';

export type AgentCategory = 'page' | 'request' | 'automation' | 'console_pilot';
export type ExecutionMode = 'active_tab' | 'open_and_run' | 'open_url_from_csv_and_start';
export type RunAt = 'manual' | 'scheduled';
export type CodeSourceType = 'inline' | 'uploaded_file';
export type InputMode = 'without_input' | 'saved_input' | 'ask_when_triggered';

export interface Agent {
  id: number;
  name: string;
  description: string;
  code: string;
  urlPatterns: string;
  executionMode: ExecutionMode;
  runAt: RunAt;
  scheduleCron: string | null;
  enabled: number;
  createdAt: string;
  updatedAt: string;
  category?: AgentCategory;
  codeSourceType?: CodeSourceType;
  inputMode?: InputMode;
  uploadedCodeFileName?: string | null;
  savedInputFileName?: string | null;
  minDelayMs?: number | null;
  maxDelayMs?: number | null;
  /** Console Pilot: scraper Promise timeout (ms), min 90000, default 180000 */
  scraperTimeoutMs?: number | null;
}

export interface StartBatchRunResponse {
  batchRunId: number;
  agent: {
    id: number;
    name: string;
    code: string;
    executionMode: string;
    minDelayMs: number;
    maxDelayMs: number;
    scraperTimeoutMs: number;
  };
  rows: Array<Record<string, unknown> & { rowIndex: number; url: string }>;
}

/** @deprecated use Agent */
export type Script = Agent;

export type ExecutionSource = 'dashboard_run_now' | 'popup_run_now' | 'scheduled';
export type ExecutionModeDisplay = 'active_tab' | 'specific_tab' | 'open_and_run';

export interface ExecutionLog {
  id: number;
  scriptId: number;
  scriptName?: string;
  startedAt: string;
  finishedAt: string | null;
  status: string;
  executionSource?: ExecutionSource | null;
  executionMode?: ExecutionModeDisplay | null;
  targetTabId?: number | null;
  targetUrl: string | null;
  logs: string | null;
  resultJson: string | null;
  errorMessage: string | null;
  agentCategory?: string | null;
  runtime?: string | null;
  inputSummary?: string | null;
}

export async function getAgents(): Promise<Agent[]> {
  const r = await fetch(`${API}/scripts`);
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}

export async function getAgent(id: number): Promise<Agent> {
  const r = await fetch(`${API}/scripts/${id}`);
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}

export async function createAgent(data: Partial<Agent> & { category: AgentCategory }): Promise<Agent> {
  const r = await fetch(`${API}/scripts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}

export async function updateAgent(id: number, data: Partial<Agent>): Promise<Agent> {
  const r = await fetch(`${API}/scripts/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}

export async function deleteAgent(id: number): Promise<void> {
  const r = await fetch(`${API}/scripts/${id}`, { method: 'DELETE' });
  if (!r.ok) throw new Error(await r.text());
}

export async function uploadCodeFile(agentId: number, file: File): Promise<Agent> {
  const form = new FormData();
  form.append('file', file);
  const r = await fetch(`${API}/scripts/${agentId}/code-file`, { method: 'POST', body: form });
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}

export async function deleteCodeFile(agentId: number): Promise<Agent> {
  const r = await fetch(`${API}/scripts/${agentId}/code-file`, { method: 'DELETE' });
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}

export async function uploadInputFile(agentId: number, file: File): Promise<Agent> {
  const form = new FormData();
  form.append('file', file);
  const r = await fetch(`${API}/scripts/${agentId}/input-file`, { method: 'POST', body: form });
  if (!r.ok) {
    const text = await r.text();
    try {
      const j = JSON.parse(text) as { error?: string };
      throw new Error(j.error ?? text);
    } catch (e) {
      if (e instanceof SyntaxError) throw new Error(text);
      throw e;
    }
  }
  return r.json();
}

export async function deleteInputFile(agentId: number): Promise<Agent> {
  const r = await fetch(`${API}/scripts/${agentId}/input-file`, { method: 'DELETE' });
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}

/** Create a pending execution (extension picks up; Page Agents only). */
export async function runAgentNow(agentId: number, targetUrl?: string): Promise<ExecutionLog> {
  const r = await fetch(`${API}/executions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scriptId: agentId, targetUrl: targetUrl ?? null }),
  });
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}

/** Run Request Agent in backend (sync). Optional file for ask_when_triggered. */
export async function runRequestAgentNow(agentId: number, file?: File): Promise<ExecutionLog> {
  const form = new FormData();
  form.append('agentId', String(agentId));
  if (file) form.append('file', file);
  const r = await fetch(`${API}/executions/run-request`, { method: 'POST', body: form });
  if (!r.ok) {
    const text = await r.text();
    try {
      const j = JSON.parse(text);
      throw new Error(j.error || text);
    } catch (_) {
      throw new Error(text);
    }
  }
  return r.json();
}

/** Run Automation Agent in backend (sync). Optional file for ask_when_triggered. */
export async function runAutomationAgentNow(agentId: number, file?: File): Promise<ExecutionLog> {
  const form = new FormData();
  form.append('agentId', String(agentId));
  if (file) form.append('file', file);
  const r = await fetch(`${API}/executions/run-automation`, { method: 'POST', body: form });
  if (!r.ok) {
    const text = await r.text();
    try {
      const j = JSON.parse(text);
      throw new Error(j.error || text);
    } catch (_) {
      throw new Error(text);
    }
  }
  return r.json();
}

/** Start Console Pilot batch run. Optional file for ask_when_triggered. */
export async function startBatchRun(agentId: number, file?: File): Promise<StartBatchRunResponse> {
  const form = new FormData();
  form.append('agentId', String(agentId));
  if (file) form.append('file', file);
  const r = await fetch(`${API}/batch-runs`, { method: 'POST', body: form });
  if (!r.ok) {
    const text = await r.text();
    try {
      const j = JSON.parse(text);
      throw new Error(j.error || text);
    } catch (_) {
      throw new Error(text);
    }
  }
  return r.json();
}

export async function getExecutions(scriptId?: number, limit = 50): Promise<ExecutionLog[]> {
  const params = new URLSearchParams();
  if (scriptId) params.set('scriptId', String(scriptId));
  params.set('limit', String(limit));
  const r = await fetch(`${API}/executions?${params}`);
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}

export async function getExecution(id: number): Promise<ExecutionLog> {
  const r = await fetch(`${API}/executions/${id}`);
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}
