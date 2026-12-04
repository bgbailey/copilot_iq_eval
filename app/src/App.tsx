import { Fragment, useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  createReviewNote,
  hasLiveRayfinConfig,
  initAuthSession,
  listReviewNotes,
  loadScorecardData,
  triggerFabricSignIn,
  verifyTruthDaxLive,
} from './lib/dataClient';
import { compareRuns, fmtPct, fmtSignedPct, summarizeRuns } from './lib/stats';
import type {
  AuthSnapshot,
  EvalExpectedRow,
  EvalItemRow,
  EvalScoreRow,
  LiveDaxCheckResult,
  ReviewNoteRow,
  ReviewStatus,
  ScorecardDataset,
} from './lib/types';

type Tab = 'Runs' | 'Questions' | 'Review';

function shortUtc(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(0, 16) + 'Z';
}

function itemKey(item: EvalItemRow): string {
  return `${item.run_id}::${item.access_level}::${item.repeat}::${item.test_id}`;
}

export default function App() {
  const liveConfigured = hasLiveRayfinConfig();
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light',
  );
  const [tab, setTab] = useState<Tab>('Runs');
  const [auth, setAuth] = useState<AuthSnapshot>({
    enabled: liveConfigured,
    ready: !liveConfigured,
    isAuthenticated: false,
    email: null,
    error: null,
  });
  const [preferSample, setPreferSample] = useState(!liveConfigured);
  const [dataset, setDataset] = useState<ScorecardDataset | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Compare selectors
  const [baselineRunId, setBaselineRunId] = useState('');
  const [candidateRunId, setCandidateRunId] = useState('');

  // Questions tab filters & expanded row state
  const [qRunFilter, setQRunFilter] = useState('');
  const [qAccessFilter, setQAccessFilter] = useState('all');
  const [qCatFilter, setQCatFilter] = useState('all');
  const [qStatusFilter, setQStatusFilter] = useState('all');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [daxResults, setDaxResults] = useState<Record<string, LiveDaxCheckResult>>({});
  const [daxLoadingKey, setDaxLoadingKey] = useState<string | null>(null);

  // Review tab state
  const [notes, setNotes] = useState<ReviewNoteRow[]>([]);
  const [notesError, setNotesError] = useState<string | null>(null);
  const [noteRunFilter, setNoteRunFilter] = useState('all');
  const [noteQuestionFilter, setNoteQuestionFilter] = useState('all');
  const [formRunId, setFormRunId] = useState('');
  const [formQuestionId, setFormQuestionId] = useState('');
  const [formStatus, setFormStatus] = useState<ReviewStatus>('approved');
  const [formReviewer, setFormReviewer] = useState('reviewer@contoso.com');
  const [formComment, setFormComment] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{ kind: 'pass' | 'fail'; text: string } | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    let cleanup: (() => void) | undefined;
    void initAuthSession((snap) => {
      setAuth(snap);
      if (snap.email) setFormReviewer(snap.email);
    }).then((fn) => {
      cleanup = fn;
    });
    return () => {
      cleanup?.();
    };
  }, []);

  const refreshData = useCallback(async () => {
    if (!preferSample && liveConfigured && !auth.isAuthenticated) {
      return;
    }
    setLoading(true);
    setLoadError(null);
    setNotesError(null);
    try {
      const next = await loadScorecardData(preferSample);
      setDataset(next);
      try {
        const fetchedNotes = await listReviewNotes(next.source);
        setNotes(fetchedNotes);
      } catch (noteErr) {
        setNotesError(noteErr instanceof Error ? noteErr.message : String(noteErr));
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [preferSample, liveConfigured, auth.isAuthenticated]);

  useEffect(() => {
    if (auth.ready) {
      void refreshData();
    }
  }, [auth.ready, auth.isAuthenticated, preferSample, refreshData]);

  const runSummaries = useMemo(
    () => (dataset ? summarizeRuns(dataset.runs, dataset.items) : []),
    [dataset],
  );

  // Initialize default run selections whenever loaded runs change.
  useEffect(() => {
    if (runSummaries.length === 0) return;
    const latest = runSummaries[0].runId;
    const prior = runSummaries[1]?.runId ?? latest;
    setCandidateRunId((prev) => (runSummaries.some((r) => r.runId === prev) ? prev : latest));
    setBaselineRunId((prev) => (runSummaries.some((r) => r.runId === prev) ? prev : prior));
    setQRunFilter((prev) => (runSummaries.some((r) => r.runId === prev) ? prev : latest));
    setFormRunId((prev) => (runSummaries.some((r) => r.runId === prev) ? prev : latest));
  }, [runSummaries]);

  const latestRun = runSummaries[0] ?? null;

  const comparison = useMemo(() => {
    if (!dataset || !baselineRunId || !candidateRunId) return null;
    return compareRuns(baselineRunId, candidateRunId, dataset.runs, dataset.items);
  }, [dataset, baselineRunId, candidateRunId]);

  const accessLevels = useMemo(
    () => [...new Set((dataset?.items ?? []).map((i) => i.access_level))].sort(),
    [dataset],
  );

  const categories = useMemo(
    () => [...new Set((dataset?.items ?? []).map((i) => i.category).filter(Boolean))].sort(),
    [dataset],
  );

  const testIds = useMemo(
    () => [...new Set((dataset?.items ?? []).map((i) => i.test_id))].sort(),
    [dataset],
  );

  const filteredItems = useMemo(() => {
    if (!dataset) return [];
    return dataset.items
      .filter((item) => {
        if (qRunFilter && item.run_id !== qRunFilter) return false;
        if (qAccessFilter !== 'all' && item.access_level !== qAccessFilter) return false;
        if (qCatFilter !== 'all' && item.category !== qCatFilter) return false;
        if (qStatusFilter !== 'all' && item.status !== qStatusFilter) return false;
        return true;
      })
      .sort((a, b) =>
        a.test_id.localeCompare(b.test_id) ||
        a.access_level.localeCompare(b.access_level) ||
        a.repeat - b.repeat,
      );
  }, [dataset, qRunFilter, qAccessFilter, qCatFilter, qStatusFilter]);

  const scoresByItemKey = useMemo(() => {
    const map = new Map<string, EvalScoreRow[]>();
    if (!dataset) return map;
    for (const sc of dataset.scores) {
      const k = `${sc.run_id}::${sc.access_level}::${sc.repeat}::${sc.test_id}`;
      const list = map.get(k) ?? [];
      list.push(sc);
      map.set(k, list);
    }
    return map;
  }, [dataset]);

  const findExpected = useCallback(
    (item: EvalItemRow): EvalExpectedRow | null => {
      if (!dataset) return null;
      const runRow = dataset.runs.find(
        (r) => r.run_id === item.run_id && r.access_level === item.access_level && r.repeat === item.repeat,
      );
      if (runRow?.build_id) {
        const exact = dataset.expected.find(
          (e) => e.build_id === runRow.build_id && e.test_id === item.test_id && e.access_level === item.access_level,
        );
        if (exact) return exact;
      }
      return (
        dataset.expected.find(
          (e) => e.test_id === item.test_id && e.access_level === item.access_level,
        ) ?? null
      );
    },
    [dataset],
  );

  const handleVerifyDax = async (item: EvalItemRow) => {
    if (!dataset) return;
    const exp = findExpected(item);
    if (!exp) return;
    const k = itemKey(item);
    setDaxLoadingKey(k);
    try {
      const res = await verifyTruthDaxLive(dataset.source, exp);
      setDaxResults((prev) => ({ ...prev, [k]: res }));
    } finally {
      setDaxLoadingKey(null);
    }
  };

  const handleSignIn = () => {
    setAuth((prev) => ({ ...prev, error: null }));
    void triggerFabricSignIn()
      .then((snap) => {
        setAuth(snap);
        if (snap.email) setFormReviewer(snap.email);
        if (snap.isAuthenticated) setPreferSample(false);
      })
      .catch((err: unknown) => {
        setAuth((prev) => ({
          ...prev,
          error: err instanceof Error ? err.message : String(err),
        }));
      });
  };

  const handleSaveNote = async (e: FormEvent) => {
    e.preventDefault();
    if (!dataset) return;
    setSavingNote(true);
    setSaveMessage(null);
    try {
      const created = await createReviewNote(dataset.source, {
        runId: formRunId,
        questionId: formQuestionId || null,
        status: formStatus,
        comment: formComment,
        reviewer: auth.isAuthenticated && auth.email ? auth.email : formReviewer,
      });
      setNotes((prev) => [created, ...prev]);
      setFormComment('');
      setSaveMessage({ kind: 'pass', text: `Saved ${created.status} note for ${created.runId}.` });
    } catch (err) {
      setSaveMessage({
        kind: 'fail',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSavingNote(false);
    }
  };

  const filteredNotes = useMemo(
    () =>
      notes.filter((n) => {
        if (noteRunFilter !== 'all' && n.runId !== noteRunFilter) return false;
        if (noteQuestionFilter !== 'all') {
          if (noteQuestionFilter === '__run__' && n.questionId !== null) return false;
          if (noteQuestionFilter !== '__run__' && n.questionId !== noteQuestionFilter) return false;
        }
        return true;
      }),
    [notes, noteRunFilter, noteQuestionFilter],
  );

  const openReviewForItem = (item: EvalItemRow) => {
    setFormRunId(item.run_id);
    setFormQuestionId(item.test_id);
    setFormStatus(item.passed ? 'approved' : 'needs_model_fix');
    setTab('Review');
  };

  const needsSignIn = !preferSample && liveConfigured && auth.ready && !auth.isAuthenticated;

  return (
    <div className="sc-shell">
      <header className="sc-header">
        <div className="sc-title-group">
          <h1>Contoso Copilot Evaluation Scorecard</h1>
          <p className="sc-subtitle">
            Work IQ Dev Tools · Microsoft 365 Copilot Evaluations CLI · Fabric Lakehouse (`eval_lh`)
          </p>
        </div>

        <div className="sc-toolbar">
          <span className={`sc-badge ${dataset?.source === 'live' ? 'sc-badge-live' : 'sc-badge-sample'}`}>
            {dataset?.source === 'live'
              ? 'Live Fabric Lakehouse (eval_lh)'
              : 'Sample data (Rayfin Local)'}
          </span>
          {liveConfigured && (
            <>
              {auth.isAuthenticated ? (
                <span className="sc-badge">{auth.email ?? 'Signed in'}</span>
              ) : (
                <button type="button" className="sc-btn sc-btn-primary" onClick={handleSignIn}>
                  Sign in with Fabric
                </button>
              )}
              <button
                type="button"
                className="sc-btn"
                onClick={() => setPreferSample((s) => !s)}
              >
                {preferSample ? 'Switch to Live' : 'Preview Sample'}
              </button>
            </>
          )}
          <button type="button" className="sc-btn" onClick={() => void refreshData()} disabled={loading}>
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
          <button
            type="button"
            className="sc-btn"
            onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
          >
            {theme === 'light' ? 'Dark' : 'Light'}
          </button>
        </div>
      </header>

      {auth.error && <div className="sc-banner sc-banner-fail">Auth notice: {auth.error}</div>}
      {loadError && <div className="sc-banner sc-banner-fail">Failed to load scorecard data: {loadError}</div>}

      {needsSignIn ? (
        <section className="sc-card sc-stack">
          <h2>Sign in to Microsoft Fabric</h2>
          <p className="sc-muted">
            Sign in with your Microsoft Fabric identity to read live tables from `eval_lh` and `ReviewNote`, or switch to the built-in Contoso sample preview.
          </p>
          <div className="sc-toolbar">
            <button type="button" className="sc-btn sc-btn-primary" onClick={handleSignIn}>
              Sign in with Fabric
            </button>
            <button type="button" className="sc-btn" onClick={() => setPreferSample(true)}>
              Open Contoso Sample Preview
            </button>
          </div>
        </section>
      ) : (
        <>
          <nav className="sc-tabs" aria-label="Scorecard sections">
            {(['Runs', 'Questions', 'Review'] as const).map((name) => (
              <button
                key={name}
                type="button"
                className={`sc-tab ${tab === name ? 'sc-tab-active' : ''}`}
                onClick={() => setTab(name)}
              >
                {name}
                {name === 'Review' && notes.length > 0 ? ` (${notes.length})` : ''}
              </button>
            ))}
          </nav>

          {tab === 'Runs' && (
            <div className="sc-stack">
              {latestRun && (
                <section className="sc-kpis" aria-label="Latest run summary">
                  <div className="sc-kpi">
                    <div className="sc-kpi-label">Latest Pass Rate ({latestRun.runId})</div>
                    <div className="sc-kpi-value">{fmtPct(latestRun.wilson.rate)}</div>
                    <div className="sc-kpi-hint">
                      {latestRun.passed}/{latestRun.items} passed · 95% Wilson [{fmtPct(latestRun.wilson.low)} – {fmtPct(latestRun.wilson.high)}]
                    </div>
                  </div>
                  <div className={`sc-kpi ${latestRun.passPowK.value === null ? 'sc-kpi-warn' : ''}`}>
                    <div className="sc-kpi-label">
                      Reliability ({latestRun.passPowK.k > 0 ? `pass^${latestRun.passPowK.k}` : 'pass^k'})
                    </div>
                    <div className="sc-kpi-value">
                      {latestRun.passPowK.value === null ? 'Blocked' : fmtPct(latestRun.passPowK.value)}
                    </div>
                    <div className="sc-kpi-hint">
                      {latestRun.passPowK.blockedReason ??
                        `${latestRun.passPowK.passedAll}/${latestRun.passPowK.totalGroups} question×access groups passed all ${latestRun.passPowK.k} repeats`}
                    </div>
                  </div>
                  <div className="sc-kpi">
                    <div className="sc-kpi-label">Access Levels</div>
                    <div className="sc-kpi-value">{latestRun.accessLevels.length}</div>
                    <div className="sc-kpi-hint">
                      {latestRun.accessLevels.join(', ')} · {latestRun.repeats} repeat(s)
                    </div>
                  </div>
                  <div className={`sc-kpi ${latestRun.complete ? '' : 'sc-kpi-warn'}`}>
                    <div className="sc-kpi-label">Run Completeness</div>
                    <div className="sc-kpi-value">
                      <span className={`sc-chip ${latestRun.complete ? 'sc-chip-complete' : 'sc-chip-incomplete'}`}>
                        {latestRun.complete ? 'Complete' : 'Incomplete'}
                      </span>
                    </div>
                    <div className="sc-kpi-hint">
                      Judge: {latestRun.judgeBackend || 'code-only'}
                      {latestRun.judgeModel ? ` (${latestRun.judgeModel})` : ''} · CLI {latestRun.cliVersion || '—'}
                    </div>
                  </div>
                </section>
              )}

              <section className="sc-card">
                <div className="sc-card-header">
                  <h2>Pass-Rate Trend Across Runs</h2>
                  <span className="sc-muted">{runSummaries.length} run(s) loaded</span>
                </div>
                <ul className="sc-trend-list">
                  {[...runSummaries].reverse().map((r) => (
                    <li key={r.runId} className="sc-trend-row">
                      <span className="sc-mono">{r.runId}</span>
                      <div className="sc-trend-track" title={`95% Wilson CI: ${fmtPct(r.wilson.low)} – ${fmtPct(r.wilson.high)}`}>
                        <div className="sc-trend-bar" style={{ width: `${r.wilson.rate * 100}%` }} />
                        <div
                          className="sc-trend-ci"
                          style={{
                            left: `${r.wilson.low * 100}%`,
                            width: `${Math.max(1, (r.wilson.high - r.wilson.low) * 100)}%`,
                          }}
                        />
                      </div>
                      <span className="sc-num">
                        <strong>{fmtPct(r.wilson.rate)}</strong>{' '}
                        <span className="sc-muted">({r.passed}/{r.items})</span>
                      </span>
                    </li>
                  ))}
                </ul>

                <div className="sc-table-wrap">
                  <table className="sc-table">
                    <thead>
                      <tr>
                        <th>Run ID</th>
                        <th>Started (UTC)</th>
                        <th>Access Levels</th>
                        <th className="sc-num">Repeats</th>
                        <th className="sc-num">Pass Rate</th>
                        <th className="sc-num">95% Wilson CI</th>
                        <th className="sc-num">pass^k</th>
                        <th>Completeness</th>
                      </tr>
                    </thead>
                    <tbody>
                      {runSummaries.map((r) => (
                        <tr key={r.runId}>
                          <td className="sc-mono">{r.runId}</td>
                          <td>{shortUtc(r.startedUtc)}</td>
                          <td>{r.accessLevels.join(', ')}</td>
                          <td className="sc-num">{r.repeats}</td>
                          <td className="sc-num">
                            {fmtPct(r.wilson.rate)} ({r.passed}/{r.items})
                          </td>
                          <td className="sc-num">
                            [{fmtPct(r.wilson.low)}, {fmtPct(r.wilson.high)}]
                          </td>
                          <td className="sc-num">
                            {r.passPowK.value === null ? '—' : fmtPct(r.passPowK.value)}
                          </td>
                          <td>
                            <span className={`sc-chip ${r.complete ? 'sc-chip-complete' : 'sc-chip-incomplete'}`}>
                              {r.complete ? 'Complete' : 'Incomplete'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="sc-card sc-stack">
                <div className="sc-card-header">
                  <h2>Baseline vs Candidate Comparison</h2>
                  <div className="sc-filters">
                    <label className="sc-field">
                      Baseline
                      <select value={baselineRunId} onChange={(e) => setBaselineRunId(e.target.value)}>
                        {runSummaries.map((r) => (
                          <option key={r.runId} value={r.runId}>
                            {r.runId} {!r.complete ? '(incomplete)' : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="sc-field">
                      Candidate
                      <select value={candidateRunId} onChange={(e) => setCandidateRunId(e.target.value)}>
                        {runSummaries.map((r) => (
                          <option key={r.runId} value={r.runId}>
                            {r.runId} {!r.complete ? '(incomplete)' : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>

                {comparison && (
                  <>
                    {comparison.blocked ? (
                      <div className="sc-banner sc-banner-warn">
                        <strong>{comparison.blockReason}</strong>
                      </div>
                    ) : (
                      <div className="sc-banner sc-banner-pass">
                        <strong>Paired Delta: {fmtSignedPct(comparison.deltaPassRate)}</strong>{' '}
                        ({fmtPct(comparison.baselineWilson.rate)} → {fmtPct(comparison.candidateWilson.rate)}) ·{' '}
                        Exact McNemar <strong>p = {comparison.mcnemarP?.toFixed(4)}</strong>{' '}
                        ({comparison.improvedTrials} improved / {comparison.regressedTrials} regressed across{' '}
                        {comparison.pairedTrials} paired trials)
                      </div>
                    )}

                    <div className="sc-table-wrap">
                      <table className="sc-table">
                        <thead>
                          <tr>
                            <th>Access Level</th>
                            <th className="sc-num">Baseline Pass Rate</th>
                            <th className="sc-num">Candidate Pass Rate</th>
                            <th className="sc-num">Delta</th>
                          </tr>
                        </thead>
                        <tbody>
                          {comparison.byAccessLevel.map((row) => (
                            <tr key={row.accessLevel}>
                              <td className="sc-mono">{row.accessLevel}</td>
                              <td className="sc-num">
                                {fmtPct(row.baseline.rate)} ({row.baseline.passed}/{row.baseline.total})
                              </td>
                              <td className="sc-num">
                                {fmtPct(row.candidate.rate)} ({row.candidate.passed}/{row.candidate.total})
                              </td>
                              <td className="sc-num">{fmtSignedPct(row.deltaRate)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {!comparison.blocked && (
                      <div className="sc-table-wrap">
                        <table className="sc-table">
                          <thead>
                            <tr>
                              <th>Test ID</th>
                              <th>Access Level</th>
                              <th>Category</th>
                              <th>Prompt</th>
                              <th className="sc-num">Baseline</th>
                              <th className="sc-num">Candidate</th>
                              <th>Flip</th>
                            </tr>
                          </thead>
                          <tbody>
                            {comparison.flips.map((f) => (
                              <tr key={`${f.accessLevel}::${f.testId}`}>
                                <td className="sc-mono">{f.testId}</td>
                                <td className="sc-mono">{f.accessLevel}</td>
                                <td>{f.category}</td>
                                <td>{f.prompt}</td>
                                <td className="sc-num">
                                  {f.baselinePassed}/{f.baselineTotal}
                                </td>
                                <td className="sc-num">
                                  {f.candidatePassed}/{f.candidateTotal}
                                </td>
                                <td>
                                  <span className={`sc-chip sc-chip-${f.direction}`}>{f.direction}</span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                )}
              </section>
            </div>
          )}

          {tab === 'Questions' && (
            <section className="sc-card sc-stack">
              <div className="sc-card-header">
                <h2>Question &amp; Evaluator Drill-Down</h2>
                <span className="sc-muted">{filteredItems.length} item(s)</span>
              </div>

              <div className="sc-filters">
                <label className="sc-field">
                  Run
                  <select value={qRunFilter} onChange={(e) => setQRunFilter(e.target.value)}>
                    {runSummaries.map((r) => (
                      <option key={r.runId} value={r.runId}>
                        {r.runId}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="sc-field">
                  Access Level
                  <select value={qAccessFilter} onChange={(e) => setQAccessFilter(e.target.value)}>
                    <option value="all">All</option>
                    {accessLevels.map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {lvl}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="sc-field">
                  Category
                  <select value={qCatFilter} onChange={(e) => setQCatFilter(e.target.value)}>
                    <option value="all">All</option>
                    {categories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="sc-field">
                  Status
                  <select value={qStatusFilter} onChange={(e) => setQStatusFilter(e.target.value)}>
                    <option value="all">All</option>
                    <option value="pass">pass</option>
                    <option value="fail">fail</option>
                    <option value="partial">partial</option>
                    <option value="error">error</option>
                  </select>
                </label>
              </div>

              <div className="sc-table-wrap">
                <table className="sc-table sc-clickable">
                  <thead>
                    <tr>
                      <th>Test ID</th>
                      <th>Access</th>
                      <th className="sc-num">Repeat</th>
                      <th>Category</th>
                      <th>Prompt</th>
                      <th>Status</th>
                      <th className="sc-num">Evaluators</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredItems.map((item) => {
                      const k = itemKey(item);
                      const isOpen = expandedKey === k;
                      const itemScores = scoresByItemKey.get(k) ?? [];
                      const passedEvals = itemScores.filter((s) => s.result === 'pass').length;
                      const expected = isOpen ? findExpected(item) : null;
                      const daxRes = daxResults[k];

                      return (
                        <Fragment key={k}>
                          <tr
                            className="sc-row-main"
                            onClick={() => setExpandedKey(isOpen ? null : k)}
                          >
                            <td className="sc-mono">{item.test_id}</td>
                            <td className="sc-mono">{item.access_level}</td>
                            <td className="sc-num">r{item.repeat}</td>
                            <td>{item.category || '—'}</td>
                            <td>{item.prompt}</td>
                            <td>
                              <span className={`sc-chip sc-chip-${item.status}`}>{item.status}</span>
                            </td>
                            <td className="sc-num">
                              {itemScores.length > 0 ? `${passedEvals}/${itemScores.length}` : '—'}
                            </td>
                          </tr>
                          {isOpen && (
                            <tr>
                              <td colSpan={7} className="sc-detail-cell">
                                <div className="sc-stack">
                                  {item.error && (
                                    <div className="sc-banner sc-banner-fail">
                                      <strong>Error:</strong> {item.error}
                                    </div>
                                  )}

                                  <div className="sc-detail-grid">
                                    <div className="sc-detail-box">
                                      <h4>Prompt</h4>
                                      <p>{item.prompt}</p>
                                    </div>
                                    <div className="sc-detail-box">
                                      <h4>Expected Response</h4>
                                      <p>{item.expected_response || '—'}</p>
                                    </div>
                                    <div className="sc-detail-box">
                                      <h4>Agent Response</h4>
                                      <p>{item.response || '(empty response)'}</p>
                                    </div>
                                  </div>

                                  {expected && (
                                    <div className="sc-detail-box">
                                      <div className="sc-card-header">
                                        <h4>
                                          Truth DAX ({expected.model} · expected{' '}
                                          {expected.truth_value !== null ? expected.truth_value.toLocaleString() : '—'})
                                        </h4>
                                        <div className="sc-toolbar">
                                          <button
                                            type="button"
                                            className="sc-btn sc-btn-sm"
                                            disabled={daxLoadingKey === k}
                                            onClick={() => void handleVerifyDax(item)}
                                          >
                                            {daxLoadingKey === k ? 'Running DAX…' : 'Verify Truth DAX Live'}
                                          </button>
                                          <button
                                            type="button"
                                            className="sc-btn sc-btn-sm sc-btn-primary"
                                            onClick={() => openReviewForItem(item)}
                                          >
                                            Add Review Note
                                          </button>
                                        </div>
                                      </div>
                                      <pre className="sc-code">{expected.truth_dax}</pre>
                                      {daxRes && (
                                        <div
                                          className={`sc-banner ${
                                            daxRes.status === 'success' ? 'sc-banner-pass' : 'sc-banner-warn'
                                          }`}
                                        >
                                          <div>
                                            <strong>
                                              {daxRes.status === 'success'
                                                ? `Live DAX result (${daxRes.durationMs} ms)`
                                                : `DAX check ${daxRes.status}`}
                                            </strong>
                                            {daxRes.error ? ` — ${daxRes.error}` : ''}
                                          </div>
                                          {daxRes.status === 'success' && daxRes.rows.length > 0 && (
                                            <pre className="sc-code">
                                              {daxRes.columns.join('\t')}
                                              {'\n'}
                                              {daxRes.rows.map((row) => row.join('\t')).join('\n')}
                                            </pre>
                                          )}
                                          <div className="sc-muted">{daxRes.note}</div>
                                        </div>
                                      )}
                                    </div>
                                  )}

                                  <div className="sc-detail-box">
                                    <h4>Per-Evaluator Scores</h4>
                                    {itemScores.length === 0 ? (
                                      <p className="sc-muted">No evaluator scores recorded (item errored before scoring).</p>
                                    ) : (
                                      <div className="sc-table-wrap">
                                        <table className="sc-table">
                                          <thead>
                                            <tr>
                                              <th>Evaluator</th>
                                              <th className="sc-num">Score</th>
                                              <th className="sc-num">Threshold</th>
                                              <th>Result</th>
                                              <th>Reason</th>
                                            </tr>
                                          </thead>
                                          <tbody>
                                            {itemScores.map((s) => (
                                              <tr key={s.evaluator}>
                                                <td className="sc-mono">{s.evaluator}</td>
                                                <td className="sc-num">{s.score === null ? '—' : s.score}</td>
                                                <td className="sc-num">{s.threshold === null ? '—' : s.threshold}</td>
                                                <td>
                                                  <span className={`sc-chip sc-chip-${s.result}`}>{s.result}</span>
                                                </td>
                                                <td>{s.reason || '—'}</td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {tab === 'Review' && (
            <div className="sc-grid-two">
              <section className="sc-card sc-stack">
                <div className="sc-card-header">
                  <h2>Saved Review Notes</h2>
                  <div className="sc-filters">
                    <label className="sc-field">
                      Run
                      <select value={noteRunFilter} onChange={(e) => setNoteRunFilter(e.target.value)}>
                        <option value="all">All runs</option>
                        {runSummaries.map((r) => (
                          <option key={r.runId} value={r.runId}>
                            {r.runId}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="sc-field">
                      Question
                      <select value={noteQuestionFilter} onChange={(e) => setNoteQuestionFilter(e.target.value)}>
                        <option value="all">All</option>
                        <option value="__run__">Run-level only</option>
                        {testIds.map((id) => (
                          <option key={id} value={id}>
                            {id}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>

                {notesError && <div className="sc-banner sc-banner-warn">{notesError}</div>}

                {filteredNotes.length === 0 ? (
                  <p className="sc-muted">No review notes match the current filter.</p>
                ) : (
                  <ul className="sc-note-list">
                    {filteredNotes.map((n) => (
                      <li key={n.id} className="sc-note-card">
                        <div className="sc-note-meta">
                          <span className={`sc-chip sc-chip-${n.status}`}>{n.status}</span>
                          <span className="sc-mono">{n.runId}</span>
                          {n.questionId && <span className="sc-badge">{n.questionId}</span>}
                          <span className="sc-muted">{n.reviewer}</span>
                          <span className="sc-muted">{shortUtc(n.createdAt)}</span>
                        </div>
                        <p className="sc-note-comment">{n.comment}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="sc-card">
                <div className="sc-card-header">
                  <h2>Record Review Verdict</h2>
                </div>
                <form className="sc-form" onSubmit={(e) => void handleSaveNote(e)}>
                  <label className="sc-field">
                    Run ID
                    <select value={formRunId} onChange={(e) => setFormRunId(e.target.value)} required>
                      {runSummaries.map((r) => (
                        <option key={r.runId} value={r.runId}>
                          {r.runId}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="sc-field">
                    Question ID (optional)
                    <select value={formQuestionId} onChange={(e) => setFormQuestionId(e.target.value)}>
                      <option value="">(Run-level verdict)</option>
                      {testIds.map((id) => (
                        <option key={id} value={id}>
                          {id}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="sc-field">
                    Status
                    <select
                      value={formStatus}
                      onChange={(e) => setFormStatus(e.target.value as ReviewStatus)}
                    >
                      <option value="approved">approved</option>
                      <option value="needs_model_fix">needs_model_fix</option>
                      <option value="investigating">investigating</option>
                    </select>
                  </label>

                  <label className="sc-field">
                    Reviewer email
                    <input
                      type="email"
                      value={auth.isAuthenticated && auth.email ? auth.email : formReviewer}
                      readOnly={Boolean(auth.isAuthenticated && auth.email)}
                      onChange={(e) => setFormReviewer(e.target.value)}
                      placeholder="reviewer@contoso.com"
                      required
                    />
                  </label>

                  <label className="sc-field">
                    Comment
                    <textarea
                      value={formComment}
                      onChange={(e) => setFormComment(e.target.value)}
                      placeholder="Summarize what changed, why it passed or failed, or the model/instruction fix needed."
                      maxLength={2000}
                      required
                    />
                  </label>

                  {saveMessage && (
                    <div className={`sc-banner sc-banner-${saveMessage.kind}`}>{saveMessage.text}</div>
                  )}

                  <button type="submit" className="sc-btn sc-btn-primary" disabled={savingNote}>
                    {savingNote ? 'Saving…' : 'Save Review Note'}
                  </button>
                  <p className="sc-muted">
                    {dataset?.source === 'live'
                      ? 'Persists to the Rayfin MSSQL ReviewNote table (enforced by @role admin + email policy).'
                      : 'Saved locally in browser storage for Rayfin Local preview.'}
                  </p>
                </form>
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
}
