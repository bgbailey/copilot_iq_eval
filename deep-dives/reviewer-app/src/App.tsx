import { Fragment, useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { AnswerDetailPanel } from './components/AnswerDetailPanel';
import { ReviewTab, type NoteScope } from './components/ReviewTab';
import { TelemetryTab } from './components/TelemetryTab';
import {
  createReviewNote,
  initAuthSession,
  isSampleEnvEnabled,
  listReviewNotes,
  loadReviewerData,
  triggerFabricSignIn,
  verifyTruthDaxLive,
} from './lib/dataClient';
import type {
  AnswerRow,
  AuthSnapshot,
  CaptureMode,
  CheckRow,
  ExpectedRow,
  LiveDaxCheckResult,
  ReviewerDataset,
  ReviewNoteRow,
  ReviewStatus,
  TraceSpanRow,
  TraceTurnRow,
} from './lib/types';

type TabId = 'results' | 'telemetry' | 'review';
type StatusFilter = 'all' | 'pass' | 'fail';

function formatCaptureModeLabel(mode: CaptureMode): string {
  return mode === 'unknown' ? 'Unverified provenance' : mode;
}

function fmtPct(passed: number, total: number): string {
  if (total <= 0) return '—';
  return `${((passed / total) * 100).toFixed(1)}%`;
}

function fmtTimestamp(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

function parseCsvList(csv: string): string[] {
  return csv
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function formatSourceLabel(raw: string): string {
  const trimmed = raw.trim();
  try {
    const u = new URL(trimmed);
    const segments = u.pathname.split('/').filter(Boolean);
    const last = segments.length > 0 ? decodeURIComponent(segments[segments.length - 1]) : '';
    if (u.hostname.includes('fabric.microsoft.com') || u.hostname.includes('powerbi.com')) {
      const hash = u.hash ? ` ${u.hash}` : '';
      return `Fabric dataset${hash}`;
    }
    if (last && /\.[a-z0-9]{2,5}$/i.test(last)) {
      return last;
    }
    return last ? `${u.hostname}/${last}` : u.hostname;
  } catch {
    return trimmed.length > 42 ? `${trimmed.slice(0, 39)}...` : trimmed;
  }
}

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light',
  );
  const [activeTab, setActiveTab] = useState<TabId>('results');
  const [preferSample, setPreferSample] = useState<boolean>(() => isSampleEnvEnabled());
  const [dataset, setDataset] = useState<ReviewerDataset | null>(null);
  const [notes, setNotes] = useState<ReviewNoteRow[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notesError, setNotesError] = useState<string | null>(null);
  const [auth, setAuth] = useState<AuthSnapshot>({
    enabled: false,
    ready: false,
    isAuthenticated: false,
    email: null,
    error: null,
  });

  // Tab 1 (Results) filters
  const [selectedRunId, setSelectedRunId] = useState<string>('');
  const [frontDoorFilter, setFrontDoorFilter] = useState<string>('all');
  const [userFilter, setUserFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [expandedAnswerId, setExpandedAnswerId] = useState<string | null>(null);
  const [daxResults, setDaxResults] = useState<Record<string, LiveDaxCheckResult>>({});
  const [daxBusyId, setDaxBusyId] = useState<string | null>(null);

  // Tab 2 (Review) filters & form state
  const [noteRunFilter, setNoteRunFilter] = useState<string>('all');
  const [noteQuestionFilter, setNoteQuestionFilter] = useState<string>('all');
  const [noteScope, setNoteScope] = useState<NoteScope>('run');
  const [formRunId, setFormRunId] = useState<string>('');
  const [formQuestionId, setFormQuestionId] = useState<string>('Q01');
  const [formStatus, setFormStatus] = useState<ReviewStatus>('approved');
  const [formReviewer, setFormReviewer] = useState<string>('reviewer@contoso.com');
  const [formComment, setFormComment] = useState<string>('');
  const [savingNote, setSavingNote] = useState<boolean>(false);
  const [saveMessage, setSaveMessage] = useState<{ kind: 'pass' | 'fail'; text: string } | null>(
    null,
  );

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    let cleanup: (() => void) | undefined;
    void initAuthSession((snap) => {
      setAuth(snap);
      if (snap.email) setFormReviewer(snap.email);
    }).then((fn) => {
      cleanup = fn;
    });
    return () => cleanup?.();
  }, []);

  const refreshData = useCallback(async (sampleMode: boolean) => {
    setLoading(true);
    setLoadError(null);
    setNotesError(null);
    try {
      const loaded = await loadReviewerData(sampleMode);
      setDataset(loaded);
      try {
        const fetchedNotes = await listReviewNotes(loaded.source);
        setNotes(fetchedNotes);
      } catch (err) {
        setNotes([]);
        setNotesError(err instanceof Error ? err.message : String(err));
      }
    } catch (err) {
      // Never silently switch to synthetic sample data on live connector failure.
      setDataset(null);
      setNotes([]);
      setLoadError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshData(preferSample);
  }, [preferSample, refreshData]);

  // Distinct runs ordered newest committed_utc / started_utc first
  const runIds = useMemo(() => {
    if (!dataset) return [];
    const latestByRun = new Map<string, string>();
    for (const r of dataset.runs) {
      const ts = r.committed_utc || r.started_utc || '';
      const prev = latestByRun.get(r.run_id);
      if (!prev || ts > prev) latestByRun.set(r.run_id, ts);
    }
    return [...latestByRun.entries()]
      .sort((a, b) => b[1].localeCompare(a[1]) || a[0].localeCompare(b[0]))
      .map(([id]) => id);
  }, [dataset]);

  useEffect(() => {
    if (runIds.length > 0 && (!selectedRunId || !runIds.includes(selectedRunId))) {
      setSelectedRunId(runIds[0]);
      setFormRunId(runIds[0]);
    }
  }, [runIds, selectedRunId]);

  const activeRunSlices = useMemo(
    () => (dataset ? dataset.runs.filter((r) => r.run_id === selectedRunId) : []),
    [dataset, selectedRunId],
  );

  const runAnswers = useMemo(
    () => (dataset ? dataset.answers.filter((a) => a.run_id === selectedRunId) : []),
    [dataset, selectedRunId],
  );

  const availableFrontDoors = useMemo(() => {
    const vals = new Set<string>(['chat', 'agent']);
    for (const a of runAnswers) {
      if (a.target) vals.add(a.target);
    }
    return [...vals];
  }, [runAnswers]);

  const availableUsers = useMemo(() => {
    const vals = new Set<string>();
    for (const a of runAnswers) {
      if (a.access_level) vals.add(a.access_level);
    }
    return [...vals].sort();
  }, [runAnswers]);

  const availableQuestions = useMemo(() => {
    const vals = new Set<string>();
    for (const a of dataset?.answers ?? []) {
      if (a.test_id) vals.add(a.test_id);
    }
    return [...vals].sort();
  }, [dataset]);

  const filteredAnswers = useMemo(() => {
    return runAnswers
      .filter((a) => (frontDoorFilter === 'all' ? true : a.target === frontDoorFilter))
      .filter((a) => (userFilter === 'all' ? true : a.access_level === userFilter))
      .filter((a) => {
        if (statusFilter === 'all') return true;
        const ok = a.passed && a.status === 'pass';
        return statusFilter === 'pass' ? ok : !ok;
      })
      .sort(
        (a, b) =>
          a.test_id.localeCompare(b.test_id) ||
          a.target.localeCompare(b.target) ||
          a.access_level.localeCompare(b.access_level) ||
          a.repeat - b.repeat,
      );
  }, [runAnswers, frontDoorFilter, userFilter, statusFilter]);

  const checksByAnswerId = useMemo(() => {
    const map = new Map<string, CheckRow[]>();
    for (const ck of dataset?.checks ?? []) {
      const key = ck.answer_id || `${ck.run_id}|${ck.target}|${ck.access_level}|r${ck.repeat}|${ck.test_id}`;
      const list = map.get(key) ?? [];
      list.push(ck);
      map.set(key, list);
    }
    return map;
  }, [dataset]);

  const expectedByKey = useMemo(() => {
    const map = new Map<string, ExpectedRow>();
    for (const row of dataset?.expected ?? []) {
      map.set(`${row.build_id}::${row.access_level}::${row.test_id}`, row);
      map.set(`${row.access_level}::${row.test_id}`, row);
    }
    return map;
  }, [dataset]);

  const traceTurnByAnswerId = useMemo(() => {
    const map = new Map<string, TraceTurnRow>();
    for (const t of dataset?.traceTurns ?? []) {
      map.set(t.answer_id, t);
    }
    return map;
  }, [dataset]);

  const traceSpansByAnswerId = useMemo(() => {
    const map = new Map<string, TraceSpanRow[]>();
    for (const sp of dataset?.traceSpans ?? []) {
      const list = map.get(sp.answer_id) ?? [];
      list.push(sp);
      map.set(sp.answer_id, list);
    }
    return map;
  }, [dataset]);

  // Summary strip stats: chat vs agent side-by-side (respecting User filter) & Source Audit with not_observed separated
  const summaryStats = useMemo(() => {
    const userScoped = runAnswers.filter((a) =>
      userFilter === 'all' ? true : a.access_level === userFilter,
    );
    const countPass = (rows: AnswerRow[]) =>
      rows.filter((a) => a.passed && a.status === 'pass').length;

    const chatRows = userScoped.filter((a) => a.target === 'chat');
    const agentRows = userScoped.filter((a) => a.target === 'agent');

    let auditPass = 0;
    let auditFail = 0;
    let auditNotObserved = 0;
    let auditNotApplicable = 0;
    for (const a of filteredAnswers) {
      if (a.source_audit_status === 'pass') auditPass += 1;
      else if (a.source_audit_status === 'fail') auditFail += 1;
      else if (a.source_audit_status === 'not_applicable') auditNotApplicable += 1;
      else auditNotObserved += 1;
    }

    const firstSlice = activeRunSlices[0];
    const rawCaptureModes = [...new Set(activeRunSlices.map((r) => r.capture_mode))];
    const captureModes: CaptureMode[] =
      rawCaptureModes.length > 0
        ? rawCaptureModes
        : [dataset?.source === 'sample' ? 'synthetic_fixture' : 'unknown'];
    const hasUnknownProvenance = captureModes.includes('unknown');
    const captureModeLabel = captureModes.map(formatCaptureModeLabel).join(', ');
    const gateSlices = activeRunSlices.filter((r) => r.gate_passed !== null);
    const allGatesPassed = gateSlices.length > 0 ? gateSlices.every((r) => r.gate_passed) : null;
    const gateThreshold = gateSlices[0]?.gate_threshold ?? null;

    return {
      filteredTotal: filteredAnswers.length,
      filteredPassed: countPass(filteredAnswers),
      chatTotal: chatRows.length,
      chatPassed: countPass(chatRows),
      agentTotal: agentRows.length,
      agentPassed: countPass(agentRows),
      auditPass,
      auditFail,
      auditAudited: auditPass + auditFail,
      auditNotObserved,
      auditNotApplicable,
      captureModes,
      captureModeLabel,
      hasUnknownProvenance,
      judgeSummary: firstSlice
        ? `${firstSlice.judge_backend || 'code-only'} (${firstSlice.judge_model || 'deterministic'})`
        : '—',
      committedUtc: firstSlice?.committed_utc ?? '',
      allGatesPassed,
      gateThreshold,
      buildId: firstSlice?.build_id ?? '',
    };
  }, [runAnswers, userFilter, filteredAnswers, activeRunSlices, dataset]);

  const filteredNotes = useMemo(() => {
    return notes
      .filter((n) => (noteRunFilter === 'all' ? true : n.runId === noteRunFilter))
      .filter((n) => {
        if (noteQuestionFilter === 'all') return true;
        if (noteQuestionFilter === '__run__') return n.questionId === null;
        return n.questionId === noteQuestionFilter;
      });
  }, [notes, noteRunFilter, noteQuestionFilter]);

  const handleOpenNoteForAnswer = (row: AnswerRow) => {
    setFormRunId(row.run_id);
    setNoteScope('question');
    setFormQuestionId(row.test_id);
    setNoteRunFilter(row.run_id);
    setNoteQuestionFilter(row.test_id);
    setSaveMessage(null);
    setActiveTab('review');
  };

  const handleVerifyDax = async (row: AnswerRow, exp: ExpectedRow) => {
    if (!dataset) return;
    setDaxBusyId(row.answer_id);
    try {
      const res = await verifyTruthDaxLive(dataset.source, exp);
      setDaxResults((prev) => ({ ...prev, [row.answer_id]: res }));
    } finally {
      setDaxBusyId(null);
    }
  };

  const handleCreateNote = async (e: FormEvent) => {
    e.preventDefault();
    if (!dataset) return;
    setSavingNote(true);
    setSaveMessage(null);
    try {
      const created = await createReviewNote(dataset.source, {
        runId: formRunId || selectedRunId,
        questionId: noteScope === 'run' ? null : formQuestionId,
        status: formStatus,
        comment: formComment,
        reviewer: formReviewer,
      });
      setNotes((prev) => [created, ...prev]);
      setFormComment('');
      setSaveMessage({
        kind: 'pass',
        text: `Saved ${created.questionId ? `question ${created.questionId}` : 'whole-run'} review note (${created.status}).`,
      });
    } catch (err) {
      setSaveMessage({
        kind: 'fail',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSavingNote(false);
    }
  };

  const handleSignIn = async () => {
    try {
      const snap = await triggerFabricSignIn();
      setAuth(snap);
      if (snap.email) setFormReviewer(snap.email);
      await refreshData(false);
    } catch (err) {
      setAuth((prev) => ({
        ...prev,
        error: err instanceof Error ? err.message : String(err),
      }));
    }
  };

  const isSample = dataset ? dataset.source === 'sample' : preferSample;

  return (
    <div className="rv-shell">
      <header className="rv-header">
        <div>
          <h1>Contoso Copilot Evaluation Reviewer</h1>
          <p className="rv-subtitle">
            Inspect committed evaluation answers, verify source grounding, and record human sign-off notes in Fabric SQL.
          </p>
        </div>

        <div className="rv-toolbar">
          <span className={`rv-badge ${isSample ? 'rv-badge-sample' : 'rv-badge-live'}`}>
            {isSample ? 'Synthetic Fixture' : 'Live Fabric Lakehouse'}
          </span>
          {dataset && (
            <span
              className={`rv-badge ${summaryStats.hasUnknownProvenance ? 'rv-badge-warn' : 'rv-badge-info'}`}
              title="Run capture provenance"
            >
              {summaryStats.hasUnknownProvenance && summaryStats.captureModes.length === 1
                ? 'Unverified provenance'
                : `capture_mode: ${summaryStats.captureModeLabel}`}
            </span>
          )}
          <button
            type="button"
            className="rv-btn"
            onClick={() => setPreferSample((prev) => !prev)}
          >
            {preferSample ? 'Use Live Data' : 'Preview Sample'}
          </button>
          <button
            type="button"
            className="rv-btn"
            onClick={() => void refreshData(preferSample)}
            disabled={loading}
          >
            {loading ? 'Loading...' : 'Refresh'}
          </button>
          {auth.enabled && !isSample && (
            auth.isAuthenticated ? (
              <span className="rv-badge">{auth.email ?? 'Signed in'}</span>
            ) : (
              <button type="button" className="rv-btn rv-btn-primary" onClick={() => void handleSignIn()}>
                Sign in with Fabric
              </button>
            )
          )}
          <button
            type="button"
            className="rv-btn"
            onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
          >
            {theme === 'light' ? 'Dark' : 'Light'}
          </button>
        </div>
      </header>

      {auth.error && !isSample && (
        <div className="rv-banner rv-banner-warn" style={{ marginBottom: 12 }}>
          <span>Fabric auth notice: {auth.error}</span>
        </div>
      )}

      {loadError && (
        <div className="rv-banner rv-banner-fail" role="alert" style={{ marginBottom: 14 }}>
          <div>
            <strong>Live connector error — synthetic fallback disabled:</strong> {loadError}
          </div>
          <div className="rv-toolbar">
            <button type="button" className="rv-btn rv-btn-sm" onClick={() => void refreshData(false)}>
              Retry Live Query
            </button>
            <button
              type="button"
              className="rv-btn rv-btn-sm rv-btn-primary"
              onClick={() => setPreferSample(true)}
            >
              Preview Sample
            </button>
          </div>
        </div>
      )}

      {dataset && dataset.uncommittedHidden > 0 && (
        <div className="rv-banner rv-banner-info" style={{ marginBottom: 12 }}>
          <span>
            Hid {dataset.uncommittedHidden} uncommitted run slice(s) without a committed_utc timestamp.
          </span>
        </div>
      )}

      <nav className="rv-tabs" aria-label="Reviewer sections">
        <button
          type="button"
          className={`rv-tab ${activeTab === 'results' ? 'rv-tab-active' : ''}`}
          onClick={() => setActiveTab('results')}
        >
          Results
        </button>
        <button
          type="button"
          className={`rv-tab ${activeTab === 'telemetry' ? 'rv-tab-active' : ''}`}
          onClick={() => setActiveTab('telemetry')}
        >
          Telemetry
        </button>
        <button
          type="button"
          className={`rv-tab ${activeTab === 'review' ? 'rv-tab-active' : ''}`}
          onClick={() => setActiveTab('review')}
        >
          Review ({notes.length})
        </button>
      </nav>

      {loading && !dataset && (
        <div className="rv-card">
          <p className="rv-muted">Loading evaluation results...</p>
        </div>
      )}

      {dataset && activeTab === 'results' && (
        <section className="rv-stack">
          <div className="rv-card">
            <div className="rv-filters">
              <label className="rv-field">
                Run
                <select
                  value={selectedRunId}
                  onChange={(e) => {
                    setSelectedRunId(e.target.value);
                    setExpandedAnswerId(null);
                  }}
                >
                  {runIds.length === 0 && <option value="">No committed runs</option>}
                  {runIds.map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </select>
              </label>

              <label className="rv-field">
                Front Door
                <select
                  value={frontDoorFilter}
                  onChange={(e) => setFrontDoorFilter(e.target.value)}
                >
                  <option value="all">All</option>
                  {availableFrontDoors.map((fd) => (
                    <option key={fd} value={fd}>
                      {fd}
                    </option>
                  ))}
                </select>
              </label>

              <label className="rv-field">
                User
                <select value={userFilter} onChange={(e) => setUserFilter(e.target.value)}>
                  <option value="all">All</option>
                  {availableUsers.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </label>

              <label className="rv-field">
                Status
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                >
                  <option value="all">All</option>
                  <option value="pass">pass</option>
                  <option value="fail">fail</option>
                </select>
              </label>
            </div>
          </div>

          <div className="rv-summary">
            <div className="rv-kpi">
              <div className="rv-kpi-label">Answer Pass Rate (chat vs. agent)</div>
              <div className="rv-kpi-value">
                {fmtPct(summaryStats.filteredPassed, summaryStats.filteredTotal)}
              </div>
              <div className="rv-kpi-row">
                <span>
                  <strong>chat:</strong> {summaryStats.chatPassed}/{summaryStats.chatTotal} (
                  {fmtPct(summaryStats.chatPassed, summaryStats.chatTotal)})
                </span>
                <span>
                  <strong>agent:</strong> {summaryStats.agentPassed}/{summaryStats.agentTotal} (
                  {fmtPct(summaryStats.agentPassed, summaryStats.agentTotal)})
                </span>
              </div>
            </div>

            <div className="rv-kpi">
              <div className="rv-kpi-label">Source Audit Pass Rate (audited items)</div>
              <div className="rv-kpi-value">
                {fmtPct(summaryStats.auditPass, summaryStats.auditAudited)}
              </div>
              <div className="rv-kpi-row">
                <span>
                  {summaryStats.auditPass} pass / {summaryStats.auditFail} fail
                </span>
                <span className="rv-chip rv-chip-not_observed">
                  {summaryStats.auditNotObserved} not_observed
                </span>
                {summaryStats.auditNotApplicable > 0 && (
                  <span className="rv-chip rv-chip-not_applicable">
                    {summaryStats.auditNotApplicable} n/a
                  </span>
                )}
              </div>
            </div>

            <div className="rv-kpi">
              <div className="rv-kpi-label">Provenance &amp; Run Gate</div>
              <div className="rv-kpi-row" style={{ marginTop: 6, marginBottom: 6 }}>
                <span
                  className={`rv-chip ${summaryStats.hasUnknownProvenance ? 'rv-chip-warn' : 'rv-chip-info'}`}
                >
                  {summaryStats.captureModeLabel}
                </span>
                {summaryStats.allGatesPassed !== null && (
                  <span
                    className={`rv-chip ${
                      summaryStats.allGatesPassed ? 'rv-chip-pass' : 'rv-chip-fail'
                    }`}
                  >
                    {summaryStats.allGatesPassed ? 'gate passed' : 'gate failed'}
                    {summaryStats.gateThreshold !== null
                      ? ` (>= ${(summaryStats.gateThreshold * 100).toFixed(0)}%)`
                      : ''}
                  </span>
                )}
              </div>
              <div className="rv-kpi-row">
                <span>Judge: {summaryStats.judgeSummary}</span>
                <span>Committed: {fmtTimestamp(summaryStats.committedUtc)}</span>
              </div>
            </div>
          </div>

          <div className="rv-card">
            <div className="rv-card-head">
              <h2>Evaluation Results ({filteredAnswers.length})</h2>
              <span className="rv-muted">Click any row to inspect checks, expected vs. actual, and add a review note.</span>
            </div>

            {filteredAnswers.length === 0 ? (
              <p className="rv-muted">No answers match the current filters.</p>
            ) : (
              <div className="rv-table-wrap">
                <table className="rv-table">
                  <thead>
                    <tr>
                      <th>Question</th>
                      <th>Front Door</th>
                      <th>User</th>
                      <th>Answer Verdict</th>
                      <th>Source Audit</th>
                      <th>Cited Sources</th>
                      <th>Failed Checks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredAnswers.map((row) => {
                      const isExpanded = expandedAnswerId === row.answer_id;
                      const cited = parseCsvList(row.cited_sources_csv);
                      const rowChecks = checksByAnswerId.get(row.answer_id) ?? [];
                      const exp =
                        expectedByKey.get(`${summaryStats.buildId}::${row.access_level}::${row.test_id}`) ??
                        expectedByKey.get(`${row.access_level}::${row.test_id}`);

                      return (
                        <Fragment key={row.answer_id}>
                          <tr
                            className="rv-row-main"
                            onClick={() => setExpandedAnswerId(isExpanded ? null : row.answer_id)}
                          >
                            <td className="rv-col-question">
                              <strong className="rv-mono">{row.test_id}</strong>
                              {row.repeat > 1 ? <span className="rv-muted"> r{row.repeat}</span> : null}
                              <div className="rv-muted">
                                {row.prompt.length > 96 ? `${row.prompt.slice(0, 96)}...` : row.prompt}
                              </div>
                            </td>
                            <td><span className="rv-chip rv-chip-info">{row.target}</span></td>
                            <td className="rv-mono">{row.access_level}</td>
                            <td><span className={`rv-chip rv-chip-${row.status}`}>{row.status}</span></td>
                            <td>
                              <span className={`rv-chip rv-chip-${row.source_audit_status}`}>
                                {row.source_audit_status}
                              </span>
                            </td>
                            <td className="rv-col-sources">
                              {cited.length === 0 ? (
                                <span className="rv-muted">None cited</span>
                              ) : (
                                <div className="rv-sources">
                                  {cited.map((src, i) => (
                                    <span
                                      key={`${row.answer_id}-src-${i}`}
                                      className="rv-chip rv-chip-neutral rv-source-chip"
                                      title={src}
                                    >
                                      {formatSourceLabel(src)}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td className="rv-mono rv-col-checks">{row.failed_checks_csv || '—'}</td>
                          </tr>

                          {isExpanded && (
                            <AnswerDetailPanel
                              row={row}
                              checks={rowChecks}
                              expected={exp}
                              expectedUnavailable={dataset.expectedUnavailable}
                              traceTurn={traceTurnByAnswerId.get(row.answer_id)}
                              traceSpans={traceSpansByAnswerId.get(row.answer_id) ?? []}
                              telemetryUnavailable={dataset.telemetryUnavailable}
                              daxBusy={daxBusyId === row.answer_id}
                              daxResult={daxResults[row.answer_id]}
                              onVerifyDax={(a, e) => void handleVerifyDax(a, e)}
                              onAddNote={handleOpenNoteForAnswer}
                            />
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}

      {dataset && activeTab === 'telemetry' && (
        <TelemetryTab
          runIds={runIds}
          selectedRunId={selectedRunId}
          frontDoorFilter={frontDoorFilter}
          userFilter={userFilter}
          availableFrontDoors={availableFrontDoors}
          availableUsers={availableUsers}
          answers={dataset.answers}
          traceTurns={dataset.traceTurns}
          telemetryHealth={dataset.telemetryHealth}
          telemetryUnavailable={dataset.telemetryUnavailable}
          isSample={isSample}
          onChangeRunId={(id) => {
            setSelectedRunId(id);
            setExpandedAnswerId(null);
          }}
          onChangeFrontDoor={setFrontDoorFilter}
          onChangeUser={setUserFilter}
          fmtTimestamp={fmtTimestamp}
        />
      )}

      {dataset && activeTab === 'review' && (
        <ReviewTab
          notes={filteredNotes}
          notesError={notesError}
          runIds={runIds}
          availableQuestions={availableQuestions}
          selectedRunId={selectedRunId}
          isSample={isSample}
          authEmail={auth.email}
          noteRunFilter={noteRunFilter}
          noteQuestionFilter={noteQuestionFilter}
          noteScope={noteScope}
          formRunId={formRunId}
          formQuestionId={formQuestionId}
          formStatus={formStatus}
          formReviewer={formReviewer}
          formComment={formComment}
          savingNote={savingNote}
          saveMessage={saveMessage}
          fmtTimestamp={fmtTimestamp}
          onChangeNoteRunFilter={setNoteRunFilter}
          onChangeNoteQuestionFilter={setNoteQuestionFilter}
          onChangeNoteScope={setNoteScope}
          onChangeFormRunId={setFormRunId}
          onChangeFormQuestionId={setFormQuestionId}
          onChangeFormStatus={setFormStatus}
          onChangeFormReviewer={setFormReviewer}
          onChangeFormComment={setFormComment}
          onSubmit={(e) => void handleCreateNote(e)}
        />
      )}
    </div>
  );
}
