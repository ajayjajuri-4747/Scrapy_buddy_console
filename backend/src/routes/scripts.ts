/**
 * REST routes for agent CRUD (exposed as /api/scripts for extension compatibility).
 * Uses agents table; supports file uploads for code and input.
 */

import { Router, Request, Response } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { db } from '../db';
import { resolveAgentCode, getStoredPathRelative, deleteStoredFile } from '../uploads';
import { isAllowedInputExt, parseInputFile, validateFilteredLinks } from '../inputParser';
import { UPLOADS_DIR } from '../db';
import type { Agent } from '../types';

const router = Router();

// Use UPLOADS_DIR from db so multer writes to the same path we read from (avoids dist vs project-root mismatch)
const CODE_DIR = path.join(UPLOADS_DIR, 'code');
const INPUT_DIR = path.join(UPLOADS_DIR, 'input');

const storageCode = multer.diskStorage({
  destination: (_req: Request, _file: Express.Multer.File, cb: (err: Error | null, dest: string) => void) => cb(null, CODE_DIR),
  filename: (req: Request, file: Express.Multer.File, cb: (err: Error | null, name: string) => void) => {
    const agentId = Number(req.params.id);
    const safe = (path.basename(file.originalname) || 'file').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100);
    cb(null, `${agentId}_${safe}`);
  },
});
const storageInput = multer.diskStorage({
  destination: (_req: Request, _file: Express.Multer.File, cb: (err: Error | null, dest: string) => void) => cb(null, INPUT_DIR),
  filename: (req: Request, file: Express.Multer.File, cb: (err: Error | null, name: string) => void) => {
    const agentId = Number(req.params.id);
    const safe = (path.basename(file.originalname) || 'file').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100);
    cb(null, `${agentId}_${safe}`);
  },
});

const uploadCode = multer({ storage: storageCode, limits: { fileSize: 2 * 1024 * 1024 } }); // 2MB
const uploadInput = multer({ storage: storageInput, limits: { fileSize: 10 * 1024 * 1024 } }); // 10MB

/** Map agent row to response shape (extension expects script-like fields; include resolved code). */
function toScriptResponse(row: Agent) {
  const code = resolveAgentCode(row);
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    code,
    urlPatterns: row.urlPatterns ?? '[]',
    executionMode: row.executionMode ?? 'active_tab',
    runAt: row.runAt,
    scheduleCron: row.scheduleCron,
    enabled: row.enabled,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    category: row.category,
    codeSourceType: row.codeSourceType,
    inputMode: row.inputMode,
    uploadedCodeFileName: row.uploadedCodeFileName,
    savedInputFileName: row.savedInputFileName,
    minDelayMs: row.minDelayMs ?? null,
    maxDelayMs: row.maxDelayMs ?? null,
    scraperTimeoutMs: row.scraperTimeoutMs ?? null,
  };
}

// GET /api/scripts – list all agents (extension + dashboard)
router.get('/', (_req: Request, res: Response) => {
  try {
    const rows = db.prepare('SELECT * FROM agents ORDER BY updatedAt DESC').all() as Agent[];
    res.json(rows.map(toScriptResponse));
  } catch (e) {
    res.status(500).json({ error: String(e) });
  }
});

// GET /api/scripts/:id
router.get('/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid id' });
  const row = db.prepare('SELECT * FROM agents WHERE id = ?').get(id) as Agent | undefined;
  if (!row) return res.status(404).json({ error: 'Script not found' });
  res.json(toScriptResponse(row));
});

function validateDelays(minDelayMs: unknown, maxDelayMs: unknown): { min: number | null; max: number | null; error?: string } {
  if (minDelayMs == null && maxDelayMs == null) return { min: null, max: null };
  const min = minDelayMs != null ? Number(minDelayMs) : null;
  const max = maxDelayMs != null ? Number(maxDelayMs) : null;
  if (min != null && (Number.isNaN(min) || min < 0)) return { min: null, max: null, error: 'minDelayMs must be a non-negative number' };
  if (max != null && (Number.isNaN(max) || max < 0)) return { min: null, max: null, error: 'maxDelayMs must be a non-negative number' };
  const minVal = min ?? 0;
  const maxVal = max ?? 3000;
  if (minVal > maxVal) return { min: null, max: null, error: 'maxDelayMs must be >= minDelayMs' };
  return { min: min ?? null, max: max ?? null };
}

/** Console Pilot scraper row timeout (Promise await). Min 90s, max 30m; default 3m. */
function validateScraperTimeoutMs(v: unknown, cat: string): { val: number | null; error?: string } {
  if (cat !== 'console_pilot') return { val: null };
  if (v == null || v === '') return { val: 180_000 };
  const n = Number(v);
  if (Number.isNaN(n)) return { val: null, error: 'scraperTimeoutMs must be a number' };
  if (n < 90_000) return { val: null, error: 'scraperTimeoutMs must be at least 90000 ms (1.5 min)' };
  if (n > 1_800_000) return { val: null, error: 'scraperTimeoutMs must be at most 1800000 ms (30 min)' };
  return { val: n };
}

// POST /api/scripts – create agent (default category = page for compatibility)
router.post('/', (req: Request, res: Response) => {
  const {
    name,
    description,
    code,
    urlPatterns,
    executionMode,
    runAt,
    scheduleCron,
    enabled,
    category,
    codeSourceType,
    inputMode,
    minDelayMs,
    maxDelayMs,
    scraperTimeoutMs,
  } = req.body;
  if (!name) return res.status(400).json({ error: 'name is required' });
  const cat = category === 'request' || category === 'automation' || category === 'console_pilot' ? category : 'page';
  const codeSrc = codeSourceType === 'uploaded_file' ? 'uploaded_file' : 'inline';
  let inputMd: string = inputMode === 'saved_input' || inputMode === 'ask_when_triggered' ? inputMode : 'without_input';
  if (cat === 'console_pilot') {
    if (inputMode !== 'saved_input' && inputMode !== 'ask_when_triggered') {
      return res.status(400).json({ error: 'Console Pilot requires input mode: With Input (saved_input) or Ask for Input When Triggered (ask_when_triggered)' });
    }
    inputMd = inputMode;
  }
  const delays = validateDelays(minDelayMs, maxDelayMs);
  if (delays.error) return res.status(400).json({ error: delays.error });
  const delayMin = cat === 'console_pilot' ? (delays.min ?? 1000) : null;
  const delayMax = cat === 'console_pilot' ? (delays.max ?? 3000) : null;
  const stTimeout = validateScraperTimeoutMs(scraperTimeoutMs, cat);
  if (stTimeout.error) return res.status(400).json({ error: stTimeout.error });
  const scraperTo = cat === 'console_pilot' ? stTimeout.val : null;
  try {
    const stmt = db.prepare(`
      INSERT INTO agents (category, name, description, executionMode, urlPatterns, runAt, scheduleCron, codeSourceType, code, inputMode, minDelayMs, maxDelayMs, scraperTimeoutMs, enabled)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const result = stmt.run(
      cat,
      name,
      description ?? '',
      cat === 'page' || cat === 'console_pilot' ? (executionMode ?? 'active_tab') : null,
      cat === 'page' || cat === 'console_pilot' ? (typeof urlPatterns === 'string' ? urlPatterns : JSON.stringify(urlPatterns ?? [])) : null,
      runAt ?? 'manual',
      scheduleCron ?? null,
      codeSrc,
      code ?? '',
      inputMd,
      delayMin,
      delayMax,
      scraperTo,
      enabled !== undefined ? (enabled ? 1 : 0) : 1
    );
    const inserted = db.prepare('SELECT * FROM agents WHERE id = ?').get(result.lastInsertRowid) as Agent;
    res.status(201).json(toScriptResponse(inserted));
  } catch (e) {
    res.status(500).json({ error: String(e) });
  }
});

// PUT /api/scripts/:id
router.put('/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid id' });
  const existing = db.prepare('SELECT * FROM agents WHERE id = ?').get(id) as Agent | undefined;
  if (!existing) return res.status(404).json({ error: 'Script not found' });
  const {
    name,
    description,
    code,
    urlPatterns,
    executionMode,
    runAt,
    scheduleCron,
    enabled,
    category,
    codeSourceType,
    inputMode,
    minDelayMs,
    maxDelayMs,
    scraperTimeoutMs,
  } = req.body;
  if (existing.category === 'console_pilot' && inputMode === 'without_input') {
    return res.status(400).json({ error: 'Console Pilot cannot use Without Input. Use saved_input or ask_when_triggered.' });
  }
  const delays = validateDelays(minDelayMs, maxDelayMs);
  if (delays.error) return res.status(400).json({ error: delays.error });
  const hasDelays = minDelayMs !== undefined || maxDelayMs !== undefined;
  const updateMin = hasDelays ? (delays.min ?? existing.minDelayMs ?? 1000) : undefined;
  const updateMax = hasDelays ? (delays.max ?? existing.maxDelayMs ?? 3000) : undefined;
  let updateScraperTimeout: number | undefined;
  if (existing.category === 'console_pilot' && scraperTimeoutMs !== undefined) {
    const st = validateScraperTimeoutMs(scraperTimeoutMs, 'console_pilot');
    if (st.error) return res.status(400).json({ error: st.error });
    updateScraperTimeout = st.val ?? undefined;
  }
  try {
    db.prepare(`
      UPDATE agents SET
        name = COALESCE(?, name),
        description = COALESCE(?, description),
        code = COALESCE(?, code),
        urlPatterns = CASE WHEN category IN ('page', 'console_pilot') THEN COALESCE(?, urlPatterns) ELSE urlPatterns END,
        executionMode = CASE WHEN category IN ('page', 'console_pilot') THEN COALESCE(?, executionMode) ELSE executionMode END,
        runAt = COALESCE(?, runAt),
        scheduleCron = ?,
        enabled = COALESCE(?, enabled),
        codeSourceType = COALESCE(?, codeSourceType),
        inputMode = COALESCE(?, inputMode),
        minDelayMs = CASE WHEN ? IS NOT NULL THEN ? ELSE minDelayMs END,
        maxDelayMs = CASE WHEN ? IS NOT NULL THEN ? ELSE maxDelayMs END,
        scraperTimeoutMs = CASE WHEN ? IS NOT NULL THEN ? ELSE scraperTimeoutMs END,
        updatedAt = datetime('now')
      WHERE id = ?
    `).run(
      name,
      description,
      code,
      existing.category === 'page' || existing.category === 'console_pilot' ? (urlPatterns !== undefined ? (typeof urlPatterns === 'string' ? urlPatterns : JSON.stringify(urlPatterns)) : undefined) : undefined,
      existing.category === 'page' || existing.category === 'console_pilot' ? executionMode : undefined,
      runAt,
      scheduleCron ?? null,
      enabled !== undefined ? (enabled ? 1 : 0) : undefined,
      codeSourceType,
      inputMode,
      updateMin ?? null,
      updateMin ?? null,
      updateMax ?? null,
      updateMax ?? null,
      updateScraperTimeout ?? null,
      updateScraperTimeout ?? null,
      id
    );
    const updated = db.prepare('SELECT * FROM agents WHERE id = ?').get(id) as Agent;
    res.json(toScriptResponse(updated));
  } catch (e) {
    res.status(500).json({ error: String(e) });
  }
});

// DELETE /api/scripts/:id
router.delete('/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid id' });
  const row = db.prepare('SELECT uploadedCodeStoredPath, savedInputStoredPath FROM agents WHERE id = ?').get(id) as { uploadedCodeStoredPath: string | null; savedInputStoredPath: string | null } | undefined;
  if (row) {
    if (row.uploadedCodeStoredPath) deleteStoredFile(row.uploadedCodeStoredPath);
    if (row.savedInputStoredPath) deleteStoredFile(row.savedInputStoredPath);
  }
  const result = db.prepare('DELETE FROM agents WHERE id = ?').run(id);
  if (result.changes === 0) return res.status(404).json({ error: 'Script not found' });
  res.status(204).send();
});

// POST /api/scripts/:id/code-file – upload code file
router.post('/:id/code-file', uploadCode.single('file'), (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid id' });
  const file = req.file;
  if (!file) return res.status(400).json({ error: 'No file uploaded' });
  const agent = db.prepare('SELECT * FROM agents WHERE id = ?').get(id) as Agent | undefined;
  if (!agent) return res.status(404).json({ error: 'Script not found' });
  const rel = getStoredPathRelative('code', id, file.originalname);
  if (agent.uploadedCodeStoredPath) deleteStoredFile(agent.uploadedCodeStoredPath);
  db.prepare(`
    UPDATE agents SET uploadedCodeFileName = ?, uploadedCodeStoredPath = ?, codeSourceType = 'uploaded_file', updatedAt = datetime('now') WHERE id = ?
  `).run(file.originalname, rel, id);
  const updated = db.prepare('SELECT * FROM agents WHERE id = ?').get(id) as Agent;
  res.json(toScriptResponse(updated));
});

// DELETE /api/scripts/:id/code-file
router.delete('/:id/code-file', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid id' });
  const agent = db.prepare('SELECT * FROM agents WHERE id = ?').get(id) as Agent | undefined;
  if (!agent) return res.status(404).json({ error: 'Script not found' });
  if (agent.uploadedCodeStoredPath) deleteStoredFile(agent.uploadedCodeStoredPath);
  db.prepare(`
    UPDATE agents SET uploadedCodeFileName = NULL, uploadedCodeStoredPath = NULL, codeSourceType = 'inline', updatedAt = datetime('now') WHERE id = ?
  `).run(id);
  const updated = db.prepare('SELECT * FROM agents WHERE id = ?').get(id) as Agent;
  res.json(toScriptResponse(updated));
});

// POST /api/scripts/:id/input-file – upload saved input (CSV/Excel)
router.post('/:id/input-file', uploadInput.single('file'), (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid id' });
  const file = req.file;
  if (!file) return res.status(400).json({ error: 'No file uploaded' });
  if (!isAllowedInputExt(file.originalname)) return res.status(400).json({ error: 'Only .csv, .xlsx, .xls are allowed' });
  const agent = db.prepare('SELECT * FROM agents WHERE id = ?').get(id) as Agent | undefined;
  if (!agent) return res.status(404).json({ error: 'Script not found' });
  if (agent.savedInputStoredPath) deleteStoredFile(agent.savedInputStoredPath);
  const rel = getStoredPathRelative('input', id, file.originalname);
  const fullPath = path.join(UPLOADS_DIR, rel);
  if (agent.category === 'console_pilot') {
    try {
      const parsed = parseInputFile(rel, file.originalname);
      const { valid } = validateFilteredLinks(parsed.rows);
      if (!valid) {
        try { fs.unlinkSync(fullPath); } catch (_) {}
        return res.status(400).json({ error: 'Console Pilot input must contain a column named "Filtered links".' });
      }
    } catch (e) {
      try { fs.unlinkSync(fullPath); } catch (_) {}
      return res.status(400).json({ error: e instanceof Error ? e.message : 'Invalid input file' });
    }
  }
  db.prepare(`
    UPDATE agents SET savedInputFileName = ?, savedInputStoredPath = ?, savedInputMimeType = ?, inputMode = 'saved_input', updatedAt = datetime('now') WHERE id = ?
  `).run(file.originalname, rel, file.mimetype || null, id);
  const updated = db.prepare('SELECT * FROM agents WHERE id = ?').get(id) as Agent;
  res.json(toScriptResponse(updated));
});

// DELETE /api/scripts/:id/input-file
router.delete('/:id/input-file', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid id' });
  const agent = db.prepare('SELECT * FROM agents WHERE id = ?').get(id) as Agent | undefined;
  if (!agent) return res.status(404).json({ error: 'Script not found' });
  if (agent.savedInputStoredPath) deleteStoredFile(agent.savedInputStoredPath);
  const fallbackInputMode = agent.category === 'console_pilot' ? 'ask_when_triggered' : 'without_input';
  db.prepare(`
    UPDATE agents SET savedInputFileName = NULL, savedInputStoredPath = NULL, savedInputMimeType = NULL, inputMode = ?, updatedAt = datetime('now') WHERE id = ?
  `).run(fallbackInputMode, id);
  const updated = db.prepare('SELECT * FROM agents WHERE id = ?').get(id) as Agent;
  res.json(toScriptResponse(updated));
});

export const scriptsRouter = router;
