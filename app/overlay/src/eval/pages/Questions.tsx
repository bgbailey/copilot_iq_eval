import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Card, ScoreChip, Timeline, VerdictChip } from '../charts';
import {
  getBaasCapabilities,
  saveNote,
  verifyReferenceDaxLive,
  type LiveDaxVerification,
  type ReviewNoteRecord,
  type ReviewNoteStatus,
} from '../baasClient';
import {
  backendLabel,
  caseTypeLabel,
  dateTime,
  duration,
  formatExpected,
  matchKindLabel,
  num,
  pct,
  routingEvidenceLabel,
  stripFences,
  truncate,
} from '../format';
import { askKey as joinedAskKey, askTimeline, distinctRows, modelScore, questionStats, resultKey, resultVerdict, traceObserved } from '../metrics';
import type { EvalQuestionRow, EvalResultRow, EvalRunRow, FabricIqQueryRow } from '../generated/contract';
import type { DataSource } from '../loadState';
import { reviewStatusLabel } from './Compare';

export function Questions({
  results,
  questions,
  runs,
  backend = 'all',
  queries,
  initialQuestion = null,
  source = 'sample',
  notes = [],
  onNoteSaved,
  defaultReviewer = 'bi.engineer@contoso.com',
}: {
  results: EvalResultRow[];
  questions: EvalQuestionRow[];
  runs: EvalRunRow[];
  backend?: string;
  queries: FabricIqQueryRow[];
  initialQuestion?: string | null;
  source?: DataSource;
  notes?: ReviewNoteRecord[];
  onNoteSaved?: (note: ReviewNoteRecord) => void;
  defaultReviewer?: string;
}) {
  const stats = useMemo(() => questionStats(results, questions, runs, backend), [results, questions, runs, backend]);
  const [selected, setSelected] = useState<string | null>(initialQuestion);
  const current = stats.find((s) => s.questionId === selected) ?? null;
  const history = useMemo(
    () => results.filter((r) => r.questionId === selected).sort((a, b) => (b.askStartUtc?.getTime() ?? 0) - (a.askStartUtc?.getTime() ?? 0)),
    [results, selected],
  );
  const [askKey, setAskKey] = useState<string | null>(null);
  const keyOf = resultKey;
  const ask = history.find((r) => keyOf(r) === askKey) ?? history[0] ?? null;

  const questionRow = useMemo(() => {
    if (!current) return null;
    if (ask) {
      const exact = questions.find((q) => q.runId === ask.runId && q.questionId === ask.questionId);
      if (exact) return exact;
    }
    return questions.find((q) => q.questionId === current.questionId) ?? null;
  }, [questions, current, ask]);

  const dax = ask ? distinctRows(queries.filter((q) => joinedAskKey(q) === joinedAskKey(ask))).sort((a, b) => (a.offsetMs ?? 0) - (b.offsetMs ?? 0)) : [];
  const daxCpuMs = useMemo(() => {
    const cpuValues = dax.map((q) => q.cpuTimeMs).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    return cpuValues.length ? cpuValues.reduce((sum, v) => sum + v, 0) : null;
  }, [dax]);

  const [liveDax, setLiveDax] = useState<LiveDaxVerification | null>(null);
  const [runningDax, setRunningDax] = useState(false);

  useEffect(() => {
    setLiveDax(null);
    setRunningDax(false);
  }, [selected, ask?.askId, ask?.runId]);

  const runLiveDax = async () => {
    const refDax = questionRow?.referenceDax?.trim();
    if (!refDax || !ask) return;
    setRunningDax(true);
    try {
      const model = ask.expectedModel || questionRow?.expectedModel || '';
      const res = await verifyReferenceDaxLive(source, model, refDax);
      setLiveDax(res);
    } finally {
      setRunningDax(false);
    }
  };

  const caps = getBaasCapabilities(source);
  const questionNotes = useMemo(() => {
    if (!current) return [];
    return notes.filter((n) => n.questionId === current.questionId);
  }, [notes, current]);

  const [noteStatus, setNoteStatus] = useState<ReviewNoteStatus>('needs_model_fix');
  const [noteReviewer, setNoteReviewer] = useState(defaultReviewer);
  const [noteComment, setNoteComment] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);

  useEffect(() => {
    setNoteReviewer(defaultReviewer);
  }, [defaultReviewer]);

  const handleSaveQuestionNote = async (e: FormEvent) => {
    e.preventDefault();
    if (!current || !ask?.runId) return;
    setSavingNote(true);
    setNoteError(null);
    try {
      const saved = await saveNote(source, {
        runId: ask.runId,
        questionId: current.questionId,
        status: noteStatus,
        comment: noteComment,
        ...(source === 'sample' ? { reviewer: noteReviewer } : {}),
      });
      onNoteSaved?.(saved);
      setNoteComment('');
    } catch (err) {
      setNoteError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingNote(false);
    }
  };

  const effectiveCaseType = ask?.caseType ?? questionRow?.caseType ?? null;
  const effectivePersona = ask?.persona ?? questionRow?.persona ?? null;

  return (
    <div className="ev-page">
      <Card title="Golden questions">
        <table className="ev-table ev-clickable">
          <thead>
            <tr><th>ID</th><th>Question</th><th>Latest score</th><th className="ev-num">Score pass rate</th><th className="ev-num">Asks / scores</th>
              <th className="ev-num">Observed model sets</th><th className="ev-num">Value range</th><th className="ev-num">p50</th></tr>
          </thead>
          <tbody>
            {stats.map((s) => (
              <tr key={s.questionId} tabIndex={0}
                onClick={() => { setSelected(s.questionId); setAskKey(null); }}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelected(s.questionId); setAskKey(null); } }}
                className={s.questionId === selected ? 'ev-selected' : ''}>
                <td>{s.questionId}{s.criticality === 'critical' && <span className="ev-tag">critical</span>}</td>
                <td>{truncate(s.question, 90)}</td>
                <td>{s.latest ? <VerdictChip verdict={s.latestVerdict} /> : 'Pending scores'}</td>
                <td className="ev-num">{pct(s.passRate)}{s.missingScores > 0 && <div className="ev-muted">{s.missingScores} pending</div>}</td>
                <td className="ev-num">{s.asks} / {s.scores}</td>
                <td className={`ev-num ${s.distinctModelSets > 1 ? 'ev-warn-text' : ''}`}>{s.distinctModelSets}</td>
                <td className="ev-num">{s.valueMin === null ? '–' : s.valueMin === s.valueMax ? num(s.valueMin, 2) : `${num(s.valueMin, 2)}–${num(s.valueMax, 2)}`}</td>
                <td className="ev-num">{duration(s.latencyP50)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="ev-note">Select a question to see what Copilot answered, what it cited, its own explanation, live reference DAX verification, and remediation notes.</p>
      </Card>

      {current && !ask && <Card title={`${current.questionId}: ${truncate(current.question, 80)}`}><p className="ev-note">Pending scores: the golden question is known, but no backend result is available. Missing data is not a successful evaluation.</p></Card>}
      {current && ask && (
        <>
          <div className="ev-grid2">
            <Card title={`${current.questionId}: ${truncate(current.question, 80)}`} actions={
              <select value={keyOf(ask)} onChange={(e) => setAskKey(e.target.value)} aria-label="Ask">
                {history.map((r) => (
                  <option key={keyOf(r)} value={keyOf(r)}>{`${dateTime(r.askStartUtc)} · try ${r.attempt} · ${r.backend === 'foundry' ? 'Option 2' : 'Option 1'} · ${resultVerdict(r)}`}</option>
                ))}
              </select>
            }>
              <div className="ev-chips">
                <VerdictChip verdict={resultVerdict(ask)} />
                <ScoreChip label="Value" score={ask.valueScore} />
                <ScoreChip label="Artifact" score={ask.artifactScore} />
                <ScoreChip label="Model" score={modelScore(ask)} />
                <ScoreChip label="Judge" score={ask.judgeAnswerScore} />
                <ScoreChip label="Why" score={ask.whyScore} />
              </div>
              <div className="ev-chips ev-meta-chips">
                {effectiveCaseType && <span className="ev-chip">Case: {caseTypeLabel(effectiveCaseType)}</span>}
                {ask.matchKind && <span className="ev-chip">Match: {matchKindLabel(ask.matchKind)}</span>}
                {ask.routingEvidence && <span className="ev-chip">Evidence: {routingEvidenceLabel(ask.routingEvidence)}</span>}
                {ask.correlationConfidence && <span className="ev-chip">Correlation: {ask.correlationConfidence}</span>}
                {daxCpuMs !== null && <span className="ev-chip">DAX CPU: {duration(daxCpuMs)}</span>}
                {effectivePersona && <span className="ev-chip">Persona: {effectivePersona}</span>}
              </div>
              <dl className="ev-facts">
                <dt>Scored by</dt><dd>{backendLabel(ask.backend)}</dd>
                <dt>Expected</dt>
                <dd>
                  {formatExpected(ask, questionRow)} from <b>{ask.expectedArtifact || questionRow?.expectedArtifact || '–'}</b> ({ask.expectedModel || questionRow?.expectedModel || '–'})
                  {questionRow?.expectedAnswer && ask.expectedValue !== null && (
                    <div className="ev-muted">{questionRow.expectedAnswer}</div>
                  )}
                </dd>
                <dt>Copilot answered</dt><dd>{ask.answerPreview || ask.error || '–'}</dd>
                <dt>Value found</dt><dd>{num(ask.extractedValue, 4)}{ask.valueErrorPct !== null && ` (${num(ask.valueErrorPct, 2)}% off)`}</dd>
                <dt>Cited</dt><dd>{ask.citedArtifacts || 'nothing'}</dd>
                <dt>Fabric IQ queried</dt><dd>{ask.queriedModels || (ask.traceStatus === 'disabled' ? 'DAX capture off' : traceObserved(ask) ? 'query details not available' : 'DAX evidence not available')} <span className="ev-muted">({ask.traceStatus || 'missing'}{ask.traceStatus === 'observed' ? ' · time-window heuristic' : ''})</span></dd>
                <dt>Copilot's 'why'</dt><dd className="ev-pre">{stripFences(ask.whyPreview) || '–'}</dd>
                {ask.reasons && (<><dt>Why it failed</dt><dd>{ask.reasons.split(' | ').map((r) => <div key={r}>{r}</div>)}</dd></>)}
                {ask.judgeNotes && (<><dt>Judge notes</dt><dd>{ask.judgeNotes.split(' | ').map((r) => <div key={r}>{r}</div>)}</dd></>)}
              </dl>
            </Card>
            <Card title="Ask timeline and DAX">
              <Timeline bars={askTimeline(ask, queries)} />
              <p className="ev-note">Observed DAX is heuristic time-window evidence, not a guarantee that all queries or their order were captured. Legacy sample status “complete” remains readable.</p>
              {dax.length === 0 && <p className="ev-note">{traceObserved(ask) ? 'No DAX detail rows are available for this ask in this load.' : 'DAX evidence is missing, pending or errored; missing evidence is not a successful model gate.'}</p>}
              {dax.map((q, i) => (
                <details key={`${q.correlationId}-${i}`} open={i === 0}>
                  <summary>{`${q.itemName} · ${duration(q.durationMs)}${q.cpuTimeMs !== null ? ` (CPU ${duration(q.cpuTimeMs)})` : ''} · ended ${duration(q.offsetMs)} after the ask started`}</summary>
                  <pre className="ev-code">{q.dax}</pre>
                </details>
              ))}

              {questionRow?.referenceDax && (
                <div className="ev-ref-dax">
                  <div className="ev-ref-dax-head">
                    <h4 className="ev-subhead">Reference DAX verification</h4>
                    <button
                      type="button"
                      className="ev-primary"
                      onClick={() => void runLiveDax()}
                      disabled={runningDax || !caps.canVerifyDax}
                      title={caps.canVerifyDax
                        ? 'Run reference DAX read-only under your delegated viewer identity'
                        : 'Disabled: add a fabric-semanticmodel connector, install @microsoft/rayfin-connector-fabric-semanticmodel, and re-apply with --full-baas'}
                    >
                      {runningDax ? 'Executing DAX…' : 'Verify Reference DAX Live'}
                    </button>
                  </div>
                  {!caps.canVerifyDax && (
                    <p className="ev-note">
                      Live reference DAX verification is disabled: add a delegated <code>fabric-semanticmodel</code> connector in <code>rayfin/rayfin.yml</code>, install <code>@microsoft/rayfin-connector-fabric-semanticmodel</code>, and re-apply with <code>--full-baas</code>.
                    </p>
                  )}
                  <pre className="ev-code">{questionRow.referenceDax}</pre>
                  {liveDax && (
                    <div className={`ev-dax-result ev-dax-${liveDax.status}`}>
                      <p className="ev-identity-note">
                        Read-only delegated viewer query — does not alter historical run verdicts. {liveDax.identityNote}
                      </p>
                      {liveDax.status === 'success' && liveDax.columns && liveDax.rows ? (
                        <>
                          <div className="ev-muted">
                            Model: <strong>{liveDax.modelName}</strong> · {liveDax.rowCount ?? liveDax.rows.length} row(s){liveDax.durationMs !== undefined ? ` · ${duration(liveDax.durationMs)}` : ''}
                          </div>
                          <table className="ev-table ev-dax-table">
                            <thead>
                              <tr>{liveDax.columns.map((c) => <th key={c}>{c}</th>)}</tr>
                            </thead>
                            <tbody>
                              {liveDax.rows.map((row, ri) => (
                                <tr key={ri}>
                                  {row.map((cell, ci) => (
                                    <td key={ci} className={typeof cell === 'number' ? 'ev-num' : ''}>
                                      {typeof cell === 'number' ? num(cell, 4) : String(cell ?? '–')}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </>
                      ) : (
                        <p className="ev-error">{liveDax.error ?? 'Unable to execute live DAX query.'}</p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </Card>
          </div>

          <Card
            title={`Question remediation notes · ${current.questionId}`}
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
                <h4 className="ev-subhead">Notes for {current.questionId} ({questionNotes.length})</h4>
                {questionNotes.length === 0 ? (
                  <p className="ev-note">No remediation notes recorded for {current.questionId} yet.</p>
                ) : (
                  <ul className="ev-notes-list">
                    {questionNotes.map((n) => (
                      <li key={n.id} className="ev-note-item">
                        <div className="ev-note-meta">
                          <span className={`ev-chip ev-chip-${n.status}`}>{reviewStatusLabel(n.status)}</span>
                          <span className="ev-mono">{n.reviewer}</span>
                          <span className="ev-muted">{n.runId}</span>
                          <span className="ev-muted">{dateTime(new Date(n.createdAt))}</span>
                        </div>
                        <p className="ev-note-body">{n.comment}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <form className="ev-form" onSubmit={(e) => void handleSaveQuestionNote(e)}>
                <h4 className="ev-subhead">Add remediation note ({ask.runId})</h4>
                <div className="ev-form-row">
                  <label>Status
                    <select value={noteStatus} onChange={(e) => setNoteStatus(e.target.value as ReviewNoteStatus)} disabled={!caps.canWriteNotes || savingNote}>
                      <option value="needs_model_fix">Needs Model Fix</option>
                      <option value="investigating">Investigating</option>
                      <option value="approved">Approved</option>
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
                        placeholder="bi.engineer@contoso.com"
                        disabled={!caps.canWriteNotes || savingNote}
                      />
                    </label>
                  )}
                </div>
                <label>Remediation note
                  <textarea
                    rows={2}
                    value={noteComment}
                    onChange={(e) => setNoteComment(e.target.value)}
                    placeholder="Document semantic model metadata fix, synonym update, or verified root cause…"
                    disabled={!caps.canWriteNotes || savingNote}
                  />
                </label>
                <div className="ev-form-actions">
                  <button type="submit" className="ev-primary" disabled={!caps.canWriteNotes || savingNote || !noteComment.trim()}>
                    {savingNote ? 'Saving…' : 'Save note'}
                  </button>
                  {!caps.canWriteNotes && (
                    <span className="ev-note">
                      {caps.hasData
                        ? 'Enable services.functions (`npx rayfin functions init`) and re-apply with --full-baas to save server-stamped notes.'
                        : 'Enable services.data (dialect: mssql) and services.functions (`npx rayfin functions init`), then re-apply with --full-baas to save notes.'}
                    </span>
                  )}
                </div>
                {noteError && <p className="ev-error">{noteError}</p>}
              </form>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
