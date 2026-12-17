import { useMemo } from 'react';
import type { AnswerRow, TelemetryHealthRow, TraceTurnRow } from '../lib/types';

interface TelemetryTabProps {
  runIds: string[];
  selectedRunId: string;
  frontDoorFilter: string;
  userFilter: string;
  availableFrontDoors: string[];
  availableUsers: string[];
  answers: AnswerRow[];
  traceTurns: TraceTurnRow[];
  telemetryHealth: TelemetryHealthRow[];
  telemetryUnavailable: boolean;
  isSample: boolean;
  onChangeRunId: (id: string) => void;
  onChangeFrontDoor: (fd: string) => void;
  onChangeUser: (u: string) => void;
  fmtTimestamp: (iso: string) => string;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function fmtMs(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return `${Math.round(val).toLocaleString()} ms`;
}

function fmtPct(num: number, den: number): string {
  if (den <= 0) return '—';
  return `${((num / den) * 100).toFixed(1)}%`;
}

function healthBannerClass(status: TelemetryHealthRow['status'] | undefined): string {
  if (status === 'complete') return 'rv-banner-pass';
  if (status === 'partial' || status === 'pending') return 'rv-banner-warn';
  if (status === 'unconfigured') return 'rv-banner-fail';
  return 'rv-banner-info';
}

export function TelemetryTab({
  runIds,
  selectedRunId,
  frontDoorFilter,
  userFilter,
  availableFrontDoors,
  availableUsers,
  answers,
  traceTurns,
  telemetryHealth,
  telemetryUnavailable,
  isSample,
  onChangeRunId,
  onChangeFrontDoor,
  onChangeUser,
  fmtTimestamp,
}: TelemetryTabProps) {
  const runHealth = useMemo(() => {
    const forRun = telemetryHealth.filter((h) => h.run_id === selectedRunId);
    if (frontDoorFilter === 'all') {
      return forRun.find((h) => h.target === 'agent') ?? forRun[0];
    }
    return forRun.find((h) => h.target === frontDoorFilter);
  }, [telemetryHealth, selectedRunId, frontDoorFilter]);

  const scopedTurns = useMemo(() => {
    return traceTurns
      .filter((t) => t.run_id === selectedRunId)
      .filter((t) => (frontDoorFilter === 'all' ? true : t.target === frontDoorFilter))
      .filter((t) => (userFilter === 'all' ? true : t.access_level === userFilter));
  }, [traceTurns, selectedRunId, frontDoorFilter, userFilter]);

  const scopedAnswers = useMemo(() => {
    return answers
      .filter((a) => a.run_id === selectedRunId)
      .filter((a) => (frontDoorFilter === 'all' ? true : a.target === frontDoorFilter))
      .filter((a) => (userFilter === 'all' ? true : a.access_level === userFilter));
  }, [answers, selectedRunId, frontDoorFilter, userFilter]);

  const applicableTurns = useMemo(
    () => scopedTurns.filter((t) => t.trace_status !== 'not_applicable'),
    [scopedTurns],
  );

  const metrics = useMemo(() => {
    const total = applicableTurns.length;
    const linked = applicableTurns.filter((t) => t.trace_status === 'matched_unique');
    const daxLinked = applicableTurns.filter((t) => t.dax_queries > 0);
    const certHits = applicableTurns.filter((t) => t.certified_model_hit === true).length;
    const decoyHits = applicableTurns.filter((t) => t.decoy_model_hit === true).length;

    const agentDurs = linked.map((t) => t.agent_ms).filter((v): v is number => v !== null);
    const clientDurs = applicableTurns
      .map((t) => t.client_ms)
      .filter((v): v is number => v !== null);
    const tokenTotals = linked
      .filter((t) => t.input_tokens !== null || t.output_tokens !== null)
      .map((t) => (t.input_tokens ?? 0) + (t.output_tokens ?? 0));

    return {
      total,
      linkedCount: linked.length,
      daxLinkedCount: daxLinked.length,
      certHits,
      decoyHits,
      medianAgentMs: median(agentDurs),
      p95ClientMs: percentile(clientDurs, 95),
      medianTokens: median(tokenTotals),
    };
  }, [applicableTurns]);

  const questionRows = useMemo(() => {
    const testIds = [...new Set(applicableTurns.map((t) => t.test_id))].sort();
    const answerById = new Map(scopedAnswers.map((a) => [a.answer_id, a]));

    const rows = testIds.map((tid) => {
      const qTurns = applicableTurns.filter((t) => t.test_id === tid);
      const qAnswers = qTurns
        .map((t) => answerById.get(t.answer_id))
        .filter((a): a is AnswerRow => Boolean(a));
      const passed = qAnswers.filter((a) => a.passed && a.status === 'pass').length;

      const linked = qTurns.filter((t) => t.trace_status === 'matched_unique');
      const medModel = median(linked.map((t) => t.model_ms).filter((v): v is number => v !== null)) ?? 0;
      const medToolExclDax =
        median(
          linked
            .filter((t) => t.tool_ms !== null)
            .map((t) => Math.max(0, (t.tool_ms ?? 0) - (t.dax_ms ?? 0))),
        ) ?? 0;
      const medDax = median(linked.map((t) => t.dax_ms).filter((v): v is number => v !== null)) ?? 0;
      const medOther =
        median(linked.map((t) => t.other_agent_ms).filter((v): v is number => v !== null)) ?? 0;
      const medOverhead =
        median(linked.map((t) => t.client_overhead_ms).filter((v): v is number => v !== null)) ?? 0;
      const totalBarMs = medModel + medToolExclDax + medDax + medOther + medOverhead;

      const hasDecoy = qTurns.some((t) => t.decoy_model_hit === true);
      const hasAmbig = qTurns.some((t) => t.trace_status === 'ambiguous_overlap');
      const hasPending = qTurns.some((t) => t.trace_status === 'telemetry_pending');
      const statusLabel =
        linked.length === qTurns.length && qTurns.length > 0
          ? 'matched_unique'
          : hasAmbig
            ? 'ambiguous_overlap'
            : hasPending
              ? 'telemetry_pending'
              : linked.length > 0
                ? 'partial'
                : qTurns[0]?.trace_status ?? 'none_observed';

      return {
        test_id: tid,
        count: qTurns.length,
        passed,
        answerCount: qAnswers.length,
        medModel,
        medToolExclDax,
        medDax,
        medOther,
        medOverhead,
        totalBarMs,
        hasDecoy,
        statusLabel,
      };
    });

    const maxBarMs = Math.max(...rows.map((r) => r.totalBarMs), 1);
    return { rows, maxBarMs };
  }, [applicableTurns, scopedAnswers]);

  const correlationBreakdown = useMemo(() => {
    const countMethod = (m: string) =>
      applicableTurns.filter((t) => t.trace_status === 'matched_unique' && t.trace_match_method === m)
        .length;
    return {
      methods: [
        { method: 'conversation_id', confidence: 'exact', count: countMethod('conversation_id') },
        { method: 'prompt_user_window', confidence: 'high', count: countMethod('prompt_user_window') },
        { method: 'prompt_window', confidence: 'high', count: countMethod('prompt_window') },
        { method: 'user_window', confidence: 'medium', count: countMethod('user_window') },
        { method: 'window_only', confidence: 'low', count: countMethod('window_only') },
      ],
      ambiguous: applicableTurns.filter((t) => t.trace_status === 'ambiguous_overlap').length,
      noneObserved: applicableTurns.filter((t) => t.trace_status === 'none_observed').length,
      pending: applicableTurns.filter((t) => t.trace_status === 'telemetry_pending').length,
      daxAmbiguous: applicableTurns.filter((t) => t.dax_status === 'ambiguous_overlap').length,
    };
  }, [applicableTurns]);

  return (
    <section className="rv-stack">
      <div className="rv-card">
        <div className="rv-filters">
          <label className="rv-field">
            Run
            <select value={selectedRunId} onChange={(e) => onChangeRunId(e.target.value)}>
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
            <select value={frontDoorFilter} onChange={(e) => onChangeFrontDoor(e.target.value)}>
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
            <select value={userFilter} onChange={(e) => onChangeUser(e.target.value)}>
              <option value="all">All</option>
              {availableUsers.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {telemetryUnavailable ? (
        <div className="rv-banner rv-banner-info">
          <span>
            Combined telemetry tables (<code>trace_turns</code>, <code>trace_spans</code>,{' '}
            <code>telemetry_health</code>) are not deployed in <code>eval_lh</code> yet. Run{' '}
            <code>nb_load_telemetry</code> with <code>setup_only = True</code> and redeploy to activate
            this tab.
          </span>
        </div>
      ) : frontDoorFilter === 'chat' || runHealth?.status === 'not_applicable' ? (
        <div className="rv-banner rv-banner-info">
          <span>
            <strong>not_applicable:</strong>{' '}
            {runHealth?.message ||
              'Agent 365 activity sync covers declarative agent runs only. Switch Front Door to agent (or All) to inspect combined traces; use Trace the Answer for Copilot Chat windowed DAX correlation.'}
          </span>
        </div>
      ) : !runHealth ? (
        <div className="rv-banner rv-banner-info">
          <span>
            No committed <code>telemetry_health</code> row exists for run <code>{selectedRunId}</code>{' '}
            yet. Run <code>pl_load_telemetry</code> to populate combined telemetry.
          </span>
        </div>
      ) : (
        <>
          <div className={`rv-banner ${healthBannerClass(runHealth.status)}`}>
            <div>
              <strong>Telemetry status ({runHealth.target}): {runHealth.status}</strong>
              {runHealth.message ? ` — ${runHealth.message}` : ''}
              {isSample && ' · Synthetic fixture preview'}
            </div>
            <div className="rv-kpi-row" style={{ color: 'inherit' }}>
              <span>
                OTel lag:{' '}
                <strong>
                  {runHealth.otel_lag_min !== null ? `${runHealth.otel_lag_min.toFixed(1)} min` : '—'}
                </strong>
              </span>
              <span>
                DAX lag:{' '}
                <strong>
                  {runHealth.dax_lag_min !== null ? `${runHealth.dax_lag_min.toFixed(1)} min` : '—'}
                </strong>
              </span>
              <span>Committed: {fmtTimestamp(runHealth.committed_utc)}</span>
            </div>
          </div>

          <div className="rv-telemetry-kpis">
            <div className="rv-kpi">
              <div className="rv-kpi-label">Answers with Linked Trace</div>
              <div className="rv-kpi-value">
                {metrics.linkedCount} / {metrics.total}
              </div>
              <div className="rv-kpi-row">
                <span>{fmtPct(metrics.linkedCount, metrics.total)} matched_unique</span>
              </div>
            </div>

            <div className="rv-kpi">
              <div className="rv-kpi-label">Answers with Linked DAX</div>
              <div className="rv-kpi-value">
                {metrics.daxLinkedCount} / {metrics.total}
              </div>
              <div className="rv-kpi-row">
                <span>{fmtPct(metrics.daxLinkedCount, metrics.total)} with attributed DAX</span>
              </div>
            </div>

            <div className="rv-kpi">
              <div className="rv-kpi-label">Certified Model Evidence</div>
              <div className="rv-kpi-value">{metrics.certHits}</div>
              <div className="rv-kpi-row">
                <span>certified model hits</span>
                <span className={`rv-chip ${metrics.decoyHits > 0 ? 'rv-chip-fail' : 'rv-chip-pass'}`}>
                  {metrics.decoyHits} decoy hit{metrics.decoyHits === 1 ? '' : 's'}
                </span>
              </div>
            </div>

            <div className="rv-kpi">
              <div className="rv-kpi-label">Median Agent Time</div>
              <div className="rv-kpi-value">{fmtMs(metrics.medianAgentMs)}</div>
              <div className="rv-kpi-row">
                <span>server invoke_agent p50</span>
              </div>
            </div>

            <div className="rv-kpi">
              <div className="rv-kpi-label">95th Percentile Client Time</div>
              <div className="rv-kpi-value">{fmtMs(metrics.p95ClientMs)}</div>
              <div className="rv-kpi-row">
                <span>workstation turn p95</span>
              </div>
            </div>

            <div className="rv-kpi">
              <div className="rv-kpi-label">Median Tokens / Answer</div>
              <div className="rv-kpi-value">
                {metrics.medianTokens !== null ? Math.round(metrics.medianTokens).toLocaleString() : '—'}
              </div>
              <div className="rv-kpi-row">
                <span>input + output tokens</span>
              </div>
            </div>
          </div>

          <div className="rv-card">
            <div className="rv-card-head">
              <h2>Latency by Question (Medians across Filtered Slices)</h2>
              <div className="rv-legend">
                <span className="rv-legend-item"><i className="rv-swatch rv-seg-model" /> Model</span>
                <span className="rv-legend-item"><i className="rv-swatch rv-seg-tool" /> Tools excl. DAX</span>
                <span className="rv-legend-item"><i className="rv-swatch rv-seg-dax" /> DAX</span>
                <span className="rv-legend-item"><i className="rv-swatch rv-seg-other" /> Other agent</span>
                <span className="rv-legend-item"><i className="rv-swatch rv-seg-overhead" /> Client overhead</span>
              </div>
            </div>

            {questionRows.rows.length === 0 ? (
              <p className="rv-muted">No applicable agent turns match the current filters.</p>
            ) : (
              <div className="rv-table-wrap">
                <table className="rv-table">
                  <thead>
                    <tr>
                      <th>Question</th>
                      <th style={{ width: '48%' }}>Latency Breakdown</th>
                      <th>Total</th>
                      <th>Pass Rate</th>
                      <th>Trace Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {questionRows.rows.map((qr) => {
                      const scale = (ms: number) => `${Math.max(0, (ms / questionRows.maxBarMs) * 100)}%`;
                      return (
                        <tr key={qr.test_id}>
                          <td className="rv-mono">
                            <strong>{qr.test_id}</strong>
                            {qr.hasDecoy && (
                              <span className="rv-chip rv-chip-fail" style={{ marginLeft: 6 }}>
                                decoy
                              </span>
                            )}
                          </td>
                          <td>
                            {qr.totalBarMs <= 0 ? (
                              <span className="rv-muted">No attributed trace timing</span>
                            ) : (
                              <div
                                className="rv-stackbar"
                                title={`Model ${fmtMs(qr.medModel)} · Tools excl. DAX ${fmtMs(qr.medToolExclDax)} · DAX ${fmtMs(qr.medDax)} · Other ${fmtMs(qr.medOther)} · Client overhead ${fmtMs(qr.medOverhead)}`}
                              >
                                {qr.medModel > 0 && (
                                  <span className="rv-seg-model" style={{ width: scale(qr.medModel) }} />
                                )}
                                {qr.medToolExclDax > 0 && (
                                  <span className="rv-seg-tool" style={{ width: scale(qr.medToolExclDax) }} />
                                )}
                                {qr.medDax > 0 && (
                                  <span className="rv-seg-dax" style={{ width: scale(qr.medDax) }} />
                                )}
                                {qr.medOther > 0 && (
                                  <span className="rv-seg-other" style={{ width: scale(qr.medOther) }} />
                                )}
                                {qr.medOverhead > 0 && (
                                  <span className="rv-seg-overhead" style={{ width: scale(qr.medOverhead) }} />
                                )}
                              </div>
                            )}
                          </td>
                          <td className="rv-mono">{qr.totalBarMs > 0 ? fmtMs(qr.totalBarMs) : '—'}</td>
                          <td className="rv-mono">
                            {qr.passed}/{qr.answerCount} ({fmtPct(qr.passed, qr.answerCount)})
                          </td>
                          <td>
                            <span
                              className={`rv-chip ${
                                qr.statusLabel === 'matched_unique'
                                  ? 'rv-chip-pass'
                                  : qr.statusLabel === 'ambiguous_overlap'
                                    ? 'rv-chip-fail'
                                    : 'rv-chip-warn'
                              }`}
                            >
                              {qr.statusLabel}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="rv-detail-grid">
            <div className="rv-card">
              <div className="rv-card-head">
                <h2>Correlation Health</h2>
              </div>
              <div className="rv-table-wrap">
                <table className="rv-table">
                  <thead>
                    <tr>
                      <th>Match Method</th>
                      <th>Confidence</th>
                      <th>Linked Turns</th>
                    </tr>
                  </thead>
                  <tbody>
                    {correlationBreakdown.methods.map((m) => (
                      <tr key={m.method}>
                        <td className="rv-mono">{m.method}</td>
                        <td><span className="rv-chip rv-chip-info">{m.confidence}</span></td>
                        <td className="rv-mono">{m.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="rv-kpi-row" style={{ marginTop: 12 }}>
                <span className="rv-chip rv-chip-fail">
                  ambiguous_overlap: {correlationBreakdown.ambiguous}
                </span>
                <span className="rv-chip rv-chip-warn">
                  telemetry_pending: {correlationBreakdown.pending}
                </span>
                <span className="rv-chip rv-chip-neutral">
                  none_observed: {correlationBreakdown.noneObserved}
                </span>
                {correlationBreakdown.daxAmbiguous > 0 && (
                  <span className="rv-chip rv-chip-fail">
                    dax ambiguous: {correlationBreakdown.daxAmbiguous}
                  </span>
                )}
              </div>
            </div>

            <div className="rv-card">
              <div className="rv-card-head">
                <h2>How Links Are Made</h2>
              </div>
              <p className="rv-muted" style={{ marginTop: 0 }}>
                Agent spans carry an OpenTelemetry <code>TraceId</code>, while <code>runevals</code>{' '}
                turns and Power BI <code>SemanticModelLogs</code> do not share a single correlation ID.
                Every link uses the highest-evidence tier available and refuses ambiguous overlaps rather
                than guessing:
              </p>
              <ul className="rv-how-list">
                <li>
                  <strong>Turn → Agent run:</strong> <code>conversation_id</code> (exact, opt-in) →{' '}
                  <code>prompt_user_window</code> (high) → <code>prompt_window</code> (high) →{' '}
                  <code>user_window</code> (medium) → <code>window_only</code> (low), inside{' '}
                  <code>[turn ± 3 s]</code>.
                </li>
                <li>
                  <strong>Agent run → DAX:</strong> <code>dax_text</code> (exact) →{' '}
                  <code>tool_window</code> (high, <code>± 2 s</code>) → <code>agent_window</code>{' '}
                  (medium, <code>± 2 s</code>) → <code>turn_window</code> (medium, <code>± 3 s</code>),
                  matched on <code>ExecutingUser</code>.
                </li>
                <li>
                  <strong>Durations only:</strong> Overlapping spans are merged with an interval union;
                  client and server clocks are never subtracted directly, and multi-core VertiPaq{' '}
                  <code>CpuTimeMs</code> stays separate from wall time.
                </li>
              </ul>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
