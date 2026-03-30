/**
 * SQLite database setup and schema (V2).
 * - agents table (replaces scripts); category = page | request | automation
 * - execution_logs unchanged for compatibility (scriptId references agents.id)
 * - Migration: if scripts table exists, copy to agents then drop scripts
 */

import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

const DB_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = process.env.DB_PATH || path.join(DB_DIR, 'scrapy_buddy.db');
export const UPLOADS_DIR = path.join(__dirname, '..', 'uploads');

if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');

function tableExists(name: string): boolean {
  const row = db.prepare(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?"
  ).get(name);
  return !!row;
}

export function initDb(): void {
  // Create agents table (V2 schema)
  db.exec(`
    CREATE TABLE IF NOT EXISTS agents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL DEFAULT 'page',
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      executionMode TEXT,
      urlPatterns TEXT,
      runAt TEXT NOT NULL DEFAULT 'manual',
      scheduleCron TEXT,
      codeSourceType TEXT NOT NULL DEFAULT 'inline',
      code TEXT DEFAULT '',
      uploadedCodeFileName TEXT,
      uploadedCodeStoredPath TEXT,
      inputMode TEXT NOT NULL DEFAULT 'without_input',
      savedInputFileName TEXT,
      savedInputStoredPath TEXT,
      savedInputMimeType TEXT,
      scriptLanguage TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      createdAt TEXT NOT NULL DEFAULT (datetime('now')),
      updatedAt TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // One-time migration: scripts -> agents (preserve ids for execution_logs.scriptId)
  if (tableExists('scripts') && tableExists('agents')) {
    const count = db.prepare('SELECT COUNT(*) AS n FROM agents').get() as { n: number };
    if (count.n === 0) {
      db.exec(`
        INSERT INTO agents (id, category, name, description, executionMode, urlPatterns, runAt, scheduleCron, codeSourceType, code, inputMode, enabled, createdAt, updatedAt)
        SELECT id, 'page', name, description, executionMode, urlPatterns, runAt, scheduleCron, 'inline', code, 'without_input', enabled, createdAt, updatedAt FROM scripts;
      `);
      db.exec('DROP TABLE scripts');
    }
  }

  // execution_logs (no FK on scriptId to avoid legacy "scripts" reference after migration)
  db.exec(`
    CREATE TABLE IF NOT EXISTS execution_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scriptId INTEGER NOT NULL,
      startedAt TEXT NOT NULL DEFAULT (datetime('now')),
      finishedAt TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      executionSource TEXT,
      executionMode TEXT,
      targetTabId INTEGER,
      targetUrl TEXT,
      logs TEXT,
      resultJson TEXT,
      errorMessage TEXT,
      agentCategory TEXT,
      runtime TEXT,
      inputSummary TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_execution_logs_script_id ON execution_logs(scriptId);
    CREATE INDEX IF NOT EXISTS idx_execution_logs_status ON execution_logs(status);
    CREATE INDEX IF NOT EXISTS idx_execution_logs_started_at ON execution_logs(startedAt);
  `);

  // Add new columns to execution_logs if missing (for existing DBs) — before FK migration so copy has all columns
  const logCols = db.prepare("PRAGMA table_info(execution_logs)").all() as { name: string }[];
  const logNames = new Set(logCols.map((c) => c.name));
  if (!logNames.has('executionSource')) db.exec('ALTER TABLE execution_logs ADD COLUMN executionSource TEXT');
  if (!logNames.has('executionMode')) db.exec('ALTER TABLE execution_logs ADD COLUMN executionMode TEXT');
  if (!logNames.has('targetTabId')) db.exec('ALTER TABLE execution_logs ADD COLUMN targetTabId INTEGER');
  if (!logNames.has('agentCategory')) db.exec('ALTER TABLE execution_logs ADD COLUMN agentCategory TEXT');
  if (!logNames.has('runtime')) db.exec('ALTER TABLE execution_logs ADD COLUMN runtime TEXT');
  if (!logNames.has('inputSummary')) db.exec('ALTER TABLE execution_logs ADD COLUMN inputSummary TEXT');

  // Migration: if execution_logs has FK to dropped "scripts" table, recreate without FK (fixes "FOREIGN KEY constraint failed")
  const fkList = db.prepare("PRAGMA foreign_key_list(execution_logs)").all() as { table: string }[];
  const hasScriptsFk = fkList.some((fk) => fk.table === 'scripts');
  if (hasScriptsFk) {
    db.pragma('foreign_keys = OFF');
    db.exec(`
      CREATE TABLE execution_logs_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        scriptId INTEGER NOT NULL,
        startedAt TEXT NOT NULL DEFAULT (datetime('now')),
        finishedAt TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        executionSource TEXT,
        executionMode TEXT,
        targetTabId INTEGER,
        targetUrl TEXT,
        logs TEXT,
        resultJson TEXT,
        errorMessage TEXT,
        agentCategory TEXT,
        runtime TEXT,
        inputSummary TEXT
      );
      INSERT INTO execution_logs_new SELECT id, scriptId, startedAt, finishedAt, status, executionSource, executionMode, targetTabId, targetUrl, logs, resultJson, errorMessage, agentCategory, runtime, inputSummary FROM execution_logs;
      DROP TABLE execution_logs;
      ALTER TABLE execution_logs_new RENAME TO execution_logs;
    `);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_execution_logs_script_id ON execution_logs(scriptId)`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_execution_logs_status ON execution_logs(status)`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_execution_logs_started_at ON execution_logs(startedAt)`);
    db.pragma('foreign_keys = ON');
  }

  // Add Console Pilot columns to agents if missing
  const agentCols = db.prepare("PRAGMA table_info(agents)").all() as { name: string }[];
  const agentNames = new Set(agentCols.map((c) => c.name));
  if (!agentNames.has('minDelayMs')) db.exec('ALTER TABLE agents ADD COLUMN minDelayMs INTEGER');
  if (!agentNames.has('maxDelayMs')) db.exec('ALTER TABLE agents ADD COLUMN maxDelayMs INTEGER');
  if (!agentNames.has('scraperTimeoutMs')) db.exec('ALTER TABLE agents ADD COLUMN scraperTimeoutMs INTEGER');

  // Console Pilot: batch runs and rows
  db.exec(`
    CREATE TABLE IF NOT EXISTS batch_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      agentId INTEGER NOT NULL,
      startedAt TEXT NOT NULL DEFAULT (datetime('now')),
      finishedAt TEXT,
      status TEXT NOT NULL DEFAULT 'running',
      totalRows INTEGER NOT NULL,
      processedCount INTEGER NOT NULL DEFAULT 0,
      inputSummary TEXT,
      createdBy TEXT,
      FOREIGN KEY (agentId) REFERENCES agents(id)
    );
    CREATE INDEX IF NOT EXISTS idx_batch_runs_agent_id ON batch_runs(agentId);
    CREATE INDEX IF NOT EXISTS idx_batch_runs_started_at ON batch_runs(startedAt);
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS batch_run_rows (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batchRunId INTEGER NOT NULL,
      rowIndex INTEGER NOT NULL,
      url TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      message TEXT,
      startedAt TEXT,
      finishedAt TEXT,
      durationMs INTEGER,
      outputPath TEXT,
      resultData TEXT,
      rawRowJson TEXT,
      FOREIGN KEY (batchRunId) REFERENCES batch_runs(id)
    );
    CREATE INDEX IF NOT EXISTS idx_batch_run_rows_batch_run_id ON batch_run_rows(batchRunId);
  `);

  // Add Console Pilot diagnostic columns to batch_run_rows if missing
  const batchRowCols = db.prepare("PRAGMA table_info(batch_run_rows)").all() as { name: string }[];
  const batchRowNames = new Set(batchRowCols.map((c) => c.name));
  if (!batchRowNames.has('finalUrlBeforeInjection')) db.exec('ALTER TABLE batch_run_rows ADD COLUMN finalUrlBeforeInjection TEXT');
  if (!batchRowNames.has('pageTitleBeforeInjection')) db.exec('ALTER TABLE batch_run_rows ADD COLUMN pageTitleBeforeInjection TEXT');
  if (!batchRowNames.has('injectionStarted')) db.exec('ALTER TABLE batch_run_rows ADD COLUMN injectionStarted INTEGER');
  if (!batchRowNames.has('readyStateBeforeInjection')) db.exec('ALTER TABLE batch_run_rows ADD COLUMN readyStateBeforeInjection TEXT');
  if (!batchRowNames.has('scriptStartedAt')) db.exec('ALTER TABLE batch_run_rows ADD COLUMN scriptStartedAt TEXT');
  if (!batchRowNames.has('scriptCompletedAt')) db.exec('ALTER TABLE batch_run_rows ADD COLUMN scriptCompletedAt TEXT');
  if (!batchRowNames.has('fileSaved')) db.exec('ALTER TABLE batch_run_rows ADD COLUMN fileSaved INTEGER');

  // File storage directories
  const codeDir = path.join(UPLOADS_DIR, 'code');
  const inputDir = path.join(UPLOADS_DIR, 'input');
  if (!fs.existsSync(codeDir)) fs.mkdirSync(codeDir, { recursive: true });
  if (!fs.existsSync(inputDir)) fs.mkdirSync(inputDir, { recursive: true });
}
