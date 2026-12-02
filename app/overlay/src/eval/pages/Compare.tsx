import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Card, Empty, Kpi, VerdictChip } from '../charts';
import {
  getBaasCapabilities,
  saveNote,
  type ReviewNoteRecord,
  type ReviewNoteStatus,
} from '../baasClient';
import { dateTime, num, pct, shortDate, targetLabel, truncate, wilsonRange } from '../format';
import type { EvalQuestionRow, EvalResultRow, EvalRunRow } from '../generated/contract';
import type { DataSource } from '../loadState';
import { compareRuns, effectiveRunTarget, type CompareRowStatus } from '../metrics';

function statusBadge(status: CompareRowStatus): { label: string; cls: string } {
  switch (status) {
    case 'improved':
      return { label: 'IMPROVED', cls: 'ev-chip-improved' };
    case 'regressed':
      return { label: 'REGRESSED', cls: 'ev-chip-regressed' };
    case 'missing-in-candidate':
      return { label: 'MISSING IN CANDIDATE', cls: 'ev-chip-missing' };
    case 'missing-in-baseline':
      return { label: 'MISSING IN BASELINE', cls: 'ev-chip-missing' };
    case 'unchanged-pass':
      return { label: 'PASS', cls: 'ev-chip-pass' };
    case 'unchanged-fail':
      return { label: 'FAIL', cls: 'ev-chip-fail' };
  }
}

export function reviewStatusLabel(status: ReviewNoteStatus): string {
  switch (status) {
    case 'approved':
      return 'Approved';
    case 'needs_model_fix':
      return 'Needs Model Fix';
    case 'investigating':
      return 'Investigating';
  }
}

function defaultRunPair(runs: readonly EvalRunRow[], preferredCandidate?: string | null): { baselineId: string; candidateId: string } {
  if (!runs.length) return { baselineId: '', candidateId: '' };
  const chronological = [...runs].sort((a, b) => (a.startedUtc?.getTime() ?? 0) - (b.startedUtc?.getTime() ?? 0));
  const firstBaseline = chronological.find((r) => /baseline/i.test(`${r.runName ?? ''} ${r.runId ?? ''}`)) ?? chronological[0];
  const lastTuned = [...chronological].reverse().find((r) => /tuned/i.test(`${r.runName ?? ''} ${r.runId ?? ''}`)) ?? chronological[chronological.length - 1];
  const preferred = preferredCandidate && chronological.some((r) => r.runId === preferredCandidate) ? preferredCandidate : null;
  const candidateId = preferred ?? lastTuned.runId ?? '';
  let baselineId = firstBaseline.runId ?? '';
  if (baselineId === candidateId && chronological.length > 1) {
    baselineId = chronological.find((r) => r.runId !== candidateId)?.runId ?? baselineId;
  }
  return { baselineId, candidateId };
}

function formatRunOption(r: EvalRunRow): string {
  const target = targetLabel(effectiveRunTarget(r));
  return `${r.runName ?? r.runId} · ${shortDate(r.startedUtc)} · ${target}`;
}

export function Compare({
  runs,
  results,
  questions,
  source,
  notes,
  onNoteSaved,
  defaultReviewer = 'release.lead@contoso.com',
  initialCandidateRunId = null,
}: {
  runs: EvalRunRow[];
  results: EvalResultRow[];
  questions: EvalQuestionRow[];
  source: DataSource;
  notes: ReviewNoteRecord[];
  onNoteSaved: (note: ReviewNoteRecord) => void;
  defaultReviewer?: string;
  initialCandidateRunId?: string | null;
}) {
  const defaults = useMemo(() => defaultRunPair(runs, initialCandidateRunId), [runs, initialCandidateRunId]);
  const [baselineId, setBaselineId] = useState(defaults.baselineId);
  const [candidateId, setCandidateId] = useState(defaults.candidateId);

  useEffect(() => {
    if (!runs.some((r) => r.runId === baselineId)) setBaselineId(defaults.baselineId);
    if (!runs.some((r) => r.runId === candidateId)) setCandidateId(defaults.candidateId);
  }, [runs, baselineId, candidateId, defaults.baselineId, defaults.candidateId]);

  useEffect(() => {
    if (initialCandidateRunId && runs.some((r) => r.runId === initialCandidateRunId)) {
      setCandidateId(initialCandidateRunId);
      setBaselineId((prev) => {
        if (prev === initialCandidateRunId && runs.length > 1) {
          return defaultRunPair(runs, initialCandidateRunId).baselineId || prev;
        }
        return prev;
      });
    }
  }, [initialCandidateRunId, runs]);

  const baselineRun = runs.find((r) => r.runId === baselineId) ?? null;
  const candidateRun = runs.find((r) => r.runId === candidateId) ?? null;
  const plannedAttempts = Math.max(baselineRun?.repeats ?? 1, candidateRun?.repeats ?? 1);

  const baseResults = useMemo(() => results.filter((r) => r.runId === baselineId), [results, baselineId]);
  const candResults = useMemo(() => results.filter((r) => r.runId === candidateId), [results, candidateId]);
  const baseQuestions = useMemo(() => questions.filter((q) => q.runId === baselineId), [questions, baselineId]);
  const candQuestions = useMemo(() => questions.filter((q) => q.runId === candidateId), [questions, candidateId]);

  const comparison = useMemo(
    () => compareRuns(baseResults, candResults, baseQuestions, candQuestions, { plannedAttempts }),
    [baseResults, candResults, baseQuestions, candQuestions, plannedAttempts],
  );

  const caps = getBaasCapabilities(source);

  const runNotes = useMemo(
    () => notes.filter((n) => n.runId === candidateId && n.questionId === null),
    [notes, candidateId],
  );

  const [noteStatus, setNoteStatus] = useState<ReviewNoteStatus>('approved');
  const [noteReviewer, setNoteReviewer] = useState(defaultReviewer);
  const [noteComment, setNoteComment] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [noteSavedMsg, setNoteSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    setNoteReviewer(defaultReviewer);
  }, [defaultReviewer]);

  const submitSignOff = async (e: FormEvent) => {
    e.preventDefault();
    if (!candidateId) return;
    setSavingNote(true);
    setNoteError(null);
    setNoteSavedMsg(null);
    try {
      const saved = await saveNote(source, {
        runId: candidateId,
        questionId: null,
        status: noteStatus,
        comment: noteComment,
        ...(source === 'sample' ? { reviewer: noteReviewer } : {}),
      });
      onNoteSaved(saved);
      setNoteComment('');
      setNoteSavedMsg(source === 'sample' ? 'Sign-off saved locally (sample preview).' : 'Sign-off saved via submitReviewNote (server-stamped ReviewNote).');
    } catch (err) {
      setNoteError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingNote(false);
    }
  };

  if (!runs.length) {
    return (
      <div className="ev-page">
        <Card title="Run comparison">
          <Empty text="No runs available in the selected filter window to compare." />
        </Card>
      </div>
    );
  }

  const deltaPts = comparison.pairedDeltaPassRate === null
    ? '–'
    : `${comparison.pairedDeltaPassRate >= 0 ? '+' : ''}${(comparison.pairedDeltaPassRate * 100).toFixed(1)} pts`;
  const liftTone = comparison.pairedDeltaPassRate === null
    ? undefined
    : comparison.regressions.length > 0 || comparison.pairedDeltaPassRate < 0
      ? 'bad'
      : comparison.pairedDeltaPassRate > 0
        ? 'good'
        : undefined;
  const pText = comparison.mcnemarP < 0.0001 ? '< 0.0001' : comparison.mcnemarP.toFixed(4);
  const pTone = !comparison.significant
    ? undefined
    : comparison.improvements.length >= comparison.regressions.length
      ? 'good'
      : 'bad';

  const gateClass = comparison.gateVerdict === 'PASS'
    ? 'ev-gate-pass'
    : comparison.gateVerdict === 'FAIL'
      ? 'ev-gate-fail'
      : 'ev-gate-incomplete';

  return (
    <div className="ev-page">
      <Card
        title="Paired baseline vs. candidate comparison"
        actions={
          <div className="ev-compare-selectors">
            <label>Baseline
              <select value={baselineId} onChange={(e) => setBaselineId(e.target.value)}>
                {runs.map((r) => (
                  <option key={r.runId ?? ''} value={r.runId ?? ''}>{formatRunOption(r)}</option>
                ))}
              </select>
            </label>
            <label>Candidate
              <select value={candidateId} onChange={(e) => setCandidateId(e.target.value)}>
                {runs.map((r) => (
                  <option key={r.runId ?? ''} value={r.runId ?? ''}>{formatRunOption(r)}</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => {
                setBaselineId(candidateId);
                setCandidateId(baselineId);
              }}
              disabled={!baselineId || !candidateId || baselineId === candidateId}
            >
              Swap
            </button>
          </div>
        }
      >
        <div className={`ev-gate-banner ${gateClass}`} role="status">
          <div className="ev-gate-head">
            <span className={`ev-chip ev-chip-gate-${comparison.gateVerdict.toLowerCase()}`}>
              Release gate: {comparison.gateVerdict}
            </span>
            <span className="ev-gate-meta">
              {baselineRun?.runName ?? baselineId} → {candidateRun?.runName ?? candidateId} · {comparison.sharedQuestionIds.length} / {comparison.expectedQuestionIds.length} paired questions{comparison.plannedAttempts > 1 ? ` · ${comparison.plannedAttempts} planned attempts/question` : ''}
            </span>
          </div>
          {comparison.gateVerdict === 'INCOMPLETE' && (
            <div className="ev-gate-detail">
              Completeness check failed — question-level paired pass rates are computed strictly on shared questions so dropped questions or missing planned attempts never inflate lift.
              {comparison.missingInCandidate.length > 0 && (
                <div><strong>Missing in candidate:</strong> {comparison.missingInCandidate.join(', ')}</div>
              )}
              {comparison.missingInBaseline.length > 0 && (
                <div><strong>Missing in baseline:</strong> {comparison.missingInBaseline.join(', ')}</div>
              )}
              {comparison.incompleteInCandidate.length > 0 && (
                <div><strong>Incomplete attempts in candidate (&lt; {comparison.plannedAttempts}):</strong> {comparison.incompleteInCandidate.join(', ')}</div>
              )}
              {comparison.incompleteInBaseline.length > 0 && (
                <div><strong>Incomplete attempts in baseline (&lt; {comparison.plannedAttempts}):</strong> {comparison.incompleteInBaseline.join(', ')}</div>
              )}
            </div>
          )}
          {comparison.gateVerdict === 'FAIL' && (
            <div className="ev-gate-detail">
              {comparison.regressions.length > 0 && (
                <div><strong>Regressions ({comparison.regressions.length}):</strong> {comparison.regressions.join(', ')}</div>
              )}
              {(comparison.pairedCandidatePassRate ?? 0) < 0.85 && (
                <div>Candidate question-level paired pass rate ({pct(comparison.pairedCandidatePassRate, 1)}) is below the 85% release threshold.</div>
              )}
            </div>
          )}
          {comparison.gateVerdict === 'PASS' && (
            <div className="ev-gate-detail">
              Complete question roster matched ({comparison.sharedQuestionIds.length} paired questions{comparison.plannedAttempts > 1 ? `, ${comparison.plannedAttempts} attempts each` : ''}), zero regressions, and candidate question-level paired pass rate meets the ≥85% release bar.
            </div>
          )}
        </div>
      </Card>

      <div className="ev-kpis">
        <Kpi
          label="Question-level paired pass rate (baseline)"
          value={pct(comparison.pairedBaselinePassRate, 1)}
          hint={`95% Wilson CI ${wilsonRange(comparison.baselineWilson[0], comparison.baselineWilson[1])} · n = ${comparison.sharedQuestionIds.length} paired questions`}
        />
        <Kpi
          label="Question-level paired pass rate (candidate)"
          value={pct(comparison.pairedCandidatePassRate, 1)}
          hint={`95% Wilson CI ${wilsonRange(comparison.candidateWilson[0], comparison.candidateWilson[1])} · n = ${comparison.sharedQuestionIds.length} paired questions`}
          tone={comparison.pairedCandidatePassRate === null ? undefined : comparison.pairedCandidatePassRate >= 0.85 ? 'good' : comparison.pairedCandidatePassRate >= 0.7 ? 'warn' : 'bad'}
        />
        <Kpi
          label="Question-level paired lift"
          value={deltaPts}
          hint={`+${comparison.improvements.length} improved / -${comparison.regressions.length} regressed (n = ${comparison.sharedQuestionIds.length} paired questions)`}
          tone={liftTone}
        />
        <Kpi
          label="Exact McNemar p-value"
          value={pText}
          hint={comparison.significant ? 'Statistically significant (p < 0.05)' : 'Not significant (p ≥ 0.05)'}
          tone={pTone}
        />
      </div>

      <Card title="Per-question paired diff">
        {comparison.rows.length === 0 ? (
          <Empty text="No question results found for the selected runs." />
        ) : (
          <table className="ev-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Question</th>
                <th>Status</th>
                <th>Baseline</th>
                <th>Candidate</th>
              </tr>
            </thead>
            <tbody>
              {comparison.rows.map((row) => {
                const badge = statusBadge(row.status);
                const rowCls = row.incompleteAttempts
                  ? 'ev-diff-missing'
                  : row.status === 'improved'
                    ? 'ev-diff-improved'
                    : row.status === 'regressed'
                      ? 'ev-diff-regressed'
                      : row.status === 'missing-in-candidate' || row.status === 'missing-in-baseline'
                        ? 'ev-diff-missing'
                        : '';
                return (
                  <tr key={row.questionId} className={rowCls}>
                    <td className="ev-mono">{row.questionId}</td>
                    <td>{truncate(row.question, 95)}</td>
                    <td>
                      <div className="ev-diff-cell">
                        <span className={`ev-chip ${badge.cls}`}>{badge.label}</span>
                        {row.incompleteAttempts && (
                          <span className="ev-chip ev-chip-missing">INCOMPLETE ATTEMPTS</span>
                        )}
                      </div>
                    </td>
                    <td>
                      <div className="ev-diff-cell">
                        <VerdictChip verdict={row.baselineVerdict} />
                        {comparison.plannedAttempts > 1 && (
                          <span className="ev-muted">{row.baselineAttempts}/{comparison.plannedAttempts} tries</span>
                        )}
                        <span className="ev-muted">
                          {row.baselineValue !== null ? num(row.baselineValue, 2) : truncate(row.baselineAnswer ?? '–', 55)}
                        </span>
                      </div>
                    </td>
                    <td>
                      <div className="ev-diff-cell">
                        <VerdictChip verdict={row.candidateVerdict} />
                        {comparison.plannedAttempts > 1 && (
                          <span className="ev-muted">{row.candidateAttempts}/{comparison.plannedAttempts} tries</span>
                        )}
                        <span className="ev-muted">
                          {row.candidateValue !== null ? num(row.candidateValue, 2) : truncate(row.candidateAnswer ?? '–', 55)}
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>

      <Card
        title={`Release sign-off · ${candidateRun?.runName ?? candidateId}`}
        actions={
          <span className="ev-chip">
            {caps.mode === 'simulated'
              ? 'Simulated localStorage · ReviewNote'
              : caps.canWriteNotes
                ? 'Rayfin Data + submitReviewNote'
                : caps.canReadNotes
                  ? 'Read-only (Functions disabled)'
                  : 'Read-only (Data disabled)'}
          </span>
        }
      >
        <div className="ev-grid2">
          <div>
            <h4 className="ev-subhead">Sign-off history ({runNotes.length})</h4>
            {runNotes.length === 0 ? (
              <p className="ev-note">No release sign-offs recorded for this candidate run yet.</p>
            ) : (
              <ul className="ev-notes-list">
                {runNotes.map((n) => (
                  <li key={n.id} className="ev-note-item">
                    <div className="ev-note-meta">
                      <span className={`ev-chip ev-chip-${n.status}`}>{reviewStatusLabel(n.status)}</span>
                      <span className="ev-mono">{n.reviewer}</span>
                      <span className="ev-muted">{dateTime(new Date(n.createdAt))}</span>
                    </div>
                    <p className="ev-note-body">{n.comment}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <form className="ev-form" onSubmit={(e) => void submitSignOff(e)}>
            <h4 className="ev-subhead">Record release decision</h4>
            <div className="ev-form-row">
              <label>Decision
                <select value={noteStatus} onChange={(e) => setNoteStatus(e.target.value as ReviewNoteStatus)} disabled={!caps.canWriteNotes || savingNote}>
                  <option value="approved">Approved</option>
                  <option value="needs_model_fix">Needs Model Fix</option>
                  <option value="investigating">Investigating</option>
                </select>
              </label>
              {source === 'live' ? (
                <div className="ev-note">
                  <strong>Reviewer:</strong> signed-in Fabric identity (stamped server-side)
                </div>
              ) : (
                <label>Reviewer (offline preview)
                  <input
                    type="text"
                    value={noteReviewer}
                    onChange={(e) => setNoteReviewer(e.target.value)}
                    placeholder="release.lead@contoso.com"
                    disabled={!caps.canWriteNotes || savingNote}
                  />
                </label>
              )}
            </div>
            <label>Comment
              <textarea
                rows={3}
                value={noteComment}
                onChange={(e) => setNoteComment(e.target.value)}
                placeholder="Summarize gate readiness, model changes, or follow-up actions…"
                disabled={!caps.canWriteNotes || savingNote}
              />
            </label>
            <div className="ev-form-actions">
              <button type="submit" className="ev-primary" disabled={!caps.canWriteNotes || savingNote || !noteComment.trim()}>
                {savingNote ? 'Saving…' : 'Submit sign-off'}
              </button>
              {!caps.canWriteNotes && (
                <span className="ev-note">
                  {caps.hasData
                    ? 'Enable services.functions (`npx rayfin functions init`) and re-apply with --full-baas to persist server-stamped sign-offs.'
                    : 'Enable services.data (dialect: mssql) and services.functions (`npx rayfin functions init`), then re-apply with --full-baas to persist sign-offs.'}
                </span>
              )}
            </div>
            {noteError && <p className="ev-error">{noteError}</p>}
            {noteSavedMsg && <p className="ev-success">{noteSavedMsg}</p>}
          </form>
        </div>
      </Card>
    </div>
  );
}
