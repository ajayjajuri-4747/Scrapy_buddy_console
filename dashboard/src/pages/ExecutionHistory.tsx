import { useEffect, useState } from 'react';
import { getExecutions, type ExecutionLog } from '../api';

export default function ExecutionHistory() {
  const [logs, setLogs] = useState<ExecutionLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<(ExecutionLog & { logsArray?: string[] }) | null>(null);

  useEffect(() => {
    load();
  }, []);

  async function load() {
    setLoading(true);
    try {
      const list = await getExecutions(undefined, 80);
      setLogs(list);
    } finally {
      setLoading(false);
    }
  }

  const logsParsed = logs.map((l) => ({
    ...l,
    logsArray: l.logs ? (() => { try { return JSON.parse(l.logs) as string[]; } catch { return []; } })() : [] as string[],
  }));

  if (loading) return <p style={{ color: 'var(--text-muted)' }}>Loading execution history…</p>;

  return (
    <div>
      <h1 className="page-title">Execution History</h1>
      <p className="page-subtitle">
        Category and runtime indicate where each run executed. Page agents run in the extension.
      </p>
      <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 420px', minWidth: 0 }}>
          <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {logsParsed.map((log) => (
              <li
                key={log.id}
                onClick={() => setSelected(log)}
                className={`list-item ${selected?.id === log.id ? 'selected' : ''}`}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
                  <strong style={{ color: 'var(--text-strong)' }}>{log.scriptName ?? `Agent #${log.scriptId}`}</strong>
                  <span className={`badge badge-${statusBadge(log.status)}`}>{log.status}</span>
                  {log.agentCategory && (
                    <span className="badge badge-muted">{formatCategory(log.agentCategory)}</span>
                  )}
                  {log.runtime && (
                    <span className="badge badge-muted">{formatRuntime(log.runtime)}</span>
                  )}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  {new Date(log.startedAt).toLocaleString()}
                  {log.targetUrl && ` · ${truncateUrl(log.targetUrl, 45)}`}
                </div>
              </li>
            ))}
          </ul>
        </div>
        <div style={{ flex: '1 1 320px', minWidth: 280 }}>
          {selected ? (
            <div className="detail-panel">
              <h3 style={{ margin: '0 0 0.75rem', fontSize: 16, color: 'var(--text-strong)' }}>{selected.scriptName} · {selected.status}</h3>
              <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: '0 0 0.5rem' }}>
                Started: {new Date(selected.startedAt).toLocaleString()}
                {selected.finishedAt && ` · Finished: ${new Date(selected.finishedAt).toLocaleString()}`}
              </p>
              <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                <strong>Category:</strong> {formatCategory(selected.agentCategory ?? '—')}
                {' · '}
                <strong>Runtime:</strong> {formatRuntime(selected.runtime ?? '—')}
                {selected.targetTabId != null && ` · Tab ID: ${selected.targetTabId}`}
                {selected.inputSummary && ` · Input: ${selected.inputSummary}`}
              </p>
              {selected.targetUrl && (
                <p style={{ fontSize: 12, marginBottom: '0.5rem', color: 'var(--text-muted)' }}><strong>URL:</strong> {selected.targetUrl}</p>
              )}
              {selected.errorMessage && (
                <pre className="pre-block error-block" style={{ maxHeight: 200 }}>
                  {selected.errorMessage}
                </pre>
              )}
              {'logsArray' in selected && Array.isArray(selected.logsArray) && selected.logsArray.length > 0 && (
                <div style={{ marginTop: '0.75rem' }}>
                  <strong style={{ fontSize: 13, color: 'var(--text-strong)' }}>Logs</strong>
                  <pre className="pre-block" style={{ maxHeight: 200, marginTop: '0.25rem' }}>
                    {selected.logsArray.join('\n')}
                  </pre>
                </div>
              )}
              {selected.resultJson && (
                <div style={{ marginTop: '0.75rem' }}>
                  <strong style={{ fontSize: 13, color: 'var(--text-strong)' }}>Result</strong>
                  <pre className="pre-block" style={{ maxHeight: 280, marginTop: '0.25rem' }}>
                    {selected.resultJson}
                  </pre>
                </div>
              )}
            </div>
          ) : (
            <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>Select an execution to view details.</p>
          )}
        </div>
      </div>
    </div>
  );
}

function formatCategory(c: string): string {
  if (c === 'page') return 'Page';
  if (c === 'request') return 'Request';
  if (c === 'automation') return 'Automation';
  return c;
}

function formatRuntime(r: string): string {
  if (r === 'extension') return 'Extension';
  if (r === 'backend_request') return 'Backend (Request)';
  if (r === 'backend_automation') return 'Backend (Automation)';
  if (r === 'backend_node') return 'Backend (Node)';
  if (r === 'backend_playwright') return 'Backend (Playwright)';
  return r;
}

function statusBadge(s: string): string {
  switch (s) {
    case 'success': return 'success';
    case 'error': return 'error';
    case 'running': return 'warning';
    case 'pending': return 'muted';
    default: return 'muted';
  }
}

function truncateUrl(url: string, max = 50): string {
  if (url.length <= max) return url;
  return url.slice(0, max) + '…';
}
