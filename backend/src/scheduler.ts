/**
 * node-cron scheduler: at schedule time, create executions for enabled agents with runAt=scheduled.
 * Page Agents: create pending execution (extension picks up).
 * Request Agents: run in backend (Python); skip ask_when_triggered.
 * Automation Agents: run in backend (Playwright); skip ask_when_triggered.
 */

import cron from 'node-cron';
import { db } from './db';
import { resolveAgentCode } from './uploads';
import { parseInputFile } from './inputParser';
import { runRequestAgent } from './requestRunner';
import { runAutomationAgent } from './automationRunner';
import type { Agent } from './types';

export function startScheduler(): void {
  cron.schedule('* * * * *', () => {
    const now = new Date();
    const min = now.getMinutes();
    const hour = now.getHours();
    const dayOfMonth = now.getDate();
    const month = now.getMonth() + 1;
    const dayOfWeek = now.getDay();

    // Page agents: enqueue for extension
    const pageAgents = db.prepare(`
      SELECT id, scheduleCron, executionMode, urlPatterns
      FROM agents
      WHERE category = 'page' AND enabled = 1 AND runAt = 'scheduled' AND scheduleCron IS NOT NULL AND scheduleCron != ''
    `).all() as { id: number; scheduleCron: string; executionMode: string | null; urlPatterns: string | null }[];

    for (const agent of pageAgents) {
      if (!isCronMatch(agent.scheduleCron, { min, hour, dayOfMonth, month, dayOfWeek })) continue;
      let targetUrl: string | null = null;
      if (agent.executionMode === 'open_and_run' && agent.urlPatterns) {
        try {
          const urls = JSON.parse(agent.urlPatterns);
          if (Array.isArray(urls) && urls[0]) targetUrl = urls[0];
        } catch (_) {}
      }
      try {
        db.prepare(`
          INSERT INTO execution_logs (scriptId, status, executionSource, executionMode, targetUrl, agentCategory, runtime)
          VALUES (?, 'pending', 'scheduled', ?, ?, 'page', 'extension')
        `).run(agent.id, agent.executionMode ?? 'active_tab', targetUrl);
      } catch (e) {
        console.error('Scheduler: failed to enqueue page agent', agent.id, e);
      }
    }

    // Request agents: run in backend (skip ask_when_triggered)
    const requestAgents = db.prepare(`
      SELECT * FROM agents
      WHERE category = 'request' AND enabled = 1 AND runAt = 'scheduled' AND scheduleCron IS NOT NULL AND scheduleCron != ''
      AND inputMode != 'ask_when_triggered'
    `).all() as Agent[];

    for (const agent of requestAgents) {
      if (!agent.scheduleCron || !isCronMatch(agent.scheduleCron, { min, hour, dayOfMonth, month, dayOfWeek })) continue;
      let inputRows: Record<string, unknown>[] | null = null;
      let inputFileName = '';
      let inputSummary = 'without_input';
      if (agent.inputMode === 'saved_input' && agent.savedInputStoredPath) {
        try {
          const parsed = parseInputFile(agent.savedInputStoredPath, agent.savedInputFileName ?? undefined);
          inputRows = parsed.rows;
          inputFileName = parsed.fileName;
          inputSummary = `saved_input (${parsed.fileName})`;
        } catch (e) {
          console.error('Scheduler: request agent saved input parse failed', agent.id, e);
          continue;
        }
      }
      const code = resolveAgentCode(agent);
      if (!code.trim()) continue;
      try {
        const result = db.prepare(`
          INSERT INTO execution_logs (scriptId, status, executionSource, executionMode, targetTabId, targetUrl, agentCategory, runtime, inputSummary)
          VALUES (?, 'running', 'scheduled', NULL, NULL, NULL, 'request', 'backend_request', ?)
        `).run(agent.id, inputSummary);
        const executionId = result.lastInsertRowid as number;
        runRequestAgent(code, inputRows, inputFileName).then((runResult) => {
          const status = runResult.success ? 'success' : 'error';
          db.prepare(`
            UPDATE execution_logs SET status = ?, finishedAt = datetime('now'), logs = ?, resultJson = ?, errorMessage = ?
            WHERE id = ?
          `).run(
            status,
            runResult.logs.length ? JSON.stringify(runResult.logs) : null,
            runResult.resultJson,
            runResult.success ? null : runResult.errorMessage,
            executionId
          );
        }).catch((e) => {
          db.prepare(`
            UPDATE execution_logs SET status = 'error', finishedAt = datetime('now'), errorMessage = ?
            WHERE id = ?
          `).run(String(e.message), executionId);
        });
      } catch (e) {
        console.error('Scheduler: failed to start request agent', agent.id, e);
      }
    }

    // Automation agents: run in backend (skip ask_when_triggered)
    const automationAgents = db.prepare(`
      SELECT * FROM agents
      WHERE category = 'automation' AND enabled = 1 AND runAt = 'scheduled' AND scheduleCron IS NOT NULL AND scheduleCron != ''
      AND inputMode != 'ask_when_triggered'
    `).all() as Agent[];

    for (const agent of automationAgents) {
      if (!agent.scheduleCron || !isCronMatch(agent.scheduleCron, { min, hour, dayOfMonth, month, dayOfWeek })) continue;
      let inputRows: Record<string, unknown>[] | null = null;
      let inputFileName = '';
      let inputSummary = 'without_input';
      if (agent.inputMode === 'saved_input' && agent.savedInputStoredPath) {
        try {
          const parsed = parseInputFile(agent.savedInputStoredPath, agent.savedInputFileName ?? undefined);
          inputRows = parsed.rows;
          inputFileName = parsed.fileName;
          inputSummary = `saved_input (${parsed.fileName})`;
        } catch (e) {
          console.error('Scheduler: automation agent saved input parse failed', agent.id, e);
          continue;
        }
      }
      const code = resolveAgentCode(agent);
      if (!code.trim()) continue;
      try {
        const result = db.prepare(`
          INSERT INTO execution_logs (scriptId, status, executionSource, executionMode, targetTabId, targetUrl, agentCategory, runtime, inputSummary)
          VALUES (?, 'running', 'scheduled', NULL, NULL, NULL, 'automation', 'backend_automation', ?)
        `).run(agent.id, inputSummary);
        const executionId = result.lastInsertRowid as number;
        runAutomationAgent(code, inputRows, inputFileName).then((runResult) => {
          const status = runResult.success ? 'success' : 'error';
          db.prepare(`
            UPDATE execution_logs SET status = ?, finishedAt = datetime('now'), logs = ?, resultJson = ?, errorMessage = ?
            WHERE id = ?
          `).run(
            status,
            runResult.logs.length ? JSON.stringify(runResult.logs) : null,
            runResult.resultJson,
            runResult.success ? null : runResult.errorMessage,
            executionId
          );
        }).catch((e) => {
          db.prepare(`
            UPDATE execution_logs SET status = 'error', finishedAt = datetime('now'), errorMessage = ?
            WHERE id = ?
          `).run(String(e.message), executionId);
        });
      } catch (e) {
        console.error('Scheduler: failed to start automation agent', agent.id, e);
      }
    }
  });
  console.log('Scheduler started (cron every minute).');
}

function isCronMatch(cronStr: string, now: { min: number; hour: number; dayOfMonth: number; month: number; dayOfWeek: number }): boolean {
  const parts = cronStr.trim().split(/\s+/);
  if (parts.length < 5) return false;
  const [minPart, hourPart, domPart, monthPart, dowPart] = parts;
  return matchPart(minPart, now.min, 0, 59)
    && matchPart(hourPart, now.hour, 0, 23)
    && matchPart(domPart, now.dayOfMonth, 1, 31)
    && matchPart(monthPart, now.month, 1, 12)
    && matchPart(dowPart, now.dayOfWeek, 0, 6);
}

function matchPart(part: string, value: number, low: number, high: number): boolean {
  if (part === '*') return true;
  const n = parseInt(part, 10);
  if (!Number.isNaN(n)) return n >= low && n <= high && n === value;
  return false;
}
