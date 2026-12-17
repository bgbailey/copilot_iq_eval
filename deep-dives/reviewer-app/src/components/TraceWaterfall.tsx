import type { AnswerRow, TraceSpanRow, TraceTurnRow } from '../lib/types';

interface TraceWaterfallProps {
  row: AnswerRow;
  turn: TraceTurnRow | undefined;
  spans: TraceSpanRow[];
  telemetryUnavailable: boolean;
}

function fmtMs(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return `${Math.round(val).toLocaleString()} ms`;
}

function statusChipClass(status: string): string {
  if (status === 'matched_unique' || status === 'matched_multi' || status === 'matched') {
    return 'rv-chip-pass';
  }
  if (status === 'ambiguous_overlap') return 'rv-chip-fail';
  if (status === 'telemetry_pending' || status === 'none_observed') return 'rv-chip-warn';
  return 'rv-chip-neutral';
}

function layerBadgeLabel(layer: TraceSpanRow['layer']): string {
  if (layer === 'agent') return 'Agent';
  if (layer === 'model') return 'Model';
  if (layer === 'tool') return 'Tool';
  return 'DAX';
}

export function TraceWaterfall({
  row,
  turn,
  spans,
  telemetryUnavailable,
}: TraceWaterfallProps) {
  if (telemetryUnavailable) {
    return (
      <div className="rv-box" style={{ marginBottom: 12 }}>
        <h4>Combined Trace</h4>
        <p className="rv-muted">
          Telemetry tables (<code>trace_turns</code>, <code>trace_spans</code>,{' '}
          <code>telemetry_health</code>) are not deployed in <code>eval_lh</code> yet. Run{' '}
          <code>nb_load_telemetry</code> to enable per-answer traces.
        </p>
      </div>
    );
  }

  if (row.target === 'chat' || turn?.trace_status === 'not_applicable') {
    return (
      <div className="rv-box" style={{ marginBottom: 12 }}>
        <h4>Combined Trace</h4>
        <p className="rv-muted">
          <span className="rv-chip rv-chip-not_applicable">not_applicable</span>{' '}
          Combined agent telemetry applies to live declarative agent runs; Copilot Chat uses windowed
          DAX correlation in Trace the Answer.
        </p>
      </div>
    );
  }

  if (!turn) {
    return (
      <div className="rv-box" style={{ marginBottom: 12 }}>
        <h4>Combined Trace</h4>
        <p className="rv-muted">
          No committed telemetry row found for this answer yet. Run <code>pl_load_telemetry</code> for{' '}
          <code>{row.run_id}</code> to load traces.
        </p>
      </div>
    );
  }

  const orderedSpans = [...spans].sort((a, b) => a.offset_ms - b.offset_ms);
  const maxEndMs = Math.max(
    turn.agent_ms ?? 0,
    ...orderedSpans.map((s) => (s.offset_ms || 0) + (s.duration_ms || 0)),
    1,
  );
  const daxSpans = orderedSpans.filter((s) => s.layer === 'dax');

  return (
    <div className="rv-box" style={{ marginBottom: 12 }}>
      <div className="rv-trace-head">
        <h4>Combined Trace</h4>
        <div className="rv-toolbar">
          <span className={`rv-chip ${statusChipClass(turn.trace_status)}`}>
            trace: {turn.trace_status}
          </span>
          {turn.trace_match_method && (
            <span className="rv-chip rv-chip-info">
              {turn.trace_match_method}
              {turn.trace_confidence ? ` · ${turn.trace_confidence}` : ''}
            </span>
          )}
          <span className={`rv-chip ${statusChipClass(turn.dax_status)}`}>
            dax: {turn.dax_status}
          </span>
          {turn.decoy_model_hit && (
            <span className="rv-chip rv-chip-fail">DECOY MODEL HIT</span>
          )}
          {turn.capture_mode === 'synthetic_fixture' && (
            <span className="rv-chip rv-chip-warn">synthetic_fixture</span>
          )}
        </div>
      </div>

      <div className="rv-trace-metrics">
        <span><strong>Client:</strong> {fmtMs(turn.client_ms)}</span>
        <span><strong>Agent:</strong> {fmtMs(turn.agent_ms)}</span>
        <span><strong>Model:</strong> {fmtMs(turn.model_ms)}</span>
        <span><strong>Tools:</strong> {fmtMs(turn.tool_ms)}</span>
        <span><strong>DAX:</strong> {fmtMs(turn.dax_ms)}</span>
        <span><strong>DAX CPU:</strong> {fmtMs(turn.dax_cpu_ms)}</span>
        <span>
          <strong>Tokens:</strong>{' '}
          {turn.input_tokens !== null || turn.output_tokens !== null
            ? `${(turn.input_tokens ?? 0).toLocaleString()} in / ${(turn.output_tokens ?? 0).toLocaleString()} out`
            : '—'}
        </span>
        {turn.trace_id && (
          <span className="rv-mono rv-muted" title={turn.trace_id}>
            TraceId: {turn.trace_id.slice(0, 16)}
            {turn.trace_id.length > 16 ? '...' : ''}
          </span>
        )}
      </div>

      {turn.trace_status === 'telemetry_pending' && (
        <p className="rv-muted" style={{ marginTop: 8 }}>
          Telemetry is still inside the pending ingestion window. Re-run <code>pl_load_telemetry</code>{' '}
          later to pick up late spans.
        </p>
      )}

      {turn.trace_status === 'ambiguous_overlap' && (
        <p style={{ marginTop: 8, color: 'var(--fail-fg)' }}>
          Refused link: {turn.trace_candidates || 'multiple'} candidate agent runs overlapped this turn
          at the best tier. Re-run with <code>--concurrency 1</code> so one turn is in flight at a time.
        </p>
      )}

      {turn.trace_status === 'none_observed' && (
        <p className="rv-muted" style={{ marginTop: 8 }}>
          No matching agent run was observed for this turn window after the pending period.
        </p>
      )}

      {turn.trace_status === 'telemetry_unconfigured' && (
        <p className="rv-muted" style={{ marginTop: 8 }}>
          Telemetry shortcuts, KQL functions, or cross-Eventhouse access were unconfigured when this run
          loaded.
        </p>
      )}

      {orderedSpans.length > 0 && (
        <div className="rv-wf-list" aria-label="Span timeline waterfall">
          {orderedSpans.map((sp) => {
            const leftPct = Math.min(98, Math.max(0, ((sp.offset_ms || 0) / maxEndMs) * 100));
            const rawWidthPct = ((sp.duration_ms ?? 0) / maxEndMs) * 100;
            const widthPct = Math.min(100 - leftPct, Math.max(2, rawWidthPct));

            return (
              <div key={sp.span_row_id} className="rv-wf-row">
                <div className="rv-wf-label">
                  <span className={`rv-layer-tag rv-layer-${sp.layer}`}>
                    {layerBadgeLabel(sp.layer)}
                  </span>
                  <span className="rv-mono rv-wf-name" title={sp.name}>
                    {sp.name}
                  </span>
                </div>
                <div className="rv-wf-track" title={`+${fmtMs(sp.offset_ms)} · ${fmtMs(sp.duration_ms)}`}>
                  <div
                    className={`rv-wf-bar rv-wf-bar-${sp.layer} ${sp.is_decoy ? 'rv-wf-bar-decoy' : ''}`}
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                  />
                </div>
                <div className="rv-wf-meta rv-mono">
                  {fmtMs(sp.duration_ms)}
                  {sp.layer === 'model' && (sp.input_tokens !== null || sp.output_tokens !== null) && (
                    <span className="rv-muted">
                      {' '}· {(sp.input_tokens ?? 0) + (sp.output_tokens ?? 0)} tok
                    </span>
                  )}
                  {sp.layer === 'dax' && sp.cpu_ms !== null && (
                    <span className="rv-muted"> · CPU {fmtMs(sp.cpu_ms)}</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {daxSpans.length > 0 && (
        <div className="rv-dax-cards">
          {daxSpans.map((dx) => (
            <div
              key={`${dx.span_row_id}-card`}
              className={`rv-dax-card ${dx.is_decoy ? 'rv-dax-card-decoy' : ''}`}
            >
              <div className="rv-dax-card-head">
                <strong>{dx.name}</strong>
                <span className="rv-mono">{fmtMs(dx.duration_ms)} wall</span>
                <span className="rv-mono rv-muted">{fmtMs(dx.cpu_ms)} CPU</span>
                {dx.match_method && (
                  <span className="rv-chip rv-chip-info">
                    {dx.match_method}
                    {dx.confidence ? ` · ${dx.confidence}` : ''}
                  </span>
                )}
                {dx.is_decoy && (
                  <span className="rv-chip rv-chip-fail">Decoy semantic model</span>
                )}
              </div>
              {dx.detail && <pre className="rv-code">{dx.detail}</pre>}
            </div>
          ))}
        </div>
      )}

      {(turn.otel_prompt_text || turn.otel_response_text) && (
        <div className="rv-detail-grid" style={{ marginTop: 12, marginBottom: 0 }}>
          <div className="rv-box">
            <div className="rv-trace-head">
              <h4>What the agent received</h4>
              {turn.prompt_matches_answer !== null && (
                <span
                  className={`rv-chip ${turn.prompt_matches_answer ? 'rv-chip-pass' : 'rv-chip-warn'}`}
                >
                  {turn.prompt_matches_answer ? '✓ Matches golden question' : 'Differs from golden question'}
                </span>
              )}
            </div>
            <p>{turn.otel_prompt_text || '—'}</p>
          </div>
          <div className="rv-box">
            <div className="rv-trace-head">
              <h4>What the agent returned</h4>
              {turn.response_matches_answer !== null && (
                <span
                  className={`rv-chip ${turn.response_matches_answer ? 'rv-chip-pass' : 'rv-chip-warn'}`}
                >
                  {turn.response_matches_answer ? '✓ Matches runevals answer' : 'Differs from runevals answer'}
                </span>
              )}
            </div>
            <p>{turn.otel_response_text || '—'}</p>
            {turn.messages_truncated && (
              <p className="rv-muted" style={{ marginTop: 4 }}>
                Message text truncated at 4,000 characters for SQL analytics storage.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
