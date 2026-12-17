import type {
  AnswerRow,
  CheckRow,
  ExpectedRow,
  LiveDaxCheckResult,
  TraceSpanRow,
  TraceTurnRow,
} from '../lib/types';
import { TraceWaterfall } from './TraceWaterfall';

interface AnswerDetailPanelProps {
  row: AnswerRow;
  checks: CheckRow[];
  expected: ExpectedRow | undefined;
  expectedUnavailable: boolean;
  traceTurn: TraceTurnRow | undefined;
  traceSpans: TraceSpanRow[];
  telemetryUnavailable: boolean;
  daxBusy: boolean;
  daxResult: LiveDaxCheckResult | undefined;
  onVerifyDax: (row: AnswerRow, exp: ExpectedRow) => void;
  onAddNote: (row: AnswerRow) => void;
}

function CheckLayerTable({ title, rows }: { title: string; rows: CheckRow[] }) {
  return (
    <div className="rv-box">
      <h4>{title} ({rows.length})</h4>
      {rows.length === 0 ? (
        <p className="rv-muted">No checks recorded in this layer.</p>
      ) : (
        <div className="rv-table-wrap">
          <table className="rv-table">
            <thead>
              <tr>
                <th>Check</th>
                <th>Score</th>
                <th>Result</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((ck, idx) => (
                <tr key={`${ck.answer_id}-${ck.check_name}-${idx}`}>
                  <td className="rv-mono">{ck.check_name}</td>
                  <td className="rv-mono">
                    {ck.score === null ? '—' : ck.score}
                    {ck.threshold === null ? '' : ` / ${ck.threshold}`}
                  </td>
                  <td>
                    <span className={`rv-chip rv-chip-${ck.result}`}>{ck.result}</span>
                  </td>
                  <td>{ck.reason || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function AnswerDetailPanel({
  row,
  checks,
  expected,
  expectedUnavailable,
  traceTurn,
  traceSpans,
  telemetryUnavailable,
  daxBusy,
  daxResult,
  onVerifyDax,
  onAddNote,
}: AnswerDetailPanelProps) {
  const cliChecks = checks.filter((c) => c.check_layer === 'answer_cli');
  const auditChecks = checks.filter((c) => c.check_layer === 'source_audit');

  return (
    <tr>
      <td colSpan={7} className="rv-detail-cell">
        <div className="rv-box" style={{ marginBottom: 12 }}>
          <h4>Prompt</h4>
          <p>{row.prompt}</p>
          {row.error && (
            <p style={{ marginTop: 6, color: 'var(--fail-fg)' }}>Error: {row.error}</p>
          )}
        </div>

        <div className="rv-detail-grid">
          <div className="rv-box">
            <h4>Expected Answer</h4>
            <p>{row.expected_response || '—'}</p>
          </div>
          <div className="rv-box">
            <h4>Copilot&apos;s Answer</h4>
            <p>{row.response || '—'}</p>
          </div>
        </div>

        <div className="rv-detail-grid">
          <CheckLayerTable title="Answer CLI Checks (answer_cli)" rows={cliChecks} />
          <CheckLayerTable title="Source Audit Checks (source_audit)" rows={auditChecks} />
        </div>

        <TraceWaterfall
          row={row}
          turn={traceTurn}
          spans={traceSpans}
          telemetryUnavailable={telemetryUnavailable}
        />

        <div className="rv-actions">
          {expected?.truth_dax && (
            <button
              type="button"
              className="rv-btn rv-btn-sm"
              disabled={daxBusy}
              onClick={() => onVerifyDax(row, expected)}
            >
              {daxBusy ? 'Running Truth DAX...' : 'Verify Truth DAX Live'}
            </button>
          )}
          <button
            type="button"
            className="rv-btn rv-btn-sm rv-btn-primary"
            onClick={() => onAddNote(row)}
          >
            Add Review Note →
          </button>
          {expectedUnavailable && (
            <span className="rv-muted">
              Optional expected table not deployed; live DAX verification hidden.
            </span>
          )}
        </div>

        {daxResult && (
          <div className="rv-box" style={{ marginTop: 10 }}>
            <h4>
              Truth DAX Verification — {daxResult.model} ({daxResult.status}, {daxResult.durationMs} ms)
            </h4>
            <pre className="rv-code">{daxResult.dax}</pre>
            {daxResult.rows.length > 0 && (
              <p className="rv-mono">Returned: {JSON.stringify(daxResult.rows)}</p>
            )}
            {daxResult.error && <p style={{ color: 'var(--fail-fg)' }}>{daxResult.error}</p>}
            <p className="rv-muted" style={{ marginTop: 4 }}>{daxResult.note}</p>
          </div>
        )}
      </td>
    </tr>
  );
}
