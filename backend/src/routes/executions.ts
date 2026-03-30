/**
 * REST routes for execution: trigger run, get pending (for extension), report result.
 * Uses agents table; scriptId in execution_logs references agents.id.
 * Page Agents: extension. Request Agents: POST /run-request (backend Python runtime).
 */

import { Router, Request, Response } from 'express';
import multer from 'multer';
import { db } from '../db';
import { resolveAgentCode } from '../uploads';
import { runRequestAgent } from '../requestRunner';
import { runAutomationAgent } from '../automationRunner';
import { parseInputFile, parseInputBuffer, isAllowedInputExt } from '../inputParser';
import type { Agent, ExecutionLog, PendingExecution } from '../types';

export const executionsRouter = Router();

const uploadRunRequest = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
}).single('file');

const uploadRunAutomation = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
}).single('file');

const uploadPopupRun = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
}).single('file');

// POST /api/executions – create execution (dashboard, or popup via extension)
// Body: { scriptId, targetUrl?, executionSource?, targetTabId? }
// Only Page Agents are run via extension; scriptId = agent id.
executionsRouter.post('/', (req: Request, res: Response) => {
  const { scriptId, targetUrl, executionSource, targetTabId } = req.body;
  const sid = Number(scriptId);
  if (!sid) return res.status(400).json({ error: 'scriptId is required' });
  const agent = db.prepare('SELECT * FROM agents WHERE id = ?').get(sid) as Agent | undefined;
  if (!agent) return res.status(404).json({ error: 'Script not found' });
  // Extension only runs page agents; request/automation runtimes not implemented yet
  if (agent.category !== 'page') return res.status(400).json({ error: 'Only Page Agents can be run via extension' });

  const source = executionSource === 'popup_run_now' ? 'popup_run_now' : 'dashboard_run_now';
  const isPopup = source === 'popup_run_now';
  const executionMode = isPopup ? 'specific_tab' : (agent.executionMode || 'active_tab');
  const status = isPopup ? 'running' : 'pending';
  const code = resolveAgentCode(agent);

  try {
    const stmt = db.prepare(`
      INSERT INTO execution_logs (scriptId, status, executionSource, executionMode, targetTabId, targetUrl, agentCategory, runtime)
      VALUES (?, ?, ?, ?, ?, ?, 'page', 'extension')
    `);
    const result = stmt.run(
      sid,
      status,
      source,
      executionMode,
      targetTabId != null ? Number(targetTabId) : null,
      targetUrl ?? null
    );
    const log = db.prepare('SELECT * FROM execution_logs WHERE id = ?').get(result.lastInsertRowid) as ExecutionLog;
    const payload = isPopup ? { ...log, code } : log;
    res.status(201).json(payload);
  } catch (e) {
    const msg = String(e);
    if (msg.includes('FOREIGN KEY constraint failed')) {
      return res.status(400).json({
        error: 'Agent not found or database constraint error. Please refresh the agent list and try again.',
      });
    }
    res.status(500).json({ error: msg });
  }
});

// POST /api/executions/run-request – run Request Agent in backend (sync). Multipart: agentId, optional file (for ask_when_triggered).
executionsRouter.post('/run-request', uploadRunRequest, (req: Request, res: Response) => {
  const agentId = Number(req.body?.agentId ?? req.body?.agent_id);
  if (!agentId) return res.status(400).json({ error: 'agentId is required' });
  const agent = db.prepare('SELECT * FROM agents WHERE id = ?').get(agentId) as Agent | undefined;
  if (!agent) return res.status(404).json({ error: 'Agent not found' });
  if (agent.category !== 'request') return res.status(400).json({ error: 'Only Request Agents can be run via run-request' });

  let inputRows: Record<string, unknown>[] | null = null;
  let inputFileName = '';
  let inputSummary = 'without_input';

  const inputMode = agent.inputMode || 'without_input';
  if (inputMode === 'saved_input' && agent.savedInputStoredPath) {
    try {
      const parsed = parseInputFile(agent.savedInputStoredPath, agent.savedInputFileName ?? undefined);
      inputRows = parsed.rows;
      inputFileName = parsed.fileName;
      inputSummary = `saved_input (${parsed.fileName})`;
    } catch (e) {
      return res.status(400).json({ error: `Saved input: ${e instanceof Error ? e.message : String(e)}` });
    }
  } else if (inputMode === 'ask_when_triggered' && req.file) {
    if (!isAllowedInputExt(req.file.originalname)) return res.status(400).json({ error: 'Input file must be .csv, .xlsx, or .xls' });
    try {
      const parsed = parseInputBuffer(req.file.buffer, req.file.originalname);
      inputRows = parsed.rows;
      inputFileName = parsed.fileName;
      inputSummary = `ask_when_triggered (${parsed.fileName})`;
    } catch (e) {
      return res.status(400).json({ error: `Input file: ${e instanceof Error ? e.message : String(e)}` });
    }
  } else if (inputMode === 'ask_when_triggered') {
    return res.status(400).json({ error: 'This agent requires an input file. Please select a CSV or Excel file.' });
  }

  const code = resolveAgentCode(agent);
  if (!code.trim()) return res.status(400).json({ error: 'Agent has no code (inline or uploaded).' });

  let executionId: number;
  try {
    const stmt = db.prepare(`
      INSERT INTO execution_logs (scriptId, status, executionSource, executionMode, targetTabId, targetUrl, agentCategory, runtime, inputSummary)
      VALUES (?, 'running', 'dashboard_run_now', NULL, NULL, NULL, 'request', 'backend_request', ?)
    `);
    const result = stmt.run(agentId, inputSummary);
    executionId = result.lastInsertRowid as number;
  } catch (e) {
    return res.status(500).json({ error: String(e) });
  }

  runRequestAgent(code, inputRows, inputFileName).then((runResult) => {
    const status = runResult.success ? 'success' : 'error';
    const errorMessage = runResult.success ? null : runResult.errorMessage;
    try {
      db.prepare(`
        UPDATE execution_logs SET status = ?, finishedAt = datetime('now'), logs = ?, resultJson = ?, errorMessage = ?
        WHERE id = ?
      `).run(
        status,
        runResult.logs.length ? JSON.stringify(runResult.logs) : null,
        runResult.resultJson,
        errorMessage,
        executionId
      );
    } catch (_) {}
    const log = db.prepare('SELECT * FROM execution_logs WHERE id = ?').get(executionId) as ExecutionLog;
    res.status(201).json(log);
  }).catch((e) => {
    try {
      db.prepare(`
        UPDATE execution_logs SET status = 'error', finishedAt = datetime('now'), errorMessage = ?
        WHERE id = ?
      `).run(String(e.message), executionId);
    } catch (_) {}
    const log = db.prepare('SELECT * FROM execution_logs WHERE id = ?').get(executionId) as ExecutionLog;
    res.status(500).json(log);
  });
});

// POST /api/executions/run-automation – run Automation Agent in backend (sync). Multipart: agentId, optional file (for ask_when_triggered).
executionsRouter.post('/run-automation', uploadRunAutomation, async (req: Request, res: Response) => {
  const agentId = Number(req.body?.agentId ?? req.body?.agent_id);
  if (!agentId) return res.status(400).json({ error: 'agentId is required' });
  const agent = db.prepare('SELECT * FROM agents WHERE id = ?').get(agentId) as Agent | undefined;
  if (!agent) return res.status(404).json({ error: 'Agent not found' });
  if (agent.category !== 'automation') return res.status(400).json({ error: 'Only Automation Agents can be run via run-automation' });

  let inputRows: Record<string, unknown>[] | null = null;
  let inputFileName = '';
  let inputSummary = 'without_input';

  const inputMode = agent.inputMode || 'without_input';
  if (inputMode === 'saved_input' && agent.savedInputStoredPath) {
    try {
      const parsed = parseInputFile(agent.savedInputStoredPath, agent.savedInputFileName ?? undefined);
      inputRows = parsed.rows;
      inputFileName = parsed.fileName;
      inputSummary = `saved_input (${parsed.fileName})`;
    } catch (e) {
      return res.status(400).json({ error: `Saved input: ${e instanceof Error ? e.message : String(e)}` });
    }
  } else if (inputMode === 'ask_when_triggered' && req.file) {
    if (!isAllowedInputExt(req.file.originalname)) return res.status(400).json({ error: 'Input file must be .csv, .xlsx, or .xls' });
    try {
      const parsed = parseInputBuffer(req.file.buffer, req.file.originalname);
      inputRows = parsed.rows;
      inputFileName = parsed.fileName;
      inputSummary = `ask_when_triggered (${parsed.fileName})`;
    } catch (e) {
      return res.status(400).json({ error: `Input file: ${e instanceof Error ? e.message : String(e)}` });
    }
  } else if (inputMode === 'ask_when_triggered') {
    return res.status(400).json({ error: 'This agent requires an input file. Please select a CSV or Excel file.' });
  }

  const code = resolveAgentCode(agent);
  if (!code.trim()) return res.status(400).json({ error: 'Agent has no code (inline or uploaded).' });

  let executionId: number;
  try {
    const stmt = db.prepare(`
      INSERT INTO execution_logs (scriptId, status, executionSource, executionMode, targetTabId, targetUrl, agentCategory, runtime, inputSummary)
      VALUES (?, 'running', 'dashboard_run_now', NULL, NULL, NULL, 'automation', 'backend_automation', ?)
    `);
    const result = stmt.run(agentId, inputSummary);
    executionId = result.lastInsertRowid as number;
  } catch (e) {
    return res.status(500).json({ error: String(e) });
  }

  try {
    const runResult = await runAutomationAgent(code, inputRows, inputFileName);
    const status = runResult.success ? 'success' : 'error';
    const errorMessage = runResult.success ? null : runResult.errorMessage;
    db.prepare(`
      UPDATE execution_logs SET status = ?, finishedAt = datetime('now'), logs = ?, resultJson = ?, errorMessage = ?
      WHERE id = ?
    `).run(
      status,
      runResult.logs.length ? JSON.stringify(runResult.logs) : null,
      runResult.resultJson,
      errorMessage,
      executionId
    );
    const log = db.prepare('SELECT * FROM execution_logs WHERE id = ?').get(executionId) as ExecutionLog;
    res.status(201).json(log);
  } catch (e) {
    try {
      db.prepare(`
        UPDATE execution_logs SET status = 'error', finishedAt = datetime('now'), errorMessage = ?
        WHERE id = ?
      `).run(String(e instanceof Error ? e.message : e), executionId);
    } catch (_) {}
    const log = db.prepare('SELECT * FROM execution_logs WHERE id = ?').get(executionId) as ExecutionLog;
    res.status(500).json(log);
  }
});

// POST /api/executions/popup-run – popup run with optional input file (Page Agents only). Returns code + input for injection.
executionsRouter.post('/popup-run', uploadPopupRun, (req: Request, res: Response) => {
  const agentId = Number(req.body?.agentId ?? req.body?.scriptId);
  if (!agentId) return res.status(400).json({ error: 'agentId is required' });
  const agent = db.prepare('SELECT * FROM agents WHERE id = ?').get(agentId) as Agent | undefined;
  if (!agent) return res.status(404).json({ error: 'Agent not found' });
  if (agent.category !== 'page') return res.status(400).json({ error: 'Only Page Agents can be run from the extension' });

  const targetTabId = req.body?.targetTabId != null ? Number(req.body.targetTabId) : null;
  const targetUrl = req.body?.targetUrl ?? null;

  let inputRows: Record<string, unknown>[] | null = null;
  let inputFileName = '';
  let inputSummary: string | null = null;

  if (req.file) {
    if (!isAllowedInputExt(req.file.originalname)) return res.status(400).json({ error: 'Input file must be .csv, .xlsx, or .xls' });
    try {
      const parsed = parseInputBuffer(req.file.buffer, req.file.originalname);
      inputRows = parsed.rows;
      inputFileName = parsed.fileName;
      inputSummary = `ask_when_triggered (${parsed.fileName})`;
    } catch (e) {
      return res.status(400).json({ error: `Input file: ${e instanceof Error ? e.message : String(e)}` });
    }
  }

  const code = resolveAgentCode(agent);
  if (!code.trim()) return res.status(400).json({ error: 'Agent has no code' });

  try {
    const stmt = db.prepare(`
      INSERT INTO execution_logs (scriptId, status, executionSource, executionMode, targetTabId, targetUrl, agentCategory, runtime, inputSummary)
      VALUES (?, 'running', 'popup_run_now', 'specific_tab', ?, ?, 'page', 'extension', ?)
    `);
    const result = stmt.run(agentId, targetTabId, targetUrl, inputSummary);
    const executionId = result.lastInsertRowid as number;
    res.status(201).json({
      id: executionId,
      code,
      inputRows: inputRows,
      inputFileName: inputFileName || undefined,
    });
  } catch (e) {
    const msg = String(e);
    if (msg.includes('FOREIGN KEY constraint failed')) {
      return res.status(400).json({
        error: 'Agent not found or database constraint error. Please refresh the extension and try again.',
      });
    }
    res.status(500).json({ error: msg });
  }
});

// GET /api/executions/pending – extension polls for next pending execution (Page Agents only)
executionsRouter.get('/pending', (_req: Request, res: Response) => {
  const row = db.prepare(`
    SELECT el.id, el.scriptId, el.executionSource, el.executionMode, el.targetUrl, el.startedAt AS createdAt
    FROM execution_logs el
    JOIN agents a ON a.id = el.scriptId AND a.category = 'page'
    WHERE el.status = 'pending'
    ORDER BY el.startedAt ASC
    LIMIT 1
  `).get() as { id: number; scriptId: number; executionSource: string; executionMode: string; targetUrl: string | null; createdAt: string } | undefined;
  if (!row) return res.status(204).send();
  const agent = db.prepare('SELECT * FROM agents WHERE id = ?').get(row.scriptId) as Agent | undefined;
  const code = agent ? resolveAgentCode(agent) : '';
  db.prepare("UPDATE execution_logs SET status = 'running' WHERE id = ?").run(row.id);
  res.json({
    executionId: row.id,
    scriptId: row.scriptId,
    scriptName: agent?.name ?? '',
    code,
    executionMode: row.executionMode,
    targetUrl: row.targetUrl,
    executionSource: row.executionSource ?? 'dashboard_run_now',
    createdAt: row.createdAt,
  });
});

// POST /api/executions/:id/result – extension reports result
executionsRouter.post('/:id/result', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid id' });
  const { status, logs, resultJson, errorMessage } = req.body;
  if (!['success', 'error'].includes(status)) return res.status(400).json({ error: 'status must be success or error' });
  const existing = db.prepare('SELECT id FROM execution_logs WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Execution not found' });
  try {
    db.prepare(`
      UPDATE execution_logs SET
        status = ?,
        finishedAt = datetime('now'),
        logs = ?,
        resultJson = ?,
        errorMessage = ?
      WHERE id = ?
    `).run(
      status,
      logs ? JSON.stringify(logs) : null,
      resultJson ?? null,
      errorMessage ?? null,
      id
    );
    const updated = db.prepare('SELECT * FROM execution_logs WHERE id = ?').get(id) as ExecutionLog;
    res.json(updated);
  } catch (e) {
    res.status(500).json({ error: String(e) });
  }
});

// GET /api/executions/:id
executionsRouter.get('/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid id' });
  const row = db.prepare(`
    SELECT el.*, a.name AS scriptName
    FROM execution_logs el
    LEFT JOIN agents a ON a.id = el.scriptId
    WHERE el.id = ?
  `).get(id);
  if (!row) return res.status(404).json({ error: 'Execution not found' });
  res.json(row);
});

// GET /api/executions – list (for dashboard)
executionsRouter.get('/', (req: Request, res: Response) => {
  const scriptId = req.query.scriptId ? Number(req.query.scriptId) : null;
  const limit = Math.min(Number(req.query.limit) || 50, 200);
  try {
    let query = `
      SELECT el.*, a.name AS scriptName
      FROM execution_logs el
      LEFT JOIN agents a ON a.id = el.scriptId
      WHERE 1=1
    `;
    const params: (number | number)[] = [];
    if (scriptId) {
      query += ' AND el.scriptId = ?';
      params.push(scriptId);
    }
    query += ' ORDER BY el.startedAt DESC LIMIT ?';
    params.push(limit);
    const rows = db.prepare(query).all(...params);
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: String(e) });
  }
});
