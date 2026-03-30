/**
 * Shared types for agents and execution logs (V2).
 */

export type AgentCategory = 'page' | 'request' | 'automation' | 'console_pilot';
export type ExecutionMode = 'active_tab' | 'specific_tab' | 'open_and_run';
export type ExecutionSource = 'dashboard_run_now' | 'popup_run_now' | 'scheduled';
export type RunAt = 'manual' | 'scheduled';
export type ExecutionStatus = 'pending' | 'running' | 'success' | 'error';
export type CodeSourceType = 'inline' | 'uploaded_file';
export type InputMode = 'without_input' | 'saved_input' | 'ask_when_triggered';

export interface Agent {
  id: number;
  category: AgentCategory;
  name: string;
  description: string;
  executionMode: string | null;
  urlPatterns: string | null;
  runAt: RunAt;
  scheduleCron: string | null;
  codeSourceType: CodeSourceType;
  code: string;
  uploadedCodeFileName: string | null;
  uploadedCodeStoredPath: string | null;
  inputMode: InputMode;
  savedInputFileName: string | null;
  savedInputStoredPath: string | null;
  savedInputMimeType: string | null;
  scriptLanguage: string | null;
  /** Console Pilot: min delay between rows (ms). */
  minDelayMs: number | null;
  /** Console Pilot: max delay between rows (ms). */
  maxDelayMs: number | null;
  /** Console Pilot: max time to wait for scraper Promise (ms). Default 180000; min 90000. */
  scraperTimeoutMs?: number | null;
  enabled: number;
  createdAt: string;
  updatedAt: string;
}

/** Backward-compat: Script shape for API responses (subset of Agent, page agents) */
export type Script = Pick<Agent, 'id' | 'name' | 'description' | 'code' | 'urlPatterns' | 'executionMode' | 'runAt' | 'scheduleCron' | 'enabled' | 'createdAt' | 'updatedAt'> & {
  urlPatterns: string;
  executionMode: string;
};

export interface ExecutionLog {
  id: number;
  scriptId: number;
  startedAt: string;
  finishedAt: string | null;
  status: ExecutionStatus;
  executionSource: ExecutionSource | null;
  executionMode: ExecutionMode | null;
  targetTabId: number | null;
  targetUrl: string | null;
  logs: string | null;
  resultJson: string | null;
  errorMessage: string | null;
  agentCategory: string | null;
  runtime: string | null;
  inputSummary: string | null;
}

export interface PendingExecution {
  id: number;
  scriptId: number;
  scriptName: string;
  code: string;
  executionMode: string;
  targetUrl: string | null;
  createdAt: string;
}

export interface ParsedInput {
  rows: Record<string, unknown>[];
  fileName: string;
  mimeType?: string;
}

/** Console Pilot: required column name (case-insensitive). */
export const CONSOLE_PILOT_FILTERED_LINKS_COLUMN = 'Filtered links';

/** Batch run status. */
export type BatchRunStatus = 'running' | 'completed' | 'failed' | 'cancelled';

/** Batch run row status (extension-level). */
export type BatchRunRowStatus =
  | 'success'
  | 'no_data'
  | 'final_url_mismatch'
  | 'review_page_not_ready'
  | 'timeout'
  | 'script_runtime_error'
  | 'script_error'
  | 'navigation_interrupted'
  | 'runtime_interrupted'
  | 'probe_failed'
  | 'invalid_input'
  | 'skipped'
  | 'pending';

export interface BatchRun {
  id: number;
  agentId: number;
  startedAt: string;
  finishedAt: string | null;
  status: BatchRunStatus;
  totalRows: number;
  processedCount: number;
  inputSummary: string | null;
  createdBy: string | null;
}

export interface BatchRunRow {
  id: number;
  batchRunId: number;
  rowIndex: number;
  url: string;
  status: BatchRunRowStatus;
  message: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  outputPath: string | null;
  resultData: string | null;
  rawRowJson: string | null;
  /** Console Pilot: final URL after stabilization, before injection. */
  finalUrlBeforeInjection?: string | null;
  /** Console Pilot: page title before injection. */
  pageTitleBeforeInjection?: string | null;
  /** Console Pilot: whether full scraper was injected (1) or not (0). */
  injectionStarted?: number | null;
  readyStateBeforeInjection?: string | null;
  scriptStartedAt?: string | null;
  scriptCompletedAt?: string | null;
  /** 1 if per-row review CSV was saved locally. */
  fileSaved?: number | null;
}
