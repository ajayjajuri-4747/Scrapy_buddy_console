import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { getAgents, runAgentNow, runRequestAgentNow, runAutomationAgentNow, startBatchRun, deleteAgent, type Agent, type AgentCategory } from '../api';

const CATEGORY_LABELS: Record<AgentCategory, string> = {
  page: 'Page Agents',
  request: 'Request Agents',
  automation: 'Automation Agents',
  console_pilot: 'Console Pilot',
};

function categoryFromPath(pathname: string): { category: AgentCategory; basePath: string } {
  if (pathname.startsWith('/request-agents')) return { category: 'request', basePath: '/request-agents' };
  if (pathname.startsWith('/automation-agents')) return { category: 'automation', basePath: '/automation-agents' };
  if (pathname.startsWith('/console-pilot')) return { category: 'console_pilot', basePath: '/console-pilot' };
  return { category: 'page', basePath: '/page-agents' };
}

export default function AgentList() {
  const { pathname } = useLocation();
  const { category: cat, basePath } = categoryFromPath(pathname);
  const navigate = useNavigate();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);
  const [runningId, setRunningId] = useState<number | null>(null);
  const [pendingRequestAgentId, setPendingRequestAgentId] = useState<number | null>(null);
  const [pendingAutomationAgentId, setPendingAutomationAgentId] = useState<number | null>(null);
  const [pendingConsolePilotAgentId, setPendingConsolePilotAgentId] = useState<number | null>(null);
  const requestFileInputRef = useRef<HTMLInputElement>(null);
  const automationFileInputRef = useRef<HTMLInputElement>(null);
  const consolePilotFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    load();
  }, [cat]);

  async function load() {
    setLoading(true);
    try {
      const list = await getAgents();
      setAgents(list.filter((a) => (a.category ?? 'page') === cat));
    } finally {
      setLoading(false);
    }
  }

  async function handleRunNow(agent: Agent) {
    if (cat === 'page') {
      setRunningId(agent.id);
      try {
        const targetUrl =
          agent.executionMode === 'open_and_run'
            ? (JSON.parse(agent.urlPatterns || '[]')[0] as string) || undefined
            : undefined;
        await runAgentNow(agent.id, targetUrl);
        alert(
          agent.executionMode === 'active_tab'
            ? 'Execution queued. The extension will run on the active tab when it picks up the job. For a specific tab, use the extension popup.'
            : 'Execution queued. Ensure the Scrapy Buddy extension is installed and active.'
        );
      } catch (e) {
        alert(String(e));
      } finally {
        setRunningId(null);
      }
      return;
    }
    if (cat === 'request') {
      if (agent.inputMode === 'ask_when_triggered') {
        setPendingRequestAgentId(agent.id);
        requestFileInputRef.current?.click();
        return;
      }
      setRunningId(agent.id);
      try {
        const log = await runRequestAgentNow(agent.id);
        alert(log.status === 'success' ? 'Run completed. Check Execution History for details.' : `Run finished with status: ${log.status}. Check Execution History.`);
      } catch (e) {
        alert(String(e));
      } finally {
        setRunningId(null);
      }
      return;
    }
    if (cat === 'automation') {
      if (agent.inputMode === 'ask_when_triggered') {
        setPendingAutomationAgentId(agent.id);
        automationFileInputRef.current?.click();
        return;
      }
      setRunningId(agent.id);
      try {
        const log = await runAutomationAgentNow(agent.id);
        alert(log.status === 'success' ? 'Run completed. Check Execution History for details.' : `Run finished with status: ${log.status}. Check Execution History.`);
      } catch (e) {
        alert(String(e));
      } finally {
        setRunningId(null);
      }
      return;
    }
    if (cat === 'console_pilot') {
      if (agent.inputMode === 'ask_when_triggered') {
        setPendingConsolePilotAgentId(agent.id);
        consolePilotFileInputRef.current?.click();
        return;
      }
      setRunningId(agent.id);
      try {
        const res = await startBatchRun(agent.id);
        alert(`Batch created. ${res.rows.length} row(s) ready. Use the extension to run the batch.`);
      } catch (err) {
        alert(String(err));
      } finally {
        setRunningId(null);
      }
    }
  }

  async function handleRequestFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    const agentId = pendingRequestAgentId;
    e.target.value = '';
    setPendingRequestAgentId(null);
    if (!file || agentId == null) return;
    setRunningId(agentId);
    try {
      const log = await runRequestAgentNow(agentId, file);
      alert(log.status === 'success' ? 'Run completed. Check Execution History for details.' : `Run finished with status: ${log.status}. Check Execution History.`);
    } catch (err) {
      alert(String(err));
    } finally {
      setRunningId(null);
    }
  }

  async function handleAutomationFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    const agentId = pendingAutomationAgentId;
    e.target.value = '';
    setPendingAutomationAgentId(null);
    if (!file || agentId == null) return;
    setRunningId(agentId);
    try {
      const log = await runAutomationAgentNow(agentId, file);
      alert(log.status === 'success' ? 'Run completed. Check Execution History for details.' : `Run finished with status: ${log.status}. Check Execution History.`);
    } catch (err) {
      alert(String(err));
    } finally {
      setRunningId(null);
    }
  }

  async function handleConsolePilotFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    const agentId = pendingConsolePilotAgentId;
    e.target.value = '';
    setPendingConsolePilotAgentId(null);
    if (!file || agentId == null) return;
    setRunningId(agentId);
    try {
      const res = await startBatchRun(agentId, file);
      alert(`Batch created. ${res.rows.length} row(s) ready. Use the extension to run the batch.`);
    } catch (err) {
      alert(String(err));
    } finally {
      setRunningId(null);
    }
  }

  async function handleDelete(agent: Agent) {
    if (!confirm(`Delete "${agent.name}"?`)) return;
    try {
      await deleteAgent(agent.id);
      setAgents((prev) => prev.filter((a) => a.id !== agent.id));
    } catch (e) {
      alert(String(e));
    }
  }


  if (loading) {
    return <p style={{ color: 'var(--text-muted)' }}>Loading…</p>;
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
        <h1 className="page-title">{CATEGORY_LABELS[cat]}</h1>
        <Link to={`${basePath}/new`} style={{ textDecoration: 'none' }}>
          <button type="button" className="primary">Create Agent</button>
        </Link>
      </div>

      <input
        type="file"
        ref={requestFileInputRef}
        accept=".csv,.xlsx,.xls"
        style={{ display: 'none' }}
        onChange={handleRequestFileSelected}
      />
      <input
        type="file"
        ref={automationFileInputRef}
        accept=".csv,.xlsx,.xls"
        style={{ display: 'none' }}
        onChange={handleAutomationFileSelected}
      />
      <input
        type="file"
        ref={consolePilotFileInputRef}
        accept=".csv,.xlsx,.xls"
        style={{ display: 'none' }}
        onChange={handleConsolePilotFileSelected}
      />
      {agents.length === 0 ? (
        <p style={{ color: 'var(--text-muted)' }}>No agents yet. Create one to get started.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          {agents.map((a) => (
            <div key={a.id} className="card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
                    <strong style={{ fontSize: 15, color: 'var(--text-strong)' }}>{a.name}</strong>
                    <span className={`badge ${a.enabled ? 'badge-success' : 'badge-muted'}`}>
                      {a.enabled ? 'Enabled' : 'Disabled'}
                    </span>
                  </div>
                  {a.description && (
                    <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: 13 }}>{a.description}</p>
                  )}
                  <div style={{ marginTop: '0.5rem', fontSize: 12, color: 'var(--text-muted)' }}>
                    Run: {a.runAt}
                    {a.runAt === 'scheduled' && a.scheduleCron && ` (${a.scheduleCron})`}
                    {(cat === 'page' || cat === 'console_pilot') && ` · ${a.executionMode ?? 'active_tab'}`}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '0.5rem', flexShrink: 0 }}>
                  {(cat === 'page' || cat === 'request' || cat === 'automation' || cat === 'console_pilot') && (
                    <button
                      type="button"
                      className="primary"
                      onClick={() => handleRunNow(a)}
                      disabled={runningId !== null}
                    >
                      {runningId === a.id ? (cat === 'page' ? 'Queued…' : cat === 'console_pilot' ? 'Creating…' : 'Running…') : 'Run now'}
                    </button>
                  )}
                  <button type="button" onClick={() => navigate(`${basePath}/${a.id}`)}>Edit</button>
                  <button type="button" className="danger" onClick={() => handleDelete(a)}>Delete</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
