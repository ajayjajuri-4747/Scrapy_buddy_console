/**
 * Request Agent runtime: execute Python scripts with optional CSV/Excel input.
 * Input contract: JSON file at argv[1] with { rows, fileName }. Script gets `rows` and `input_file_name`.
 * Result: script can set `result`; we write it to RESULT_FILE and read back.
 */

import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import os from 'os';

const PYTHON_TIMEOUT_MS = 120_000;
const RUNNER_TEMP_PREFIX = 'scrapy_buddy_request_';

export interface RequestRunResult {
  logs: string[];
  resultJson: string | null;
  errorMessage: string | null;
  success: boolean;
}

/**
 * Run a Request Agent: write temp script + input JSON, spawn Python, capture output, cleanup.
 */
export function runRequestAgent(
  code: string,
  inputRows: Record<string, unknown>[] | null,
  inputFileName: string
): Promise<RequestRunResult> {
  const tmpDir = os.tmpdir();
  const runId = `${RUNNER_TEMP_PREFIX}${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  const scriptPath = path.join(tmpDir, `${runId}.py`);
  const inputPath = path.join(tmpDir, `${runId}_input.json`);
  const resultPath = path.join(tmpDir, `${runId}_result.json`);

  const preamble = `
import sys, json, os
rows = []
input_file_name = ""
_input_path = sys.argv[1] if len(sys.argv) > 1 else None
if _input_path and os.path.exists(_input_path):
    with open(_input_path, encoding="utf-8") as f:
        _d = json.load(f)
    rows = _d.get("rows", [])
    input_file_name = _d.get("fileName", "")

`;
  const footer = `

_result_file = os.environ.get("RESULT_FILE")
if _result_file and "result" in dir():
    try:
        with open(_result_file, "w", encoding="utf-8") as f:
            json.dump(result, f, default=str)
    except Exception as e:
        print("__RESULT_ERROR__", str(e), file=sys.stderr)
`;

  const fullScript = preamble + code + footer;

  try {
    fs.writeFileSync(scriptPath, fullScript, 'utf8');
  } catch (e) {
    return Promise.resolve({
      logs: [],
      resultJson: null,
      errorMessage: `Failed to write script: ${e instanceof Error ? e.message : String(e)}`,
      success: false,
    });
  }

  const hasInput = inputRows != null && inputRows.length >= 0;
  if (hasInput) {
    try {
      fs.writeFileSync(inputPath, JSON.stringify({ rows: inputRows, fileName: inputFileName || '' }), 'utf8');
    } catch (e) {
      try { fs.unlinkSync(scriptPath); } catch {}
      return Promise.resolve({
        logs: [],
        resultJson: null,
        errorMessage: `Failed to write input: ${e instanceof Error ? e.message : String(e)}`,
        success: false,
      });
    }
  }

  return new Promise((resolve) => {
    const args = hasInput ? [scriptPath, inputPath] : [scriptPath];
    const pythonCmd = process.platform === 'win32' ? 'python' : 'python3';
    const child = spawn(pythonCmd, args, {
      cwd: tmpDir,
      env: { ...process.env, RESULT_FILE: resultPath },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (d) => { stdout += d.toString(); });
    child.stderr?.on('data', (d) => { stderr += d.toString(); });

    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      cleanup();
      resolve({
        logs: stdout.split('\n').filter(Boolean),
        resultJson: null,
        errorMessage: `Script timed out after ${PYTHON_TIMEOUT_MS / 1000}s. ${stderr ? `Stderr: ${stderr}` : ''}`,
        success: false,
      });
    }, PYTHON_TIMEOUT_MS);

    function cleanup() {
      clearTimeout(timeout);
      try { fs.unlinkSync(scriptPath); } catch {}
      try { if (hasInput) fs.unlinkSync(inputPath); } catch {}
    }

    child.on('close', (code) => {
      cleanup();
      const logs = stdout.split('\n').filter(Boolean);
      let resultJson: string | null = null;
      try {
        if (fs.existsSync(resultPath)) {
          resultJson = fs.readFileSync(resultPath, 'utf8');
          try { fs.unlinkSync(resultPath); } catch {}
        }
      } catch (_) {}

      const success = code === 0;
      resolve({
        logs,
        resultJson,
        errorMessage: success ? null : (stderr || `Exit code ${code}`),
        success,
      });
    });

    child.on('error', (err) => {
      cleanup();
      try { if (fs.existsSync(resultPath)) fs.unlinkSync(resultPath); } catch {}
      resolve({
        logs: [],
        resultJson: null,
        errorMessage: `Failed to start Python: ${err.message}. Is Python installed?`,
        success: false,
      });
    });
  });
}
