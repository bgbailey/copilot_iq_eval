import { Card, Kpi } from '../charts';
import type { ReviewNoteRecord } from '../baasClient';
import { backendLabel, dateTime, duration, pct, targetLabel, wilsonRange } from '../format';
import { backendAgreement, effectiveRunTarget, isLiveSurface, kpis, runSummaries, type RunPoint } from '../metrics';
import type { EvalResultRow, EvalRunRow } from '../generated/contract';
import { reviewStatusLabel } from './Compare';

export function Runs({
  runs,
  points,
  results,
  notes = [],
  onCompareRun,
}: {
  runs: EvalRunRow[];
  points: RunPoint[];
  results: EvalResultRow[];
  notes?: ReviewNoteRecord[];
  onCompareRun?: (runId: string) => void;
}) {
  const agreement = backendAgreement(results);
  const byRun = new Map<string, RunPoint[]>();
  for (const p of points) byRun.set(p.runId, [...(byRun.get(p.runId) ?? []), p]);
  const summaryByRun = new Map(runSummaries(runs, results).map((s) => [s.runId, s]));
  const signOffByRun = new Map<string, ReviewNoteRecord>();
  for (const n of notes) {
    if (n.questionId === null && !signOffByRun.has(n.runId)) {
      signOffByRun.set(n.runId, n);
    }
  }

  return (
    <div className="ev-page">
      <div className="ev-kpis">
        <Kpi label="Runs" value={String(runs.length)} />
        <Kpi label="Live runs" value={String(runs.filter((r) => isLiveSurface(r.surface)).length)} hint="Non-simulated targets" />
        <Kpi label="Option 1 vs Option 2 agreement" value={pct(agreement.rate)} hint={`${agreement.asks} asks scored by both`} />
      </div>
      <Card title="Evaluation runs">
        <div className="ev-table-wrap">
          <table className="ev-table">
            <thead>
              <tr>
                <th>Started</th>
                <th>Run</th>
                <th>Target</th>
                <th>Scored by</th>
                <th>Data</th>
                <th className="ev-num">Asks</th>
                <th className="ev-num">Pass rate</th>
                <th className="ev-num">Wilson 95% CI</th>
                <th className="ev-num">All-pass / pass^k</th>
                <th className="ev-num">p50 / p95</th>
                <th>Sign-off</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => {
                const runId = r.runId ?? '';
                const pts = byRun.get(runId) ?? [];
                const complete = pts.length > 0 && pts.every((p) => p.complete);
                const k = kpis(results.filter((row) => row.runId === runId), complete);
                const summary = summaryByRun.get(runId);
                const signOff = signOffByRun.get(runId);
                return (
                  <tr key={runId}>
                    <td>{dateTime(r.startedUtc)}</td>
                    <td title={runId}>{r.runName}</td>
                    <td>{targetLabel(effectiveRunTarget(r))}</td>
                    <td>{pts.length ? pts.map((p) => <div key={p.backend}>{backendLabel(p.backend)}: {p.complete ? pct(p.passRate) : `incomplete (${p.asks}/${p.expectedAsks ?? '?'} asks)`}</div>) : `${r.evalOption || 'Unknown backend'} · incomplete`}</td>
                    <td>{r.surface === 'simulated' ? <span className="ev-tag">simulated</span> : isLiveSurface(r.surface) ? 'live' : 'unknown'}</td>
                    <td className="ev-num">{k.asks} / {r.askCount ?? '?'}</td>
                    <td className="ev-num">{pct(k.passRate)}<div className="ev-muted">{k.scores} scores</div></td>
                    <td className="ev-num">{complete ? wilsonRange(k.wilsonLow, k.wilsonHigh) : '–'}</td>
                    <td className="ev-num">
                      {complete ? `${pct(summary?.observedAllPassRate ?? k.observedAllPassRate)} / ${pct(summary?.passPowK)}` : '–'}
                      {summary && <div className="ev-muted">k={summary.k}</div>}
                    </td>
                    <td className="ev-num">{duration(k.latencyP50)} / {duration(k.latencyP95)}</td>
                    <td>
                      {signOff ? (
                        <span className={`ev-chip ev-chip-${signOff.status}`} title={`${signOff.reviewer}: ${signOff.comment}`}>
                          {reviewStatusLabel(signOff.status)}
                        </span>
                      ) : (
                        <span className="ev-muted">None</span>
                      )}
                    </td>
                    <td>
                      <div className="ev-row-actions">
                        {onCompareRun && (
                          <button type="button" className="ev-btn-sm" onClick={() => onCompareRun(runId)}>
                            Compare
                          </button>
                        )}
                        {r.foundryReportUrl && (
                          <a href={r.foundryReportUrl} target="_blank" rel="noreferrer">Foundry</a>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
