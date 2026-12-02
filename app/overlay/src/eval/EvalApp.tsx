// Copilot Chat x Fabric IQ evaluation scorecard: accuracy, routing, DAX, latency, and Fabric Apps BaaS controls.
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import './eval.css';
import {
  getBaasCapabilities,
  getNotebookJobStatus,
  listNotes,
  syncSqlEndpoint,
  triggerNotebookRun,
  type NotebookJobStatus,
  type ReviewNoteRecord,
  type SqlSyncResult,
} from './baasClient';
import { configuredMode, loadLive, loadSample } from './dataSource';
import { dateTime, shortDate, targetLabel } from './format';
import { allowedSource, createLoadGate, type DataSource } from './loadState';
import { selectView, type EvalData } from './metrics';
import { Compare } from './pages/Compare';
import { Overview } from './pages/Overview';
import { Performance } from './pages/Performance';
import { Questions } from './pages/Questions';
import { Runs } from './pages/Runs';
import { useAuth } from './useAuth';

const TABS = ['Overview', 'Compare', 'Questions', 'Performance', 'Runs'] as const;
type Tab = (typeof TABS)[number];

export default function EvalApp() {
  const mode = configuredMode();
  const auth = useAuth(mode !== 'sample');
  const [source, setSource] = useState<'live' | 'sample' | null>(mode === 'sample' ? 'sample' : null);
  const [wantLive, setWantLive] = useState(false);
  const gate = useRef(createLoadGate()).current;
  const [days, setDays] = useState(30);
  const [backend, setBackend] = useState('all');
  const [target, setTarget] = useState('all');
  const [runId, setRunId] = useState('all');
  const [surface, setSurface] = useState('all');
  const [tab, setTab] = useState<Tab>('Overview');
  const [compareCandidateRunId, setCompareCandidateRunId] = useState<string | null>(null);
  const [data, setData] = useState<EvalData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [reviewNotes, setReviewNotes] = useState<ReviewNoteRecord[]>([]);
  const [syncingSql, setSyncingSql] = useState(false);
  const [sqlSyncBanner, setSqlSyncBanner] = useState<SqlSyncResult | null>(null);

  const [runModalOpen, setRunModalOpen] = useState(false);
  const [notebookName, setNotebookName] = useState('01_run_evaluation');
  const [goldenSet, setGoldenSet] = useState('contoso-smoke.yaml');
  const [workspaceIdInput, setWorkspaceIdInput] = useState(import.meta.env.VITE_FABRIC_WORKSPACE_ID ?? '');
  const [notebookIdInput, setNotebookIdInput] = useState(import.meta.env.VITE_EVAL_NOTEBOOK_ID ?? '');
  const [launchingJob, setLaunchingJob] = useState(false);
  const [pollingJob, setPollingJob] = useState(false);
  const [activeJob, setActiveJob] = useState<NotebookJobStatus | null>(null);

  const chooseSource = useCallback((next: DataSource | null) => {
    if (next && !allowedSource(mode, next)) return;
    gate.invalidate();
    setData(null);
    setError(null);
    setLoading(false);
    setSqlSyncBanner(null);
    setActiveJob(null);
    setSource(next);
  }, [gate, mode]);

  // A sample viewer's explicit sign-in intent survives until authentication completes.
  useEffect(() => {
    if (auth.isAuthenticated && (source === null || wantLive)) {
      chooseSource('live');
      setWantLive(false);
    } else if (source === 'live' && auth.ready && !auth.isAuthenticated) {
      chooseSource(null);
    }
  }, [auth.isAuthenticated, auth.ready, source, wantLive, chooseSource]);

  const useLive = () => {
    if (auth.isAuthenticated) chooseSource('live');
    else {
      setWantLive(true);
      auth.signIn(); // Keep popup initiation inside this synchronous click.
    }
  };

  const load = useCallback(async () => {
    if (!source) return;
    const request = gate.start();
    setLoading(true);
    setData(null);
    setError(null);
    try {
      const next = source === 'live' ? await loadLive(Math.max(days, 1)) : await loadSample();
      if (gate.isCurrent(request)) setData(next);
    } catch (err) {
      if (gate.isCurrent(request)) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (gate.isCurrent(request)) setLoading(false);
    }
  }, [source, days, gate]);

  useEffect(() => {
    void load();
    return () => gate.invalidate();
  }, [load, gate]);

  useEffect(() => {
    if (!source) {
      setReviewNotes([]);
      return;
    }
    let cancelled = false;
    void listNotes(source)
      .then((notes) => {
        if (!cancelled) setReviewNotes(notes);
      })
      .catch(() => {
        if (!cancelled) setReviewNotes([]);
      });
    return () => {
      cancelled = true;
    };
  }, [source]);

  const handleNoteSaved = useCallback((note: ReviewNoteRecord) => {
    setReviewNotes((prev) => [note, ...prev.filter((existing) => existing.id !== note.id)]);
  }, []);

  const view = useMemo(() => {
    if (!data || data.source !== source || (source === 'live' && !auth.isAuthenticated)) return null;
    return selectView(data, { backend, target, runId, sinceDays: days, surface });
  }, [data, backend, target, runId, days, surface, source, auth.isAuthenticated]);

  const comparePool = useMemo(() => {
    if (!data || data.source !== source || (source === 'live' && !auth.isAuthenticated)) return null;
    return selectView(data, { backend, target, runId: 'all', sinceDays: days, surface });
  }, [data, backend, target, days, surface, source, auth.isAuthenticated]);

  useEffect(() => {
    if (view && runId !== 'all' && !view.availableRuns.some((r) => r.runId === runId)) {
      setRunId('all');
    }
  }, [view, runId]);

  const handleSyncSql = async () => {
    if (!source) return;
    setSyncingSql(true);
    try {
      const result = await syncSqlEndpoint(source);
      setSqlSyncBanner(result);
      if (result.status === 'Succeeded') {
        void load();
      }
    } finally {
      setSyncingSql(false);
    }
  };

  const handleTriggerNotebook = async (e: FormEvent) => {
    e.preventDefault();
    if (!source) return;
    setLaunchingJob(true);
    try {
      const job = await triggerNotebookRun(source, {
        notebookName,
        goldenSet,
        workspaceId: workspaceIdInput,
        notebookId: notebookIdInput,
      });
      setActiveJob(job);
    } finally {
      setLaunchingJob(false);
    }
  };

  const pollActiveJob = useCallback(async () => {
    if (!source || !activeJob || !activeJob.jobInstanceId) return;
    setPollingJob(true);
    try {
      const updated = await getNotebookJobStatus(source, {
        jobInstanceId: activeJob.jobInstanceId,
        notebookName: activeJob.notebookName,
        workspaceId: workspaceIdInput,
        notebookId: notebookIdInput,
      });
      setActiveJob(updated);
    } finally {
      setPollingJob(false);
    }
  }, [source, activeJob, workspaceIdInput, notebookIdInput]);

  useEffect(() => {
    if (!runModalOpen || !activeJob || !activeJob.jobInstanceId) return;
    if (activeJob.status !== 'NotStarted' && activeJob.status !== 'InProgress') return;
    const timer = window.setTimeout(() => {
      void pollActiveJob();
    }, 2200);
    return () => window.clearTimeout(timer);
  }, [runModalOpen, activeJob, pollActiveJob]);

  const handleCompareFromRuns = useCallback((candidateId: string) => {
    setCompareCandidateRunId(candidateId);
    setTab('Compare');
  }, []);

  if (!source) {
    return (
      <div className="ev-app ev-center">
        <h1>Copilot × Fabric IQ evaluation scorecard</h1>
        <p>Sign in with your Fabric account to read the evaluation telemetry{mode === 'auto' ? ', or explore simulated sample data.' : '.'}</p>
        <div className="ev-actions">
          <button type="button" className="ev-primary" onClick={auth.signIn} disabled={!auth.ready}>Sign in with Fabric</button>
          {allowedSource(mode, 'sample') && <button type="button" onClick={() => chooseSource('sample')}>View sample data</button>}
        </div>
        {auth.error && <p className="ev-error">{auth.error}</p>}
      </div>
    );
  }

  const caps = getBaasCapabilities(source);
  const defaultReviewer = auth.session?.user?.email || (source === 'sample' ? 'release.lead@contoso.com' : 'reviewer@contoso.com');

  return (
    <div className="ev-app">
      <header className="ev-header">
        <div>
          <h1>Copilot × Fabric IQ evaluation scorecard</h1>
          <p className="ev-sub">
            {source === 'live' ? 'Live telemetry from the Eventhouse (via OneLake, a few minutes behind)' : 'Sample data from simulated runs · interactive BaaS preview'}
            {view && data && ` · loaded ${dateTime(data.loadedAt)}`}
            {view && data?.truncated && ' · showing the newest rows only'}
          </p>
        </div>
        <div className="ev-filters">
          <label>Scored by
            <select value={backend} onChange={(e) => setBackend(e.target.value)}>
              <option value="all">Both options</option>
              <option value="fabric-native">Option 1 · Fabric-native</option>
              <option value="foundry">Option 2 · Foundry Evaluations</option>
            </select>
          </label>
          <label>Target
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="all">All targets</option>
              {(view?.availableTargets ?? []).map((t) => (
                <option key={t} value={t}>{targetLabel(t)}</option>
              ))}
            </select>
          </label>
          <label>Run
            <select value={runId} onChange={(e) => setRunId(e.target.value)}>
              <option value="all">All runs ({view?.availableRuns.length ?? 0})</option>
              {(view?.availableRuns ?? []).map((r) => (
                <option key={r.runId ?? ''} value={r.runId ?? ''}>
                  {`${r.runName ?? r.runId} (${shortDate(r.startedUtc)})`}
                </option>
              ))}
            </select>
          </label>
          <label>Window
            <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
              <option value={7}>7 days</option>
              <option value={30}>30 days</option>
              <option value={90}>90 days</option>
            </select>
          </label>
          <label>Data
            <select value={surface} onChange={(e) => setSurface(e.target.value)}>
              <option value="all">Live and simulated</option>
              <option value="live">Live only</option>
              <option value="simulated">Simulated only</option>
            </select>
          </label>
          <div className="ev-action-group">
            <button type="button" onClick={() => void load()} disabled={loading}>{loading ? 'Loading…' : 'Refresh'}</button>
            <button
              type="button"
              onClick={() => void handleSyncSql()}
              disabled={syncingSql || !caps.canRunFunctions}
              title={caps.canRunFunctions
                ? 'Refresh Lakehouse SQL analytics endpoint metadata via Rayfin UserDataFunctions'
                : 'Disabled: initialize Rayfin Functions (`npx rayfin functions init`), enable services.functions in rayfin/rayfin.yml, and re-apply with --full-baas'}
            >
              {syncingSql ? 'Syncing SQL…' : 'Sync SQL'}
            </button>
            <button
              type="button"
              className="ev-primary"
              onClick={() => setRunModalOpen(true)}
              disabled={!caps.canRunFunctions}
              title={caps.canRunFunctions
                ? 'Trigger an evaluation notebook run asynchronously via Fabric Jobs API'
                : 'Disabled: initialize Rayfin Functions (`npx rayfin functions init`), enable services.functions in rayfin/rayfin.yml, and re-apply with --full-baas'}
            >
              Run Eval
            </button>
            {source === 'sample' && mode !== 'sample' && <button type="button" onClick={useLive}>Use live data</button>}
            {source === 'live' && mode === 'auto' && <button type="button" onClick={() => { setWantLive(false); chooseSource('sample'); }}>View sample data</button>}
          </div>
        </div>
      </header>
      {sqlSyncBanner && (
        <div className={`ev-toast ${sqlSyncBanner.status === 'Error' ? 'ev-toast-err' : 'ev-toast-ok'}`} role="status">
          <span>
            <strong>SQL sync ({sqlSyncBanner.status}):</strong> {sqlSyncBanner.message}{' '}
            <span className="ev-muted">· {dateTime(new Date(sqlSyncBanner.syncedAt))}</span>
          </span>
          <button type="button" className="ev-btn-sm" onClick={() => setSqlSyncBanner(null)}>Dismiss</button>
        </div>
      )}
      <nav className="ev-tabs" aria-label="Scorecard sections">
        {TABS.map((t) => (
          <button type="button" key={t} className={t === tab ? 'ev-active' : ''} onClick={() => setTab(t)}>{t}</button>
        ))}
      </nav>
      {(error || auth.error) && <p className="ev-error" role="alert">{error || auth.error}</p>}
      {!view && !error && <p className="ev-empty" role="status">Loading evaluation telemetry…</p>}
      {view?.incomplete && <p className="ev-note" role="status">Incomplete telemetry: expected scores, golden questions, or run metadata are missing in this window. Accuracy is withheld until those rows arrive; refresh after OneLake catches up or select a wider window.</p>}
      {view && view.results.length === 0 && <p className="ev-empty">No scores available in this window. Known runs and golden questions remain visible as pending.</p>}
      {view && (
        <main>
          {tab === 'Overview' && <Overview results={view.results} points={view.points} complete={!view.incomplete} />}
          {tab === 'Compare' && comparePool && (
            <Compare
              runs={comparePool.runs}
              results={comparePool.results}
              questions={comparePool.questions}
              source={source}
              notes={reviewNotes}
              onNoteSaved={handleNoteSaved}
              defaultReviewer={defaultReviewer}
              initialCandidateRunId={compareCandidateRunId}
            />
          )}
          {tab === 'Questions' && (
            <Questions
              results={view.results}
              questions={view.questions}
              runs={view.runs}
              backend={backend}
              queries={view.queries}
              source={source}
              notes={reviewNotes}
              onNoteSaved={handleNoteSaved}
              defaultReviewer={defaultReviewer}
            />
          )}
          {tab === 'Performance' && <Performance results={view.results} points={view.points} queries={view.queries} events={view.events} complete={!view.incomplete} />}
          {tab === 'Runs' && (
            <Runs
              runs={view.runs}
              points={view.points}
              results={view.results}
              notes={reviewNotes}
              onCompareRun={handleCompareFromRuns}
            />
          )}
        </main>
      )}

      {runModalOpen && (
        <div className="ev-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="ev-run-modal-title">
          <div className="ev-modal">
            <header className="ev-modal-header">
              <div>
                <h2 id="ev-run-modal-title">Trigger Fabric evaluation notebook</h2>
                <p className="ev-sub">
                  {caps.mode === 'simulated'
                    ? 'Simulated Fabric Jobs API (RunNotebook) — live Fabric Apps uses UserDataFunctions with AudienceType.Fabric.'
                    : caps.canRunFunctions
                      ? 'Invokes Rayfin UserDataFunctions (AudienceType.Fabric app owner identity) asynchronously.'
                      : 'Functions not configured in this --minimal deployment. Re-apply with --full-baas to enable.'}
                </p>
              </div>
              <button type="button" onClick={() => setRunModalOpen(false)} aria-label="Close">Close</button>
            </header>
            <form className="ev-form" onSubmit={(e) => void handleTriggerNotebook(e)}>
              <div className="ev-form-row">
                <label>Notebook name
                  <input type="text" value={notebookName} onChange={(e) => setNotebookName(e.target.value)} />
                </label>
                <label>Golden set file
                  <input type="text" value={goldenSet} onChange={(e) => setGoldenSet(e.target.value)} />
                </label>
              </div>
              {source === 'live' && (
                <div className="ev-form-row">
                  <label>Workspace ID (GUID)
                    <input type="text" value={workspaceIdInput} onChange={(e) => setWorkspaceIdInput(e.target.value)} placeholder="00000000-0000-0000-0000-000000000000" />
                  </label>
                  <label>Notebook item ID (GUID)
                    <input type="text" value={notebookIdInput} onChange={(e) => setNotebookIdInput(e.target.value)} placeholder="00000000-0000-0000-0000-000000000000" />
                  </label>
                </div>
              )}
              <div className="ev-form-actions">
                <button type="submit" className="ev-primary" disabled={launchingJob || !caps.canRunFunctions}>
                  {launchingJob ? 'Submitting job…' : 'Start notebook job'}
                </button>
                {activeJob && activeJob.jobInstanceId && (
                  <button type="button" onClick={() => void pollActiveJob()} disabled={pollingJob || !caps.canRunFunctions}>
                    {pollingJob ? 'Polling…' : 'Poll status'}
                  </button>
                )}
              </div>
            </form>
            {activeJob && (
              <div className="ev-job-card" role="status">
                <div className="ev-note-meta">
                  <span className={`ev-chip ev-chip-job-${activeJob.status.toLowerCase()}`}>{activeJob.status}</span>
                  <strong>{activeJob.notebookName}</strong>
                  <span className="ev-muted">{dateTime(new Date(activeJob.startedAt))}</span>
                </div>
                {activeJob.jobInstanceId && (
                  <div className="ev-mono ev-job-id">Job instance: {activeJob.jobInstanceId}</div>
                )}
                {activeJob.detail && <p className="ev-note-body">{activeJob.detail}</p>}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
