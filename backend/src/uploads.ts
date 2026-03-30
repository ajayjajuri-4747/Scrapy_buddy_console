/**
 * File storage for uploaded code and input files.
 * Paths: uploads/code/{agentId}_{sanitized}, uploads/input/{agentId}_{sanitized}
 */

import fs from 'fs';
import path from 'path';
import { UPLOADS_DIR } from './db';

const CODE_DIR = path.join(UPLOADS_DIR, 'code');
const INPUT_DIR = path.join(UPLOADS_DIR, 'input');

const MAX_FILENAME_LENGTH = 100;

export function sanitizeFilename(name: string): string {
  const base = path.basename(name).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, MAX_FILENAME_LENGTH);
  return base || 'file';
}

export function getCodePath(agentId: number, originalName: string): string {
  return path.join(CODE_DIR, `${agentId}_${sanitizeFilename(originalName)}`);
}

export function getInputPath(agentId: number, originalName: string): string {
  return path.join(INPUT_DIR, `${agentId}_${sanitizeFilename(originalName)}`);
}

export function getStoredPathRelative(dir: 'code' | 'input', agentId: number, originalName: string): string {
  return path.join(dir, `${agentId}_${sanitizeFilename(originalName)}`).replace(/\\/g, '/');
}

/** Read file content as string (for code). */
export function readCodeFile(storedPath: string): string {
  const full = path.isAbsolute(storedPath) ? storedPath : path.join(UPLOADS_DIR, storedPath);
  if (!fs.existsSync(full)) throw new Error('Code file not found');
  return fs.readFileSync(full, 'utf8');
}

/** Delete file by full path or relative path under uploads. */
export function deleteStoredFile(storedPath: string): void {
  const full = path.isAbsolute(storedPath) ? storedPath : path.join(UPLOADS_DIR, storedPath);
  if (fs.existsSync(full)) fs.unlinkSync(full);
}

/**
 * Resolve agent code: inline or read from uploaded file.
 * Agent shape: { codeSourceType, code, uploadedCodeStoredPath? }
 */
export function resolveAgentCode(agent: {
  codeSourceType: string;
  code?: string | null;
  uploadedCodeStoredPath?: string | null;
}): string {
  if (agent.codeSourceType === 'uploaded_file' && agent.uploadedCodeStoredPath) {
    try {
      return readCodeFile(agent.uploadedCodeStoredPath);
    } catch {
      return agent.code ?? '';
    }
  }
  return agent.code ?? '';
}
