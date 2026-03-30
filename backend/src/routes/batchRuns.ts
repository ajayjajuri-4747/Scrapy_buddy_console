/**
 * Console Pilot batch run API.
 * POST /api/batch-runs – start batch (agentId + optional file)
 * GET /api/batch-runs – list (agentId?, limit?)
 * GET /api/batch-runs/:id – get run + rows
 * POST /api/batch-runs/:id/rows/:rowIndex/result – record row result
 */

import { Router, Request, Response } from 'express';
import multer from 'multer';
import { db } from '../db';
import { resolveAgentCode } from '../uploads';
import { parseInputFile, parseInputBuffer, isAllowedInputExt, validateFilteredLinks, BATCH_ROW_STATUSES } from '../inputParser';
import type { Agent, BatchRun, BatchRunRow } from '../types';

export const batchRunsRouter = Router();

const uploadBatchInput = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
}).single('file');

/** Normalize row for response: use columnKey for Filtered links so client gets consistent key */
function rowForResponse(row: Record<string, unknown>, columnKey: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (k === columnKey) out['Filtered links'] = v;
    else out[k] = v;
  }
  return out;
}

// POST /api/batch-runs – create batch run (multipart: agentId, optional file)
batchRunsRouter.post('/', uploadBatchInput, (req: Request, res: Response) => {
  const agentId = Number(req.body?.agentId ?? req.body?.agent_id);
  if (!agentId) return res.status(400).json({ error: 'agentId is required' });
  const agent = db.prepare('SELECT * FROM agents WHERE id = ?').get(agentId) as Agent | undefined;
  if (!agent) return res.status(404).json({ error: 'Agent not found' });
  if (agent.category !== 'console_pilot') return res.status(400).json({ error: 'Only Console Pilot agents can start batch runs' });

  let rows: Record<string, unknown>[];
  let inputSummary: string;
  const createdBy = (req.body?.createdBy as string) || 'dashboard_run_now';

  if (agent.inputMode === 'saved_input' && agent.savedInputStoredPath) {
    try {
      const parsed = parseInputFile(agent.savedInputStoredPath, agent.savedInputFileName ?? undefined);
      const { valid, columnKey } = validateFilteredLinks(parsed.rows);
      if (!valid || !columnKey) return res.status(400).json({ error: 'Input file must contain a column named "Filtered links".' });
      rows = parsed.rows;
      inputSummary = `saved_input (${parsed.fileName}, ${rows.length} rows)`;
    } catch (e) {
      return res.status(400).json({ error: e instanceof Error ? e.message : 'Invalid saved input' });
    }
  } else if (agent.inputMode === 'ask_when_triggered' && req.file) {
    if (!isAllowedInputExt(req.file.originalname)) return res.status(400).json({ error: 'Input file must be .csv, .xlsx, or .xls' });
    try {
      const parsed = parseInputBuffer(req.file.buffer, req.file.originalname);
      const { valid, columnKey } = validateFilteredLinks(parsed.rows);
      if (!valid || !columnKey) return res.status(400).json({ error: 'Input file must contain a column named "Filtered links".' });
      rows = parsed.rows;
      inputSummary = `ask_when_triggered (${parsed.fileName}, ${rows.length} rows)`;
    } catch (e) {
      return res.status(400).json({ error: e instanceof Error ? e.message : 'Invalid input file' });
    }
  } else {
    return res.status(400).json({ error: 'Console Pilot requires input. Upload a file (ask_when_triggered) or use an agent with saved input.' });
  }

  const { columnKey } = validateFilteredLinks(rows);
  if (!columnKey) return res.status(400).json({ error: 'Filtered links column not found' });

  const code = resolveAgentCode(agent);
  if (!code.trim()) return res.status(400).json({ error: 'Agent has no code' });

  try {
    const runResult = db.prepare(`
      INSERT INTO batch_runs (agentId, status, totalRows, processedCount, inputSummary, createdBy)
      VALUES (?, 'running', ?, 0, ?, ?)
    `).run(agentId, rows.length, inputSummary, createdBy);
    const batchRunId = runResult.lastInsertRowid as number;

    const insertRow = db.prepare(`
      INSERT INTO batch_run_rows (batchRunId, rowIndex, url, status, rawRowJson)
      VALUES (?, ?, ?, 'pending', ?)
    `);
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const url = String(row[columnKey] ?? '').trim() || '';
      insertRow.run(batchRunId, i, url, JSON.stringify(row));
    }

    const payload = {
      batchRunId,
      agent: {
        id: agent.id,
        name: agent.name,
        code,
        executionMode: agent.executionMode ?? 'active_tab',
        minDelayMs: agent.minDelayMs ?? 1000,
        maxDelayMs: agent.maxDelayMs ?? 3000,
        scraperTimeoutMs: agent.scraperTimeoutMs != null && agent.scraperTimeoutMs >= 90000 ? agent.scraperTimeoutMs : 180000,
      },
      rows: rows.map((row, i) => ({
        rowIndex: i,
        url: String(row[columnKey] ?? '').trim(),
        ...rowForResponse(row, columnKey),
      })),
    };
    res.status(201).json(payload);
  } catch (e) {
    res.status(500).json({ error: String(e) });
  }
});

// GET /api/batch-runs – list (query: agentId?, limit?)
batchRunsRouter.get('/', (req: Request, res: Response) => {
  const agentId = req.query.agentId ? Number(req.query.agentId) : null;
  const limit = Math.min(Number(req.query.limit) || 50, 200);
  try {
    let query = 'SELECT * FROM batch_runs WHERE 1=1';
    const params: (number | number)[] = [];
    if (agentId != null) {
      query += ' AND agentId = ?';
      params.push(agentId);
    }
    query += ' ORDER BY startedAt DESC LIMIT ?';
    params.push(limit);
    const runs = db.prepare(query).all(...params) as BatchRun[];
    res.json(runs);
  } catch (e) {
    res.status(500).json({ error: String(e) });
  }
});

// GET /api/batch-runs/:id – get run + rows
batchRunsRouter.get('/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid id' });
  const run = db.prepare('SELECT * FROM batch_runs WHERE id = ?').get(id) as BatchRun | undefined;
  if (!run) return res.status(404).json({ error: 'Batch run not found' });
  const rows = db.prepare('SELECT * FROM batch_run_rows WHERE batchRunId = ? ORDER BY rowIndex ASC').all(id) as BatchRunRow[];
  res.json({ ...run, rows });
});

// POST /api/batch-runs/:id/rows/:rowIndex/result – record row result
batchRunsRouter.post('/:id/rows/:rowIndex/result', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const rowIndex = Number(req.params.rowIndex);
  if (!id || rowIndex < 0) return res.status(400).json({ error: 'Invalid id or rowIndex' });
  const {
    status,
    message,
    durationMs,
    outputPath: bodyOutputPath,
    resultData,
    finalUrlBeforeInjection,
    pageTitleBeforeInjection,
    injectionStarted,
    startedAt: bodyStartedAt,
    readyStateBeforeInjection,
    scriptStartedAt,
    scriptCompletedAt,
    fileSaved,
  } = req.body;
  if (!status || !BATCH_ROW_STATUSES.includes(status)) {
    return res.status(400).json({ error: `status must be one of: ${BATCH_ROW_STATUSES.join(', ')}` });
  }
  const run = db.prepare('SELECT * FROM batch_runs WHERE id = ?').get(id) as BatchRun | undefined;
  if (!run) return res.status(404).json({ error: 'Batch run not found' });
  if (run.status !== 'running') return res.status(400).json({ error: 'Batch run is not running' });
  if (rowIndex >= run.totalRows) return res.status(400).json({ error: 'rowIndex out of range' });

  const row = db.prepare('SELECT id FROM batch_run_rows WHERE batchRunId = ? AND rowIndex = ?').get(id, rowIndex) as { id: number } | undefined;
  if (!row) return res.status(404).json({ error: 'Row not found' });

  const now = new Date().toISOString();
  const startedAtVal = typeof bodyStartedAt === 'string' && bodyStartedAt ? bodyStartedAt : now;
  const injStarted = injectionStarted === true || injectionStarted === 1 ? 1 : injectionStarted === false || injectionStarted === 0 ? 0 : null;
  const fileSavedVal = fileSaved === true || fileSaved === 1 ? 1 : fileSaved === false || fileSaved === 0 ? 0 : null;
  const outputPathVal = bodyOutputPath != null ? String(bodyOutputPath) : null;
  try {
    db.prepare(`
      UPDATE batch_run_rows SET status = ?, message = ?, startedAt = COALESCE(startedAt, ?), finishedAt = ?, durationMs = ?, outputPath = COALESCE(?, outputPath), resultData = ?,
        finalUrlBeforeInjection = COALESCE(?, finalUrlBeforeInjection), pageTitleBeforeInjection = COALESCE(?, pageTitleBeforeInjection), injectionStarted = COALESCE(?, injectionStarted),
        readyStateBeforeInjection = COALESCE(?, readyStateBeforeInjection), scriptStartedAt = COALESCE(?, scriptStartedAt), scriptCompletedAt = COALESCE(?, scriptCompletedAt), fileSaved = COALESCE(?, fileSaved)
      WHERE batchRunId = ? AND rowIndex = ?
    `).run(
      status,
      message ?? null,
      startedAtVal,
      now,
      durationMs ?? null,
      outputPathVal,
      resultData ?? null,
      finalUrlBeforeInjection ?? null,
      pageTitleBeforeInjection ?? null,
      injStarted,
      readyStateBeforeInjection ?? null,
      scriptStartedAt ?? null,
      scriptCompletedAt ?? null,
      fileSavedVal,
      id,
      rowIndex
    );

    db.prepare('UPDATE batch_runs SET processedCount = processedCount + 1 WHERE id = ?').run(id);
    const updated = db.prepare('SELECT processedCount, totalRows FROM batch_runs WHERE id = ?').get(id) as { processedCount: number; totalRows: number };

    if (updated.processedCount >= updated.totalRows) {
      db.prepare(`
        UPDATE batch_runs SET status = 'completed', finishedAt = datetime('now') WHERE id = ?
      `).run(id);
    }

    const runRow = db.prepare('SELECT * FROM batch_run_rows WHERE batchRunId = ? AND rowIndex = ?').get(id, rowIndex) as BatchRunRow;
    res.json(runRow);
  } catch (e) {
    res.status(500).json({ error: String(e) });
  }
});
