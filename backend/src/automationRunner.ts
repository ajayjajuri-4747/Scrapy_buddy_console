/**
 * Automation Agent runtime: run user JavaScript with Playwright page/context and parsed input.
 * Script receives: page, context, rows, input_file_name, console.
 * Set `result = { ... }` to return data; use console.log/error for logs.
 */

import { chromium, type Browser } from 'playwright';

const AUTOMATION_TIMEOUT_MS = 120_000;

export interface AutomationRunResult {
  logs: string[];
  resultJson: string | null;
  errorMessage: string | null;
  success: boolean;
}

/**
 * Run an Automation Agent: launch Playwright, inject (page, context, rows, input_file_name, console), execute user code, capture logs and result.
 */
export async function runAutomationAgent(
  code: string,
  inputRows: Record<string, unknown>[] | null,
  inputFileName: string
): Promise<AutomationRunResult> {
  const rows = inputRows ?? [];
  const input_file_name = inputFileName || '';
  const logs: string[] = [];

  const customConsole = {
    log: (...args: unknown[]) => logs.push(args.map((a) => (typeof a === 'object' && a !== null ? JSON.stringify(a) : String(a))).join(' ')),
    error: (...args: unknown[]) => logs.push('ERROR: ' + args.map(String).join(' ')),
    warn: (...args: unknown[]) => logs.push('WARN: ' + args.map(String).join(' ')),
    info: (...args: unknown[]) => logs.push(args.map(String).join(' ')),
    debug: (...args: unknown[]) => logs.push(args.map(String).join(' ')),
  };

  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (
    ...args: string[]
  ) => (...args: unknown[]) => Promise<unknown>;
  const fn = new AsyncFunction(
    'page',
    'context',
    'rows',
    'input_file_name',
    'console',
    `
    let result;
    ${code}
    return result;
  `
  );

  const browserRef: { current: Browser | null } = { current: null };

  const run = async (): Promise<AutomationRunResult> => {
    const browser = await chromium.launch({ headless: true });
    browserRef.current = browser;
    try {
      const context = await browser.newContext();
      context.setDefaultTimeout(AUTOMATION_TIMEOUT_MS);
      const page = await context.newPage();

      const result = await fn(page, context, rows, input_file_name, customConsole);
      const resultJson =
        result !== undefined && result !== null ? JSON.stringify(result, (_, v) => (typeof v === 'bigint' ? String(v) : v)) : null;
      return { logs, resultJson, errorMessage: null, success: true };
    } finally {
      await browser.close();
      browserRef.current = null;
    }
  };

  const timeoutPromise = new Promise<AutomationRunResult>((_, reject) =>
    setTimeout(() => reject(new Error(`Automation timed out after ${AUTOMATION_TIMEOUT_MS / 1000}s`)), AUTOMATION_TIMEOUT_MS)
  );

  try {
    return await Promise.race([run(), timeoutPromise]);
  } catch (e) {
    const b = browserRef.current;
    if (b) {
      try {
        await b.close();
      } catch (_) {}
      browserRef.current = null;
    }
    const message = e instanceof Error ? e.message : String(e);
    return { logs, resultJson: null, errorMessage: message, success: false };
  }
}
