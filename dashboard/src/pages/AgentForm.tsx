import { useEffect, useState } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import {
  getAgent,
  createAgent,
  updateAgent,
  uploadCodeFile,
  deleteCodeFile,
  uploadInputFile,
  deleteInputFile,
  type Agent,
  type AgentCategory,
  type CodeSourceType,
  type InputMode,
} from '../api';

const CATEGORY_FROM_PATH: Record<string, AgentCategory> = {
  'page-agents': 'page',
  'request-agents': 'request',
  'automation-agents': 'automation',
  'console-pilot': 'console_pilot',
};

const INPUT_ACCEPT = '.csv,.xlsx,.xls';

export default function AgentForm() {
  const { id } = useParams<{ id?: string }>();
  const { pathname } = useLocation();
  const categoryParam = pathname.startsWith('/request-agents') ? 'request-agents'
    : pathname.startsWith('/automation-agents') ? 'automation-agents'
    : pathname.startsWith('/console-pilot') ? 'console-pilot'
    : 'page-agents';
  const category: AgentCategory = CATEGORY_FROM_PATH[categoryParam] ?? 'page';
  const navigate = useNavigate();
  const isNew = !id;
  const [agent, setAgent] = useState<Partial<Agent>>({
    name: '',
    description: '',
    code: '// Set result to return data, e.g. result = document.title;\nvar result;',
    urlPatterns: '[]',
    executionMode: 'active_tab',
    runAt: 'manual',
    scheduleCron: '',
    enabled: 1,
    codeSourceType: 'inline',
    inputMode: 'without_input',
    minDelayMs: undefined,
    maxDelayMs: undefined,
    scraperTimeoutMs: undefined,
  });
  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [pendingCodeFile, setPendingCodeFile] = useState<File | null>(null);
  const [pendingInputFile, setPendingInputFile] = useState<File | null>(null);
  const [inputUploadError, setInputUploadError] = useState<string | null>(null);

  const basePath = `/${categoryParam ?? 'page-agents'}`;
  const isConsolePilot = category === 'console_pilot';

  useEffect(() => {
    if (isNew) return;
    getAgent(Number(id))
      .then(setAgent)
      .catch((e) => alert(e))
      .finally(() => setLoading(false));
  }, [id, isNew]);

  function handleChange(field: keyof Agent, value: string | number | undefined) {
    setAgent((s) => ({ ...s, [field]: value }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setInputUploadError(null);
    if (delayError || scraperTimeoutError) return;
    setSaving(true);
    try {
      const inputModeValue = (agent.inputMode as InputMode) ?? (isConsolePilot ? 'saved_input' : 'without_input');
      const effectiveInputMode: InputMode = isConsolePilot && (inputModeValue === 'without_input' || !inputModeValue) ? 'saved_input' : inputModeValue;
      const payload = {
        ...agent,
        category: isNew ? category : undefined,
        urlPatterns:
          typeof agent.urlPatterns === 'string'
            ? agent.urlPatterns
            : JSON.stringify(agent.urlPatterns ?? []),
        enabled: agent.enabled ? 1 : 0,
        codeSourceType: (agent.codeSourceType as CodeSourceType) ?? 'inline',
        inputMode: effectiveInputMode,
        ...(isConsolePilot && {
          minDelayMs: agent.minDelayMs != null ? Number(agent.minDelayMs) : null,
          maxDelayMs: agent.maxDelayMs != null ? Number(agent.maxDelayMs) : null,
          scraperTimeoutMs:
            agent.scraperTimeoutMs != null && String(agent.scraperTimeoutMs).trim() !== ''
              ? Number(agent.scraperTimeoutMs)
              : null,
        }),
      };
      let savedId: number;
      if (isNew) {
        const created = await createAgent({ ...payload, category });
        savedId = created.id;
        if (pendingCodeFile) {
          await uploadCodeFile(savedId, pendingCodeFile);
          setPendingCodeFile(null);
        }
        if (pendingInputFile && (payload.inputMode === 'saved_input')) {
          try {
            await uploadInputFile(savedId, pendingInputFile);
            setPendingInputFile(null);
          } catch (err) {
            setInputUploadError(String(err));
            setSaving(false);
            return;
          }
        }
        navigate(`${basePath}/${savedId}`);
      } else {
        await updateAgent(Number(id), payload);
        savedId = Number(id);
        if (pendingCodeFile) {
          await uploadCodeFile(savedId, pendingCodeFile);
          setPendingCodeFile(null);
        }
        if (pendingInputFile && (payload.inputMode === 'saved_input')) {
          try {
            await uploadInputFile(savedId, pendingInputFile);
            setPendingInputFile(null);
          } catch (err) {
            setInputUploadError(String(err));
            setSaving(false);
            return;
          }
        }
        alert('Saved.');
      }
    } catch (err) {
      alert(String(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleRemoveCodeFile() {
    if (!id) {
      setPendingCodeFile(null);
      handleChange('codeSourceType', 'inline');
      return;
    }
    try {
      const updated = await deleteCodeFile(Number(id));
      setAgent((a) => ({ ...a, ...updated }));
    } catch (e) {
      alert(String(e));
    }
  }

  async function handleRemoveInputFile() {
    if (!id) {
      setPendingInputFile(null);
      return;
    }
    try {
      const updated = await deleteInputFile(Number(id));
      setAgent((a) => ({ ...a, ...updated }));
    } catch (e) {
      alert(String(e));
    }
  }

  if (loading) return <p style={{ color: 'var(--text-muted)' }}>Loading…</p>;

  const isPage = category === 'page';

  const delayError =
    isConsolePilot &&
    (agent.minDelayMs != null || agent.maxDelayMs != null) &&
    (Number(agent.minDelayMs) < 0 ||
      Number(agent.maxDelayMs) < 0 ||
      (agent.minDelayMs != null && agent.maxDelayMs != null && Number(agent.minDelayMs) > Number(agent.maxDelayMs)))
      ? 'Min delay must be ≥ 0, max delay must be ≥ min delay.'
      : null;

  const scraperTimeoutError =
    isConsolePilot &&
    agent.scraperTimeoutMs != null &&
    String(agent.scraperTimeoutMs).trim() !== '' &&
    (Number.isNaN(Number(agent.scraperTimeoutMs)) ||
      Number(agent.scraperTimeoutMs) < 90000 ||
      Number(agent.scraperTimeoutMs) > 1_800_000)
      ? 'Scraper timeout: 90000–1800000 ms (1.5 min–30 min), or leave empty for default 3 min.'
      : null;

  return (
    <div>
      <h1 className="page-title" style={{ marginBottom: '1.5rem' }}>
        {isNew ? `New ${category === 'page' ? 'Page' : category === 'request' ? 'Request' : category === 'console_pilot' ? 'Console Pilot' : 'Automation'} Agent` : 'Edit Agent'}
      </h1>

      <form onSubmit={handleSubmit} style={{ maxWidth: 720 }} className="form-panel">
        <div style={{ marginBottom: '1.25rem' }}>
          <label>Name</label>
          <input
            type="text"
            value={agent.name || ''}
            onChange={(e) => handleChange('name', e.target.value)}
            required
          />
        </div>

        <div style={{ marginBottom: '1.25rem' }}>
          <label>Description</label>
          <input
            type="text"
            value={agent.description || ''}
            onChange={(e) => handleChange('description', e.target.value)}
            placeholder="Optional"
          />
        </div>

        {(isPage || isConsolePilot) && (
          <>
            <div style={{ marginBottom: '1.25rem' }}>
              <label>Execution mode</label>
              <select
                value={agent.executionMode || 'active_tab'}
                onChange={(e) => handleChange('executionMode', e.target.value as Agent['executionMode'])}
              >
                <option value="active_tab">Active tab</option>
                {isPage && <option value="open_and_run">Open URL then run</option>}
                {isConsolePilot && <option value="open_url_from_csv_and_start">Open URL from CSV and start</option>}
              </select>
            </div>
            <div style={{ marginBottom: '1.25rem' }}>
              <label>URL patterns (JSON array, e.g. [&quot;https://example.com/*&quot;])</label>
              <input
                type="text"
                value={agent.urlPatterns || '[]'}
                onChange={(e) => handleChange('urlPatterns', e.target.value)}
                style={{ fontFamily: 'monospace' }}
              />
            </div>
          </>
        )}

        <div style={{ marginBottom: '1.25rem' }}>
          <label>Run at</label>
          <select
            value={agent.runAt || 'manual'}
            onChange={(e) => handleChange('runAt', e.target.value as Agent['runAt'])}
          >
            <option value="manual">Manual only</option>
            <option value="scheduled">Scheduled</option>
          </select>
        </div>
        {(agent.runAt === 'scheduled') && (
          <div style={{ marginBottom: '1.25rem' }}>
            <label>Cron (e.g. 0 9 * * * for 9:00 daily)</label>
            <input
              type="text"
              value={agent.scheduleCron || ''}
              onChange={(e) => handleChange('scheduleCron', e.target.value)}
              placeholder="0 9 * * *"
            />
          </div>
        )}

        <div style={{ marginBottom: '1.25rem' }}>
          <label>Code source</label>
          <select
            value={agent.codeSourceType || 'inline'}
            onChange={(e) => {
              handleChange('codeSourceType', e.target.value as CodeSourceType);
              setPendingCodeFile(null);
            }}
          >
            <option value="inline">Paste code inline</option>
            <option value="uploaded_file">Upload script file</option>
          </select>
          {(agent.codeSourceType === 'uploaded_file') && (
            <div style={{ marginTop: '0.5rem' }}>
              {(agent.uploadedCodeFileName || pendingCodeFile) ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                    {pendingCodeFile ? pendingCodeFile.name : agent.uploadedCodeFileName}
                  </span>
                  <button type="button" onClick={handleRemoveCodeFile}>Remove</button>
                  {!pendingCodeFile && (
                    <input
                      type="file"
                      accept=".js,.ts,.mjs"
                      onChange={(e) => e.target.files?.[0] && setPendingCodeFile(e.target.files[0])}
                      style={{ width: 'auto', fontSize: 12 }}
                    />
                  )}
                </div>
              ) : (
                <input
                  type="file"
                  accept=".js,.ts,.mjs"
                  onChange={(e) => e.target.files?.[0] && setPendingCodeFile(e.target.files[0])}
                  style={{ width: 'auto' }}
                />
              )}
            </div>
          )}
        </div>

        {(agent.codeSourceType === 'inline') && (
          <div style={{ marginBottom: '1.25rem' }}>
            <label>Code</label>
            <textarea
              className="code-editor"
              value={agent.code || ''}
              onChange={(e) => handleChange('code', e.target.value)}
              rows={14}
              style={{ fontFamily: 'ui-monospace, monospace', fontSize: 13 }}
            />
          </div>
        )}

        <div style={{ marginBottom: '1.25rem' }}>
          <label>Input mode</label>
          <select
            value={agent.inputMode ?? (isConsolePilot ? 'saved_input' : 'without_input')}
            onChange={(e) => {
              handleChange('inputMode', e.target.value as InputMode);
              setPendingInputFile(null);
              setInputUploadError(null);
            }}
          >
            {!isConsolePilot && <option value="without_input">Without input</option>}
            <option value="saved_input">With input (saved file)</option>
            <option value="ask_when_triggered">Ask for input when triggered</option>
          </select>
          {isConsolePilot && (
            <p style={{ margin: '0.25rem 0 0', fontSize: 12, color: 'var(--text-muted)' }}>
              Input file must contain a column named &quot;Filtered links&quot;.
            </p>
          )}
          {inputUploadError && (
            <p style={{ margin: '0.5rem 0 0', fontSize: 13, color: 'var(--error)' }}>{inputUploadError}</p>
          )}
          {(agent.inputMode === 'saved_input') && (
            <div style={{ marginTop: '0.5rem' }}>
              {(agent.savedInputFileName || pendingInputFile) ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                    {pendingInputFile ? pendingInputFile.name : agent.savedInputFileName}
                  </span>
                  <button type="button" onClick={handleRemoveInputFile}>Remove</button>
                  {!pendingInputFile && (
                    <input
                      type="file"
                      accept={INPUT_ACCEPT}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) { setPendingInputFile(f); setInputUploadError(null); }
                      }}
                      style={{ width: 'auto', fontSize: 12 }}
                    />
                  )}
                </div>
              ) : (
                <>
                  <input
                    type="file"
                    accept={INPUT_ACCEPT}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) { setPendingInputFile(f); setInputUploadError(null); }
                    }}
                    style={{ width: 'auto' }}
                  />
                  <p style={{ margin: '0.25rem 0 0', fontSize: 12, color: 'var(--text-muted)' }}>
                    CSV, XLSX, or XLS
                  </p>
                </>
              )}
            </div>
          )}
        </div>

        {isConsolePilot && (
          <>
            <div style={{ marginBottom: '1.25rem' }}>
              <label>Min delay (ms)</label>
              <input
                type="number"
                min={0}
                value={agent.minDelayMs ?? ''}
                onChange={(e) => handleChange('minDelayMs', e.target.value === '' ? undefined : Number(e.target.value))}
                placeholder="e.g. 1000"
              />
            </div>
            <div style={{ marginBottom: '1.25rem' }}>
              <label>Max delay (ms)</label>
              <input
                type="number"
                min={0}
                value={agent.maxDelayMs ?? ''}
                onChange={(e) => handleChange('maxDelayMs', e.target.value === '' ? undefined : Number(e.target.value))}
                placeholder="e.g. 3000"
              />
              {delayError && <p style={{ margin: '0.25rem 0 0', fontSize: 12, color: 'var(--error)' }}>{delayError}</p>}
            </div>
            <div style={{ marginBottom: '1.25rem' }}>
              <label>Scraper timeout (ms)</label>
              <input
                type="number"
                min={90000}
                max={1800000}
                step={1000}
                value={agent.scraperTimeoutMs ?? ''}
                onChange={(e) =>
                  handleChange('scraperTimeoutMs', e.target.value === '' ? undefined : Number(e.target.value))
                }
                placeholder="180000 (default if empty)"
              />
              <p style={{ margin: '0.25rem 0 0', fontSize: 12, color: 'var(--text-muted)' }}>
                Max time to wait for the injected script’s Promise (per row). Min 90s; default 3 min.
              </p>
              {scraperTimeoutError && (
                <p style={{ margin: '0.25rem 0 0', fontSize: 12, color: 'var(--error)' }}>{scraperTimeoutError}</p>
              )}
            </div>
          </>
        )}

        <div style={{ marginBottom: '1.5rem' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={!!agent.enabled}
              onChange={(e) => handleChange('enabled', e.target.checked ? 1 : 0)}
              style={{ width: 'auto' }}
            />
            Enabled
          </label>
        </div>

        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <button type="submit" className="primary" disabled={saving || !!delayError || !!scraperTimeoutError}>
            {saving ? 'Saving…' : 'Save'}
          </button>
          <button type="button" onClick={() => navigate(basePath)}>Cancel</button>
        </div>
      </form>
    </div>
  );
}
