"""Self-contained, accessible HTML5 report renderer for cfeval run folders."""

from __future__ import annotations

import html
import json
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

from .sinks import JsonlSink
from .stats import compare_runs, summarize_run_stats

_CSS = """
:root {
  --bg: #f8fafc;
  --surface: #ffffff;
  --border: #cbd5e1;
  --text: #0f172a;
  --muted: #475569;
  --accent: #0f4c81;
  --pass-bg: #dcfce7;
  --pass-fg: #14532d;
  --fail-bg: #fee2e2;
  --fail-fg: #7f1d1d;
  --warn-bg: #fef9c3;
  --warn-fg: #713f12;
  --neutral-bg: #e2e8f0;
  --neutral-fg: #1e293b;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  background: var(--bg);
  color: var(--text);
  line-height: 1.5;
}
main {
  max-width: 1200px;
  margin: 0 auto;
  padding: 2rem 1.5rem 3rem;
}
header {
  margin-bottom: 1.5rem;
}
h1 {
  margin: 0 0 0.25rem;
  font-size: 1.75rem;
}
h2 {
  margin: 2rem 0 0.75rem;
  font-size: 1.25rem;
}
.meta {
  color: var(--muted);
  font-size: 0.92rem;
}
.cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 1rem;
  margin: 1.25rem 0;
}
.card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 1rem 1.15rem;
}
.card-label {
  font-size: 0.82rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  color: var(--muted);
}
.card-value {
  font-size: 1.65rem;
  font-weight: 700;
  margin: 0.25rem 0;
}
.card-sub {
  font-size: 0.85rem;
  color: var(--muted);
}
.banner {
  background: var(--surface);
  border-left: 4px solid var(--accent);
  border-top: 1px solid var(--border);
  border-right: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
  border-radius: 6px;
  padding: 1rem 1.25rem;
  margin: 1.25rem 0;
}
.callout-warn {
  background: var(--warn-bg);
  color: var(--warn-fg);
  border-left: 4px solid #b45309;
  border-top: 1px solid #fde68a;
  border-right: 1px solid #fde68a;
  border-bottom: 1px solid #fde68a;
  border-radius: 6px;
  padding: 0.75rem 1rem;
  margin: 0.75rem 0;
  font-size: 0.92rem;
}
.badge {
  display: inline-block;
  padding: 0.15rem 0.55rem;
  border-radius: 999px;
  font-size: 0.78rem;
  font-weight: 700;
}
.badge-pass { background: var(--pass-bg); color: var(--pass-fg); }
.badge-fail { background: var(--fail-bg); color: var(--fail-fg); }
.badge-warn { background: var(--warn-bg); color: var(--warn-fg); }
.badge-neutral { background: var(--neutral-bg); color: var(--neutral-fg); }
table {
  width: 100%;
  border-collapse: collapse;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
}
th, td {
  text-align: left;
  padding: 0.65rem 0.85rem;
  border-bottom: 1px solid var(--border);
  font-size: 0.9rem;
}
th {
  background: #f1f5f9;
  font-weight: 600;
}
details.ask-row {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  margin-bottom: 0.65rem;
}
details.ask-row > summary {
  cursor: pointer;
  padding: 0.75rem 1rem;
  font-weight: 500;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.6rem;
}
details.ask-row > summary:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.ask-body {
  padding: 0.85rem 1rem 1rem;
  border-top: 1px solid var(--border);
  font-size: 0.9rem;
}
.kv-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 0.6rem 1rem;
  margin-bottom: 0.75rem;
}
.external-scores {
  margin: 0.75rem 0;
}
.external-scores table {
  margin-top: 0.35rem;
}
pre {
  background: #f1f5f9;
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 0.75rem;
  overflow-x: auto;
  font-size: 0.82rem;
  margin: 0.4rem 0 0;
  white-space: pre-wrap;
  word-break: break-word;
}
""".strip()


def _esc(value: Any) -> str:
    if value is None:
        return ""
    return html.escape(str(value), quote=True)


def _fmt_pct(value: Any) -> str:
    if value is None:
        return "n/a"
    try:
        return f"{float(value) * 100.0:.1f}%"
    except (TypeError, ValueError):
        return "n/a"


def _fmt_ms(value: Any) -> str:
    if value is None:
        return "n/a"
    try:
        return f"{float(value):.0f} ms"
    except (TypeError, ValueError):
        return "n/a"


def _verdict_badge_class(verdict: str) -> str:
    v = verdict.upper()
    if v in ("PASS", "PASSED", "OK", "TRUE"):
        return "badge badge-pass"
    if v in ("FAIL", "FAILED", "ERROR", "FALSE"):
        return "badge badge-fail"
    if v in ("INCOMPLETE", "INCONCLUSIVE", "WARN", "SKIP", "SKIPPED"):
        return "badge badge-warn"
    return "badge badge-neutral"


def _target_display(target: str) -> tuple[str, str]:
    normalized = (target or "").strip().lower()
    if normalized in ("copilot-chat", "m365-copilot-chat-graph", "copilot-chat-api"):
        return (
            "copilot-chat (baseline)",
            "Copilot Chat baseline (preview API) — does not reach declarative agents",
        )
    if normalized in ("m365-agent", "wiqd", "wiqd-agent", "work-iq-agent"):
        return (
            "m365-agent",
            "Deployed declarative agent via Work IQ Dev Tools / Evaluations CLI",
        )
    if normalized == "m365-eval-import":
        return (
            "m365-eval-import",
            "Imported Microsoft 365 Copilot Evaluations CLI results",
        )
    return (target, "")


def _load_asks_by_id(folder: Path) -> dict[str, dict[str, Any]]:
    if not folder.exists():
        return {}
    sink = JsonlSink(folder)
    asks_by_id: dict[str, dict[str, Any]] = {}
    for raw in sink.read("EvalAsk"):
        ask = dict(raw)
        aid = str(ask.get("AskId") or "")
        if aid:
            asks_by_id[aid] = ask
    return asks_by_id


def _render_external_scores(external_scores: Any) -> str:
    scores_map: Mapping[str, Any] | None = None
    if isinstance(external_scores, Mapping):
        scores_map = external_scores
    elif isinstance(external_scores, str) and external_scores.strip():
        try:
            decoded = json.loads(external_scores)
        except json.JSONDecodeError:
            decoded = None
        if isinstance(decoded, Mapping):
            scores_map = decoded
    if not scores_map:
        return ""

    rows_html: list[str] = []
    for eval_name, entry in scores_map.items():
        if isinstance(entry, Mapping):
            score_val = entry.get("score")
            count_val = entry.get("count")
            if score_val is not None and count_val is not None:
                score_display = f"{score_val} (count: {count_val})"
            elif score_val is not None:
                score_display = str(score_val)
            elif count_val is not None:
                score_display = str(count_val)
            else:
                score_display = "n/a"

            raw_result = (
                entry.get("result")
                if entry.get("result") not in (None, "")
                else entry.get("verdict")
                if entry.get("verdict") not in (None, "")
                else entry.get("status")
                if entry.get("status") not in (None, "")
                else entry.get("outcome")
            )
            if raw_result not in (None, ""):
                result_display = str(raw_result)
            elif isinstance(entry.get("passed"), bool):
                result_display = "pass" if entry["passed"] else "fail"
            elif entry.get("error") not in (None, ""):
                result_display = "error"
            else:
                result_display = "n/a"

            threshold_val = entry.get("threshold")
            threshold_display = "n/a" if threshold_val is None else str(threshold_val)

            reason_val = str(entry.get("reason") or "").strip()
            error_val = str(entry.get("error") or "").strip()
            if reason_val and error_val:
                reason_display = f"{reason_val} | error: {error_val}"
            elif error_val:
                reason_display = error_val
            elif reason_val:
                reason_display = reason_val
            else:
                reason_display = str(entry.get("explanation") or entry.get("message") or "")
        else:
            score_display = "n/a" if entry is None else str(entry)
            result_display = "n/a"
            threshold_display = "n/a"
            reason_display = ""

        badge_cls = _verdict_badge_class(result_display)
        rows_html.append(
            "<tr>"
            f"<td><code>{_esc(eval_name)}</code></td>"
            f"<td><code>{_esc(score_display)}</code></td>"
            f'<td><span class="{badge_cls}">{_esc(result_display)}</span></td>'
            f"<td><code>{_esc(threshold_display)}</code></td>"
            f"<td>{_esc(reason_display)}</td>"
            "</tr>"
        )

    if not rows_html:
        return ""

    return (
        '<div class="external-scores">'
        "<strong>CLI Evaluator Scores (preserved verbatim):</strong>"
        "<table>"
        "<thead><tr>"
        '<th scope="col">Evaluator</th>'
        '<th scope="col">Score / Count</th>'
        '<th scope="col">Result</th>'
        '<th scope="col">Threshold</th>'
        '<th scope="col">Reason / Error</th>'
        "</tr></thead>"
        f"<tbody>{''.join(rows_html)}</tbody>"
        "</table>"
        "</div>"
    )


def _select_primary_results(
    results: Sequence[Mapping[str, Any]],
    run_row: Mapping[str, Any] | None,
) -> list[dict[str, Any]]:
    if not results:
        return []
    dedup: dict[tuple[str, str], dict[str, Any]] = {}
    backend_order: list[str] = []
    for raw in results:
        row = dict(raw)
        ask_id = str(row.get("AskId") or row.get("QuestionId") or len(dedup))
        backend = str(row.get("Backend") or "fabric-native")
        if backend not in backend_order:
            backend_order.append(backend)
        dedup[(ask_id, backend)] = row

    preferred = str((run_row or {}).get("PrimaryBackend") or "")
    if preferred and any(b == preferred for (_a, b) in dedup):
        chosen_backend = preferred
    elif "fabric-native" in backend_order:
        chosen_backend = "fabric-native"
    else:
        chosen_backend = backend_order[0]

    return [r for (_a, b), r in dedup.items() if b == chosen_backend]


def _load_run_bundle(
    folder: Path,
) -> tuple[dict[str, Any], dict[str, dict[str, Any]], list[dict[str, Any]], dict[str, list[dict[str, Any]]]]:
    if not folder.exists():
        raise FileNotFoundError(f"Run directory not found: {folder}")
    sink = JsonlSink(folder)
    runs = sink.read("EvalRun")
    questions = sink.read("EvalQuestion")
    results = sink.read("EvalResult")
    queries = sink.read("FabricIqQuery")

    run_row = dict(runs[-1]) if runs else {}
    qmap = {str(q.get("QuestionId") or ""): dict(q) for q in questions if q.get("QuestionId")}
    primary_results = _select_primary_results(results, run_row)

    queries_by_ask: dict[str, list[dict[str, Any]]] = {}
    for qr in queries:
        aid = str(qr.get("AskId") or "")
        if aid:
            queries_by_ask.setdefault(aid, []).append(dict(qr))
    return run_row, qmap, primary_results, queries_by_ask


def _format_citations(res: Mapping[str, Any]) -> str:
    names = res.get("CitedArtifactNames")
    if isinstance(names, Sequence) and not isinstance(names, (str, bytes)) and names:
        cleaned = [str(n) for n in names if str(n).strip()]
        if cleaned:
            return ", ".join(cleaned)
    arts = res.get("CitedArtifacts")
    if isinstance(arts, str) and arts.strip():
        return arts.strip()
    if isinstance(arts, Sequence) and not isinstance(arts, (str, bytes)) and arts:
        extracted = [
            str(a.get("name") or a.get("url") or "")
            for a in arts
            if isinstance(a, Mapping) and (a.get("name") or a.get("url"))
        ]
        if extracted:
            return ", ".join(extracted)
    return "None"


def _percentile(values: Sequence[float], p: float) -> float | None:
    if not values:
        return None
    vals = sorted(values)
    k = (len(vals) - 1) * p / 100.0
    lo = int(k)
    hi = min(lo + 1, len(vals) - 1)
    return round(vals[lo] + (vals[hi] - vals[lo]) * (k - lo), 1)


def render_html_report(
    run_dir: str | Path,
    out_path: str | Path | None = None,
    *,
    compare_dir: str | Path | None = None,
) -> Path:
    """Render a self-contained, accessible HTML5 evaluation report for `run_dir`."""
    folder = Path(run_dir)
    dst = Path(out_path) if out_path is not None else folder / "report.html"

    run_row, qmap, result_rows, queries_by_ask = _load_run_bundle(folder)
    asks_by_id = _load_asks_by_id(folder)
    repeats_k = max(
        1,
        int(run_row.get("K") or run_row.get("Repeats") or 0)
        or max((int(r.get("Attempt") or 1) for r in result_rows), default=1),
    )
    stats_rows: list[dict[str, Any]] = []
    for res in result_rows:
        if not str(res.get("Persona") or "").strip():
            aid = str(res.get("AskId") or "")
            qid = str(res.get("QuestionId") or "")
            fallback_persona = str(
                asks_by_id.get(aid, {}).get("Persona") or qmap.get(qid, {}).get("Persona") or ""
            ).strip()
            if fallback_persona:
                enriched = dict(res)
                enriched["Persona"] = fallback_persona
                stats_rows.append(enriched)
                continue
        stats_rows.append(res)
    stats = summarize_run_stats(stats_rows, k=repeats_k)

    comparison: dict[str, Any] | None = None
    compare_run_id = ""
    if compare_dir is not None:
        comp_folder = Path(compare_dir)
        comp_run_row, comp_qmap, comp_results, _comp_queries = _load_run_bundle(comp_folder)
        compare_run_id = str(comp_run_row.get("RunId") or comp_folder.name)
        expected_ids = sorted(set(qmap.keys()) | set(comp_qmap.keys())) or None
        comp_repeats_k = max(
            1,
            int(comp_run_row.get("K") or comp_run_row.get("Repeats") or 0)
            or max((int(r.get("Attempt") or 1) for r in comp_results), default=1),
        )
        planned_attempts = max(repeats_k, comp_repeats_k)
        comparison = compare_runs(
            comp_results,
            result_rows,
            k=planned_attempts,
            expected_question_ids=expected_ids,
            expected_attempts=planned_attempts,
        )

    run_id = str(run_row.get("RunId") or folder.name)
    run_name = str(run_row.get("RunName") or run_id)
    target = str(run_row.get("Target") or "copilot-chat")
    surface = str(run_row.get("Surface") or target)
    target_badge, target_note = _target_display(target)
    is_simulated = surface.strip().lower() in ("simulated", "mock") or target.strip().lower() in ("simulated", "mock")
    is_copilot_chat_baseline = (
        target.strip().lower() in ("copilot-chat", "m365-copilot-chat-graph", "copilot-chat-api") and not is_simulated
    )
    baseline_callout_html = ""
    if is_copilot_chat_baseline:
        baseline_callout_html = (
            '<div class="callout-warn" role="note">'
            "<strong>Copilot Chat baseline:</strong> This run targeted the Microsoft 365 Copilot Chat preview API "
            "(<code>copilot-chat</code>), which does not reach deployed declarative agents. Use "
            "<code>m365-agent</code> (Work IQ Dev Tools / Evaluations CLI) to evaluate a declarative agent."
            "</div>"
        )

    routing_dist: dict[str, int] = {}
    lat_vals: list[float] = []
    for r in result_rows:
        rev = str(r.get("RoutingEvidence") or "").strip()
        if rev:
            routing_dist[rev] = routing_dist.get(rev, 0) + 1
        if str(r.get("Verdict") or "").upper() != "ERROR" and r.get("LatencyMs") is not None:
            try:
                lat_vals.append(float(r["LatencyMs"]))
            except (TypeError, ValueError):
                pass

    if routing_dist:
        dominant_routing = max(routing_dist.items(), key=lambda kv: kv[1])[0]
    else:
        dominant_routing = "citations-only"

    ci_low = float(stats.get("wilson_low") or 0.0)
    ci_high = float(stats.get("wilson_high") or 0.0)
    k_max = int(stats.get("k") or repeats_k)
    pass_at_k = _fmt_pct(stats.get("mean_pass_at_k"))
    pass_hat_k = _fmt_pct(stats.get("mean_pass_pow_k"))
    obs_all_pass = _fmt_pct(stats.get("observed_all_pass_rate"))
    lat_p50 = _fmt_ms(_percentile(lat_vals, 50.0))
    lat_p95 = _fmt_ms(_percentile(lat_vals, 95.0))

    compare_html = ""
    if comparison is not None:
        p_val = float(comparison["mcnemar_p"])
        sig_text = (
            "Statistically significant (p < 0.05)" if comparison["significant"] else "Not significant at alpha=0.05"
        )
        paired_base_pr = comparison.get("paired_baseline_pass_rate", comparison["baseline_pass_rate"])
        paired_cand_pr = comparison.get("paired_candidate_pass_rate", comparison["candidate_pass_rate"])
        delta_pct = float(comparison.get("paired_delta_pass_rate", comparison["delta_pass_rate"])) * 100.0
        regs = ", ".join(_esc(qid) for qid in comparison.get("regressions") or []) or "none"
        imps = ", ".join(_esc(qid) for qid in comparison.get("improvements") or []) or "none"
        incomplete_callout = ""
        if not comparison.get("complete", True):
            missing_cand = ", ".join(_esc(qid) for qid in comparison.get("missing_in_candidate") or []) or "none"
            missing_base = ", ".join(_esc(qid) for qid in comparison.get("missing_in_baseline") or []) or "none"
            incomplete_cand = ", ".join(_esc(qid) for qid in comparison.get("incomplete_in_candidate") or []) or "none"
            incomplete_base = ", ".join(_esc(qid) for qid in comparison.get("incomplete_in_baseline") or []) or "none"
            planned_att = int(comparison.get("planned_attempts") or repeats_k)
            incomplete_callout = (
                '<div class="callout-warn" role="alert">'
                "<strong>Incomplete comparison:</strong> baseline and candidate runs do not cover the same "
                f"question set or planned attempts (k={planned_att}). Paired delta is computed strictly over "
                f"{int(comparison['paired_count'])} shared questions. "
                f"<strong>Missing in candidate:</strong> <code>{missing_cand}</code> &middot; "
                f"<strong>Missing in baseline:</strong> <code>{missing_base}</code> &middot; "
                f"<strong>Incomplete attempts in candidate (&lt;{planned_att}):</strong> "
                f"<code>{incomplete_cand}</code> &middot; "
                f"<strong>Incomplete attempts in baseline (&lt;{planned_att}):</strong> "
                f"<code>{incomplete_base}</code>"
                "</div>"
            )
        compare_html = (
            '<section class="banner" aria-label="Baseline comparison">'
            f"<h2>Baseline vs Candidate Comparison (McNemar Exact Test)</h2>"
            f"{incomplete_callout}"
            f"<p><strong>Baseline:</strong> <code>{_esc(compare_run_id)}</code> "
            f"({_fmt_pct(paired_base_pr)} paired / {_fmt_pct(comparison['baseline_pass_rate'])} overall) &rarr; "
            f"<strong>Candidate:</strong> <code>{_esc(run_id)}</code> "
            f"({_fmt_pct(paired_cand_pr)} paired / {_fmt_pct(comparison['candidate_pass_rate'])} overall, "
            f"paired delta {delta_pct:+.1f} pp across {int(comparison['paired_count'])} paired questions)</p>"
            f"<p><strong>McNemar p-value:</strong> <code>{p_val:.4f}</code> ({_esc(sig_text)}) &middot; "
            f"<strong>Improvements (0&rarr;1):</strong> {int(comparison['c'])} ({imps}) &middot; "
            f"<strong>Regressions (1&rarr;0):</strong> {int(comparison['b'])} ({regs})</p>"
            "</section>"
        )

    persona_section_html = ""
    by_persona = stats.get("by_persona") or {}
    if by_persona:
        persona_rows_html: list[str] = []
        for persona_name, p_data in by_persona.items():
            p_low = float(p_data.get("wilson_low") or 0.0)
            p_high = float(p_data.get("wilson_high") or 0.0)
            persona_rows_html.append(
                "<tr>"
                f"<td>{_esc(persona_name)}</td>"
                f"<td>{int(p_data.get('question_count') or 0)}</td>"
                f"<td>{int(p_data.get('total_asks') or 0)}</td>"
                f"<td>{int(p_data.get('passed_asks') or 0)}</td>"
                f"<td>{_fmt_pct(p_data.get('pass_rate'))}</td>"
                f"<td>{_fmt_pct(p_data.get('mean_pass_pow_k'))}</td>"
                f"<td>{_fmt_pct(p_data.get('observed_all_pass_rate'))}</td>"
                f"<td>[{p_low:.3f}, {p_high:.3f}]</td>"
                "</tr>"
            )
        persona_section_html = (
            '<section aria-label="Persona breakdown">'
            "<h2>Access Level (Persona) Breakdown</h2>"
            "<table>"
            "<thead>"
            "<tr>"
            '<th scope="col">Access Level (Persona)</th>'
            '<th scope="col">Questions</th>'
            '<th scope="col">Asks</th>'
            '<th scope="col">Passed</th>'
            '<th scope="col">Pass Rate</th>'
            '<th scope="col">pass^k</th>'
            '<th scope="col">Observed All-Pass</th>'
            '<th scope="col">95% Wilson CI</th>'
            "</tr>"
            "</thead>"
            f"<tbody>{''.join(persona_rows_html)}</tbody>"
            "</table>"
            "</section>"
        )

    cat_rows_html: list[str] = []
    by_cat = stats.get("by_category") or {}
    for cat_name, cat_data in by_cat.items():
        c_low = float(cat_data.get("wilson_low") or 0.0)
        c_high = float(cat_data.get("wilson_high") or 0.0)
        cat_rows_html.append(
            "<tr>"
            f"<td>{_esc(cat_name)}</td>"
            f"<td>{int(cat_data.get('question_count') or 0)}</td>"
            f"<td>{int(cat_data.get('total_asks') or 0)}</td>"
            f"<td>{int(cat_data.get('passed_asks') or 0)}</td>"
            f"<td>{_fmt_pct(cat_data.get('pass_rate'))}</td>"
            f"<td>[{c_low:.3f}, {c_high:.3f}]</td>"
            "</tr>"
        )
    if not cat_rows_html:
        cat_rows_html.append('<tr><td colspan="6">No category results recorded.</td></tr>')

    ask_blocks: list[str] = []
    for res in result_rows:
        ask_id = str(res.get("AskId") or "")
        qid = str(res.get("QuestionId") or "")
        attempt = int(res.get("Attempt") or 1)
        q_meta = qmap.get(qid, {})
        ask_meta = asks_by_id.get(ask_id, {})
        question_text = str(res.get("Question") or q_meta.get("Question") or "")
        verdict_str = str(res.get("Verdict") or "UNKNOWN")
        match_kind = str(res.get("MatchKind") or "n/a")
        extraction_method = str(res.get("ExtractionMethod") or "n/a")
        routing_ev = str(res.get("RoutingEvidence") or dominant_routing)
        persona_val = str(res.get("Persona") or ask_meta.get("Persona") or q_meta.get("Persona") or "").strip()
        test_user_val = str(res.get("TestUser") or ask_meta.get("TestUser") or "").strip()
        external_scores_raw = (
            ask_meta.get("ExternalScores") if ask_meta.get("ExternalScores") is not None else res.get("ExternalScores")
        )
        external_scores_html = _render_external_scores(external_scores_raw)

        exp_val = res.get("ExpectedValue")
        if exp_val is None:
            exp_display = str(q_meta.get("ExpectedAnswer") or q_meta.get("CaseType") or "n/a")
        else:
            unit_str = str(res.get("Unit") or q_meta.get("Unit") or "")
            exp_display = f"{exp_val} ({unit_str})" if unit_str else str(exp_val)

        ext_val = res.get("ExtractedValue")
        ext_display = "n/a" if ext_val is None else str(ext_val)

        citations_display = _format_citations(res)
        dax_preview = str(res.get("DaxPreview") or "").strip()
        if not dax_preview and ask_id in queries_by_ask:
            dax_preview = "\n\n".join(
                str(q_item.get("Dax") or "") for q_item in queries_by_ask[ask_id] if q_item.get("Dax")
            )[:1500]
        if not dax_preview:
            dax_preview = "No engine DAX captured for this ask."

        answer_text = str(res.get("AnswerPreview") or res.get("Answer") or "")
        reasons = res.get("Reasons") or []
        if isinstance(reasons, list):
            reasons_text = "; ".join(str(r) for r in reasons if str(r).strip())
        else:
            reasons_text = str(reasons)

        persona_kv = f"<div><strong>Persona:</strong> <code>{_esc(persona_val)}</code></div>" if persona_val else ""
        test_user_kv = (
            f"<div><strong>TestUser:</strong> <code>{_esc(test_user_val)}</code></div>" if test_user_val else ""
        )

        ask_blocks.append(
            '<details class="ask-row">'
            "<summary>"
            f'<span class="{_verdict_badge_class(verdict_str)}">{_esc(verdict_str)}</span>'
            f"<span><strong>{_esc(qid)}</strong> (#{attempt}): {_esc(question_text)}</span>"
            f'<span class="badge badge-neutral">{_esc(match_kind)}</span>'
            "</summary>"
            '<div class="ask-body">'
            '<div class="kv-grid">'
            f"<div><strong>MatchKind:</strong> <code>{_esc(match_kind)}</code></div>"
            f"<div><strong>ExtractionMethod:</strong> <code>{_esc(extraction_method)}</code></div>"
            f"<div><strong>Expected vs Extracted:</strong> <code>{_esc(exp_display)}</code> vs "
            f"<code>{_esc(ext_display)}</code></div>"
            f"<div><strong>Routing Evidence:</strong> <code>{_esc(routing_ev)}</code></div>"
            f"<div><strong>Citations:</strong> {_esc(citations_display)}</div>"
            f"{persona_kv}"
            f"{test_user_kv}"
            f"<div><strong>AskId:</strong> <code>{_esc(ask_id)}</code></div>"
            "</div>"
            f"{external_scores_html}"
            f"<div><strong>Answer:</strong><pre>{_esc(answer_text)}</pre></div>"
            + (f"<div><strong>Notes:</strong> {_esc(reasons_text)}</div>" if reasons_text else "")
            + f"<div><strong>DAX Preview:</strong><pre>{_esc(dax_preview)}</pre></div>"
            + "</div></details>"
        )

    if not ask_blocks:
        ask_blocks.append("<p>No ask results recorded in this run.</p>")

    ci_label = f"95% Wilson CI [{ci_low:.3f}, {ci_high:.3f}] ({_fmt_pct(ci_low)} - {_fmt_pct(ci_high)})"
    surface_sub_parts = [
        f"Surface: <code>{_esc(surface)}</code>",
        f'Evidence: <span class="badge badge-neutral">{_esc(dominant_routing)}</span>',
    ]
    if target_note and not is_simulated:
        surface_sub_parts.append(_esc(target_note))
    surface_sub = " &middot; ".join(surface_sub_parts)

    doc = f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>cfeval Report - {_esc(run_name)}</title>
  <style>{_CSS}</style>
</head>
<body>
  <main>
    <header>
      <h1>{_esc(run_name)}</h1>
      <div class="meta">
        Run ID: <code>{_esc(run_id)}</code> &middot;
        Target: <code>{_esc(target_badge)}</code> &middot;
        Questions: {int(stats.get("question_count") or 0)} &middot;
        Scored Asks: {int(stats.get("total_asks") or 0)}
      </div>
    </header>

    <section class="cards" aria-label="Executive summary">
      <div class="card">
        <div class="card-label">Pass Rate</div>
        <div class="card-value">{_fmt_pct(stats.get("pass_rate"))}</div>
        <div class="card-sub">{ci_label}</div>
      </div>
      <div class="card">
        <div class="card-label">Repeatability (k={k_max})</div>
        <div class="card-value">pass@{k_max}: {pass_at_k}</div>
        <div class="card-sub">pass^{k_max}: {pass_hat_k} &middot; observed all-pass: {obs_all_pass}</div>
      </div>
      <div class="card">
        <div class="card-label">Target &amp; Routing Evidence</div>
        <div class="card-value"><span class="badge badge-neutral">{_esc(target_badge)}</span></div>
        <div class="card-sub">{surface_sub}</div>
      </div>
      <div class="card">
        <div class="card-label">Latency</div>
        <div class="card-value">p50: {lat_p50}</div>
        <div class="card-sub">p95: {lat_p95}</div>
      </div>
    </section>

    {baseline_callout_html}

    {compare_html}

    {persona_section_html}

    <section aria-label="Category breakdown">
      <h2>Category Breakdown</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">Category</th>
            <th scope="col">Questions</th>
            <th scope="col">Asks</th>
            <th scope="col">Passed</th>
            <th scope="col">Pass Rate</th>
            <th scope="col">95% Wilson CI</th>
          </tr>
        </thead>
        <tbody>
          {"".join(cat_rows_html)}
        </tbody>
      </table>
    </section>

    <section aria-label="Ask details">
      <h2>Per-Ask Results</h2>
      {"".join(ask_blocks)}
    </section>
  </main>
</body>
</html>
"""
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_text(doc, encoding="utf-8")
    return dst
