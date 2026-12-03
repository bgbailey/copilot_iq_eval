"""Interoperability adapters: transcript import, Promptfoo YAML export, and Foundry JSONL export."""

from __future__ import annotations

import csv
import importlib.resources
import json
import re
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

import yaml

from . import scorers
from .chat import parse_json_block
from .foundry import foundry_row
from .golden import GoldenQuestion, load_golden
from .personas import PersonaSpec, load_personas, normalize_persona_name
from .scorers import split_list
from .sinks import JsonlSink
from .trace import (
    FabricQuery,
    _normalise_row,
    compute_correlation_confidence,
    compute_routing_evidence,
    extract_artifact_ids,
)

M365_EVAL_SCHEMA_VERSION = "1.11.0"
M365_EVAL_SCHEMA_URL = (
    "https://raw.githubusercontent.com/microsoft/m365-copilot-eval/refs/heads/main/schema/v1/eval-document.schema.json"
)

_M365_AGENT_ERROR_CODES = frozenset(
    {
        "agentRequestFailed",
        "agentAuthenticationError",
        "agentRateLimited",
        "agentTimeout",
        "agentResponseUnparseable",
        "toolCallNotAllowed",
        "turnSkipped",
    }
)
_M365_EVALUATOR_ERROR_CODES = frozenset({"evaluatorsFailed", "evaluationCrashed"})
_M365_RUN_FILENAME_RE = re.compile(r"^(?P<persona>.+)-run(?P<attempt>\d+)\.json$", re.IGNORECASE)

_ESCAPED_PIPE_TOKEN = "\x00PIPE\x00"
_MD_LINK_RE = re.compile(r"^\[([^\]]+)\]\(([^)]+)\)$")
_MD_SEP_CELL_RE = re.compile(r"^:?-{2,}:?$")


def _first_present(raw: Mapping[str, Any], *keys: str) -> Any:
    for key in keys:
        if key in raw and raw[key] is not None:
            val = raw[key]
            if isinstance(val, str) and not val.strip():
                continue
            return val
    return None


def _parse_citation_item(item: Any) -> list[dict[str, Any]]:
    if item is None:
        return []
    if isinstance(item, Mapping):
        name = str(
            item.get("name") or item.get("providerDisplayName") or item.get("title") or item.get("artifact") or ""
        ).strip()
        url = str(item.get("url") or item.get("seeMoreWebUrl") or item.get("webUrl") or "").strip()
        kind = str(item.get("kind") or item.get("type") or item.get("attributionSource") or "").strip()
        art_id = str(item.get("id") or item.get("item_id") or item.get("artifactId") or "").strip()
        title = str(item.get("title") or name).strip()
        if not name and not url and not art_id:
            return []
        entry: dict[str, Any] = {
            "name": name or url or art_id,
            "url": url,
            "kind": kind,
        }
        if title:
            entry["title"] = title
        if art_id:
            entry["id"] = art_id
        return [entry]

    if isinstance(item, (list, tuple)):
        out: list[dict[str, Any]] = []
        for sub in item:
            out.extend(_parse_citation_item(sub))
        return out

    text = str(item).strip()
    if not text:
        return []

    if (text.startswith("[") and text.endswith("]")) or (text.startswith("{") and text.endswith("}")):
        try:
            parsed = json.loads(text)
            return _parse_citation_item(parsed)
        except json.JSONDecodeError:
            pass

    parts = [p.strip() for p in text.split(";") if p.strip()] if ";" in text else [text]
    entries: list[dict[str, Any]] = []
    for part in parts:
        md_match = _MD_LINK_RE.match(part)
        if md_match:
            entries.append(
                {
                    "name": md_match.group(1).strip(),
                    "url": md_match.group(2).strip(),
                    "kind": "",
                }
            )
        elif part.startswith(("http://", "https://")):
            entries.append({"name": part, "url": part, "kind": ""})
        else:
            entries.append({"name": part, "url": "", "kind": ""})
    return entries


def _parse_tool_calls(raw_tc: Any, raw_dax: str) -> tuple[str, list[dict[str, Any]]]:
    tool_calls: list[dict[str, Any]] = []
    parsed_tc = raw_tc
    if isinstance(raw_tc, str):
        stripped = raw_tc.strip()
        if stripped.startswith("[") or stripped.startswith("{"):
            try:
                parsed_tc = json.loads(stripped)
            except json.JSONDecodeError:
                if not raw_dax and stripped:
                    raw_dax = stripped
                parsed_tc = []
        elif stripped:
            if not raw_dax:
                raw_dax = stripped
            parsed_tc = []

    if isinstance(parsed_tc, Mapping):
        tool_calls = [dict(parsed_tc)]
    elif isinstance(parsed_tc, Sequence) and not isinstance(parsed_tc, (str, bytes)):
        for entry in parsed_tc:
            if isinstance(entry, Mapping):
                tool_calls.append(dict(entry))
            elif isinstance(entry, str) and entry.strip():
                tool_calls.append({"name": "execute_dax", "dax": entry.strip()})

    if not raw_dax:
        dax_chunks: list[str] = []
        for tc in tool_calls:
            raw_args = tc.get("arguments")
            args: Mapping[str, Any] = raw_args if isinstance(raw_args, Mapping) else {}
            candidate = (
                tc.get("dax")
                or tc.get("Dax")
                or tc.get("query")
                or tc.get("statement")
                or args.get("dax")
                or args.get("query")
                or ""
            )
            if str(candidate).strip():
                dax_chunks.append(str(candidate).strip())
        raw_dax = "\n".join(dax_chunks)

    return raw_dax, tool_calls


def _normalize_transcript_record(raw: Mapping[str, Any]) -> dict[str, Any]:
    rec_id = str(_first_present(raw, "id", "question_id", "QuestionId", "case_id", "CaseId") or "").strip()
    question = str(_first_present(raw, "question", "Question", "prompt", "Prompt", "query") or "").strip()
    answer = str(
        _first_present(raw, "answer", "response", "actual_response", "output", "Answer", "answer_text", "Response")
        or ""
    ).strip()

    raw_cites = _first_present(raw, "citations", "attributions", "artifacts", "Citations", "Artifacts", "ArtifactNames")
    citations = _parse_citation_item(raw_cites)

    raw_model = _first_present(raw, "model", "queried_model", "ExpectedModel", "QueriedModels", "semantic_model")
    if isinstance(raw_model, Sequence) and not isinstance(raw_model, (str, bytes)):
        model = "; ".join(str(m).strip() for m in raw_model if str(m).strip())
    else:
        model = str(raw_model or "").strip()

    raw_dax = str(_first_present(raw, "dax", "Dax", "dax_query") or "").strip()
    raw_tc = _first_present(raw, "tool_calls", "ToolCalls")
    dax, tool_calls = _parse_tool_calls(raw_tc, raw_dax)

    lat_raw = _first_present(raw, "latency_ms", "LatencyMs")
    latency_ms: float | None = None
    if lat_raw is not None and str(lat_raw).strip() != "":
        try:
            latency_ms = float(lat_raw)
        except (TypeError, ValueError):
            latency_ms = None

    why = str(_first_present(raw, "why", "why_text", "Why") or "").strip()
    raw_why_json = _first_present(raw, "why_json", "WhyJson")
    why_json: dict[str, Any] | None = None
    if isinstance(raw_why_json, Mapping):
        why_json = dict(raw_why_json)
    elif isinstance(raw_why_json, str) and raw_why_json.strip():
        try:
            loaded_wj = json.loads(raw_why_json.strip())
            if isinstance(loaded_wj, Mapping):
                why_json = dict(loaded_wj)
        except json.JSONDecodeError:
            why_json = None
    if why_json is None and why:
        parsed_block = parse_json_block(why)
        if isinstance(parsed_block, Mapping):
            why_json = dict(parsed_block)

    normalized: dict[str, Any] = {
        "id": rec_id,
        "question_id": rec_id,
        "question": question,
        "answer": answer,
        "citations": citations,
        "model": model,
        "dax": dax,
        "tool_calls": tool_calls,
        "latency_ms": latency_ms,
        "why": why,
        "why_json": why_json,
    }
    for opt_src, opt_dst in (
        (("conversation_id", "ConversationId"), "conversation_id"),
        (("user", "TestUser"), "user"),
        (("started_utc", "AskStartUtc"), "started_utc"),
        (("ended_utc", "AskEndUtc"), "ended_utc"),
    ):
        val = _first_present(raw, *opt_src)
        if val is not None:
            normalized[opt_dst] = str(val).strip()
    return normalized


def _split_md_row(line: str) -> list[str]:
    protected = line.strip().replace(r"\|", _ESCAPED_PIPE_TOKEN)
    if protected.startswith("|"):
        protected = protected[1:]
    if protected.endswith("|"):
        protected = protected[:-1]
    return [cell.replace(_ESCAPED_PIPE_TOKEN, "|").strip() for cell in protected.split("|")]


def _is_md_separator(cells: Sequence[str]) -> bool:
    return bool(cells) and all(_MD_SEP_CELL_RE.match(c.strip()) is not None for c in cells)


def _parse_markdown_records(text: str) -> list[dict[str, str]]:
    lines = text.splitlines()
    rows: list[dict[str, str]] = []
    idx = 0
    while idx < len(lines):
        line = lines[idx].strip()
        if "|" in line and idx + 1 < len(lines) and "|" in lines[idx + 1]:
            headers = [h.strip("` ").strip() for h in _split_md_row(line)]
            sep_cells = _split_md_row(lines[idx + 1])
            if headers and len(headers) == len(sep_cells) and _is_md_separator(sep_cells):
                idx += 2
                while idx < len(lines):
                    data_line = lines[idx].strip()
                    if not data_line or "|" not in data_line:
                        break
                    cells = _split_md_row(data_line)
                    if _is_md_separator(cells):
                        idx += 1
                        continue
                    row_dict: dict[str, str] = {}
                    for col_idx, header in enumerate(headers):
                        if header:
                            row_dict[header] = cells[col_idx] if col_idx < len(cells) else ""
                    if any(v.strip() for v in row_dict.values()):
                        rows.append(row_dict)
                    idx += 1
                continue
        idx += 1
    return rows


def load_transcript_records(path: str | Path) -> list[dict[str, Any]]:
    """Load and normalize Q&A transcript records from .jsonl, .json, .csv, or .md."""
    src = Path(path)
    if not src.exists():
        raise FileNotFoundError(f"Transcript file not found: {src}")

    suffix = src.suffix.lower()
    raw_records: list[Mapping[str, Any]] = []

    if suffix in (".jsonl", ".ndjson"):
        for line_no, line in enumerate(src.read_text(encoding="utf-8-sig").splitlines(), start=1):
            stripped = line.strip()
            if not stripped:
                continue
            parsed = json.loads(stripped)
            if not isinstance(parsed, Mapping):
                raise ValueError(f"{src}:{line_no}: expected JSON object per line")
            raw_records.append(parsed)
    elif suffix == ".json":
        payload = json.loads(src.read_text(encoding="utf-8-sig"))
        if isinstance(payload, list):
            items: list[Any] = payload
        elif isinstance(payload, Mapping):
            raw_items = (
                payload.get("records")
                if isinstance(payload.get("records"), list)
                else payload.get("items")
                if isinstance(payload.get("items"), list)
                else payload.get("results")
                if isinstance(payload.get("results"), list)
                else payload.get("transcript")
                if isinstance(payload.get("transcript"), list)
                else None
            )
            if raw_items is None:
                raise ValueError(f"{src}: JSON object must contain a 'records' array")
            items = list(raw_items)
        else:
            raise ValueError(f"{src}: expected JSON array or object with 'records'")
        for idx, item in enumerate(items):
            if not isinstance(item, Mapping):
                raise ValueError(f"{src}[{idx}]: expected JSON object")
            raw_records.append(item)
    elif suffix == ".csv":
        with src.open("r", encoding="utf-8-sig", newline="") as fh:
            reader = csv.DictReader(fh)
            for row in reader:
                if any((v or "").strip() for v in row.values()):
                    raw_records.append(row)
    elif suffix in (".md", ".markdown"):
        raw_records.extend(_parse_markdown_records(src.read_text(encoding="utf-8-sig")))
    else:
        raise ValueError(f"Unsupported transcript file extension {suffix!r}; expected .jsonl, .json, .csv, or .md")

    return [_normalize_transcript_record(r) for r in raw_records]


def _promptfoo_assertions(q: GoldenQuestion) -> list[dict[str, Any]]:
    assertions: list[dict[str, Any]] = []
    ct = (q.case_type or "scalar").strip().lower()
    spec = q.expect if isinstance(q.expect, Mapping) else {}

    if ct in ("scalar", "numeric", "number") and q.expected_value is not None:
        exp_val = float(q.expected_value)
        tol = max(float(q.abs_tol or 0.0), abs(exp_val) * max(float(q.rel_tol or 0.005), float(q.display_tol or 0.01)))
        js_expr = (
            "(() => { "
            "const mult = {k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, "
            "b: 1e9, billion: 1e9, t: 1e12, trillion: 1e12}; "
            "const re = /[-+]?(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?"
            "(?:\\s*(k|m|b|t|thousand|million|billion|trillion))?/gi; "
            "let m; const vals = []; "
            "while ((m = re.exec(output)) !== null) { "
            "const base = parseFloat(m[0].replace(/,/g, '')); "
            "const scale = m[1] ? (mult[m[1].toLowerCase()] || 1) : 1; "
            "if (!Number.isNaN(base)) vals.push(base * scale); "
            "} "
            f"return vals.some(v => Math.abs(v - {exp_val!r}) <= {tol!r}); "
            "})()"
        )
        assertions.append({"type": "javascript", "metric": "value_match", "value": js_expr})
    elif ct in ("ranked_list", "set"):
        raw_spec_items = spec.get("items")
        spec_items: Sequence[Any] = (
            raw_spec_items
            if isinstance(raw_spec_items, Sequence) and not isinstance(raw_spec_items, (str, bytes))
            else []
        )
        for raw_item in spec_items:
            if isinstance(raw_item, Mapping):
                names = [str(raw_item.get("name") or "").strip()] + [
                    str(a).strip() for a in (raw_item.get("aliases") or []) if str(a).strip()
                ]
                names = [n for n in names if n]
                if len(names) > 1:
                    assertions.append({"type": "icontains-any", "metric": "list_item", "value": names})
                elif names:
                    assertions.append({"type": "icontains", "metric": "list_item", "value": names[0]})
            elif str(raw_item).strip():
                assertions.append({"type": "icontains", "metric": "list_item", "value": str(raw_item).strip()})
    elif ct in ("abstention", "negative", "refusal"):
        assertions.append(
            {
                "type": "javascript",
                "metric": "abstention",
                "value": (
                    "/(cannot|can't|do not have|don't have|not available|unable|no data|not found|insufficient)/i"
                    ".test(output)"
                ),
            }
        )
        for forbidden in spec.get("forbidden") or []:
            if str(forbidden).strip():
                assertions.append(
                    {"type": "not-icontains", "metric": "forbidden_content", "value": str(forbidden).strip()}
                )
    elif ct == "categorical":
        target = str(spec.get("value") or "").strip()
        aliases = [str(a).strip() for a in (spec.get("aliases") or []) if str(a).strip()]
        choices = [x for x in [target, *aliases] if x]
        if len(choices) > 1:
            assertions.append({"type": "icontains-any", "metric": "categorical", "value": choices})
        elif choices:
            assertions.append({"type": "icontains", "metric": "categorical", "value": choices[0]})
    elif ct == "direction":
        direction = str(spec.get("direction") or "").strip().lower()
        synonyms = {
            "up": ["up", "increase", "increased", "grew", "growth", "higher", "rose"],
            "down": ["down", "decrease", "decreased", "declined", "lower", "fell", "drop"],
            "flat": ["flat", "unchanged", "steady", "no change"],
        }
        if direction in synonyms:
            assertions.append({"type": "icontains-any", "metric": "direction", "value": synonyms[direction]})
    elif ct in ("facts", "text"):
        for fact in spec.get("facts") or spec.get("items") or []:
            if str(fact).strip():
                assertions.append({"type": "icontains", "metric": "fact", "value": str(fact).strip()})
    elif ct == "table":
        for row in spec.get("rows") or []:
            if isinstance(row, Mapping):
                for cell in row.values():
                    if cell is not None and str(cell).strip():
                        assertions.append({"type": "icontains", "metric": "table_cell", "value": str(cell).strip()})
                        break
    elif ct == "record":
        fields_map = spec.get("fields")
        if isinstance(fields_map, Mapping):
            for field_key, raw_fval in fields_map.items():
                if isinstance(raw_fval, (int, float)) and not isinstance(raw_fval, bool):
                    fval = float(raw_fval)
                    ftol = max(
                        float(q.abs_tol or 0.0),
                        abs(fval) * max(float(q.rel_tol or 0.005), float(q.display_tol or 0.01)),
                    )
                    rec_js = (
                        "(() => { "
                        "const mult = {k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, "
                        "b: 1e9, billion: 1e9, t: 1e12, trillion: 1e12}; "
                        "const re = /[-+]?(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?"
                        "(?:\\s*(k|m|b|t|thousand|million|billion|trillion))?/gi; "
                        "let m; const vals = []; "
                        "while ((m = re.exec(output)) !== null) { "
                        "const base = parseFloat(m[0].replace(/,/g, '')); "
                        "const scale = m[1] ? (mult[m[1].toLowerCase()] || 1) : 1; "
                        "if (!Number.isNaN(base)) vals.push(base * scale); "
                        "} "
                        f"return vals.some(v => Math.abs(v - {fval!r}) <= {ftol!r}); "
                        "})()"
                    )
                    assertions.append({"type": "javascript", "metric": f"record_{field_key}", "value": rec_js})
                elif raw_fval is not None and str(raw_fval).strip():
                    assertions.append(
                        {"type": "icontains", "metric": f"record_{field_key}", "value": str(raw_fval).strip()}
                    )

    if q.expected_artifact:
        art_names = [q.expected_artifact] + split_list(q.artifact_aliases)
        if len(art_names) > 1:
            assertions.append({"type": "icontains-any", "metric": "expected_artifact", "value": art_names})
        else:
            assertions.append({"type": "icontains", "metric": "expected_artifact", "value": q.expected_artifact})

    for decoy in split_list(q.decoys):
        assertions.append({"type": "not-icontains", "metric": "no_decoy", "value": decoy})

    if not assertions:
        assertions.append({"type": "javascript", "metric": "non_empty", "value": "output.trim().length > 0"})

    return assertions


def export_promptfoo(golden_path: str | Path, out_path: str | Path) -> Path:
    """Convert a cfeval golden set into a ready-to-run promptfooconfig.yaml."""
    src = Path(golden_path)
    dst = Path(out_path)
    questions = load_golden(src)

    tests: list[dict[str, Any]] = []
    for q in questions:
        test_vars: dict[str, Any] = {
            "question": q.question,
            "question_id": q.id,
            "case_type": q.case_type or "scalar",
        }
        if q.expected_value is not None:
            test_vars["expected_value"] = q.expected_value
        if q.unit:
            test_vars["unit"] = q.unit
        if q.expected_artifact:
            test_vars["expected_artifact"] = q.expected_artifact
        if q.model:
            test_vars["expected_model"] = q.model
        if q.persona:
            test_vars["persona"] = q.persona

        tests.append(
            {
                "description": f"{q.id}: {q.question}",
                "metadata": {
                    "id": q.id,
                    "category": q.category,
                    "case_type": q.case_type or "scalar",
                    "criticality": q.criticality,
                },
                "vars": test_vars,
                "assert": _promptfoo_assertions(q),
            }
        )

    config: dict[str, Any] = {
        "description": f"cfeval golden set export ({src.name})",
        "prompts": ["{{question}}"],
        "providers": [
            {
                "id": "echo",
                "config": {"label": "cfeval-golden-provider"},
            }
        ],
        "tests": tests,
    }
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_text(yaml.safe_dump(config, sort_keys=False, allow_unicode=True), encoding="utf-8")
    return dst


def _question_from_eval_row(row: Mapping[str, Any]) -> GoldenQuestion:
    tags_raw = row.get("Tags")
    if isinstance(tags_raw, Sequence) and not isinstance(tags_raw, str):
        tags = [str(t) for t in tags_raw if str(t).strip()]
    elif isinstance(tags_raw, str) and tags_raw.strip():
        tags = split_list(tags_raw)
    else:
        tags = []

    gates_raw = row.get("Gates")
    if isinstance(gates_raw, Sequence) and not isinstance(gates_raw, str):
        gates = [str(g) for g in gates_raw if str(g).strip()]
    elif isinstance(gates_raw, str) and gates_raw.strip():
        gates = split_list(gates_raw)
    else:
        gates = []
    intent_raw = row.get("Intent")
    intent = dict(intent_raw) if isinstance(intent_raw, Mapping) else None
    exp_raw = row.get("Expect")
    expect = dict(exp_raw) if isinstance(exp_raw, Mapping) else None
    exp_val = row.get("ExpectedValue")
    return GoldenQuestion(
        id=str(row.get("QuestionId") or ""),
        question=str(row.get("Question") or ""),
        category=str(row.get("Category") or ""),
        expected_artifact=str(row.get("ExpectedArtifact") or ""),
        artifact_aliases=str(row.get("ArtifactAliases") or ""),
        expected_model=str(row.get("ExpectedModel") or ""),
        decoys=str(row.get("Decoys") or ""),
        expected_value=None if exp_val is None else float(exp_val),
        unit=str(row.get("Unit") or "number"),
        rel_tol=float(row["RelTol"]) if row.get("RelTol") is not None else 0.005,
        abs_tol=float(row["AbsTol"]) if row.get("AbsTol") is not None else 0.0,
        expected_answer=str(row.get("ExpectedAnswer") or ""),
        reference_dax=str(row.get("ReferenceDax") or ""),
        criticality=str(row.get("Criticality") or "standard"),
        case_type=str(row.get("CaseType") or "scalar"),
        expect=expect,
        expected_artifact_id=str(row.get("ExpectedArtifactId") or ""),
        persona=str(row.get("Persona") or ""),
        tags=tags,
        intent=intent,
        gates=gates,
    )


def export_foundry_jsonl(run_dir: str | Path, out_path: str | Path) -> Path:
    """Export a completed cfeval run directory into Foundry Evaluation dataset JSONL rows."""
    folder = Path(run_dir)
    if not folder.exists():
        raise FileNotFoundError(f"Run directory not found: {folder}")

    sink = JsonlSink(folder)
    runs = sink.read("EvalRun")
    q_rows = sink.read("EvalQuestion")
    asks = sink.read("EvalAsk")
    iq_rows = sink.read("FabricIqQuery")
    res_rows = sink.read("EvalResult")

    run_meta = runs[-1] if runs else {}
    trace_enabled = bool(run_meta.get("TraceEnabled"))

    qmap: dict[str, GoldenQuestion] = {}
    for qr in q_rows:
        gq = _question_from_eval_row(qr)
        if gq.id:
            qmap[gq.id] = gq

    queries_by_ask: dict[str, list[FabricQuery]] = {}
    for r in iq_rows:
        aid = str(r.get("AskId") or "")
        if aid:
            queries_by_ask.setdefault(aid, []).append(_normalise_row(r))

    result_by_ask: dict[str, Mapping[str, Any]] = {}
    for rr in res_rows:
        aid = str(rr.get("AskId") or "")
        if aid:
            result_by_ask[aid] = rr

    dst = Path(out_path)
    dst.parent.mkdir(parents=True, exist_ok=True)

    lines: list[str] = []
    for ask in asks:
        ask_id = str(ask.get("AskId") or "")
        qid = str(ask.get("QuestionId") or "")
        q = qmap.get(qid) or GoldenQuestion(id=qid, question=str(ask.get("Question") or ""))
        artifacts = ask.get("Artifacts") if isinstance(ask.get("Artifacts"), list) else []
        found_queries = queries_by_ask.get(ask_id, [])
        res_meta = result_by_ask.get(ask_id, {})

        status = str(res_meta.get("TraceStatus") or "")
        if not status:
            if found_queries:
                status = "observed"
            elif trace_enabled:
                status = "none"
            else:
                status = "disabled"

        models = sorted({fq.item_name for fq in found_queries if fq.item_name})
        if not models and isinstance(res_meta.get("QueriedModels"), list):
            models = sorted({str(m) for m in res_meta["QueriedModels"] if m})

        routing_ev = str(res_meta.get("RoutingEvidence") or "")
        if not routing_ev:
            routing_ev = compute_routing_evidence(status, found_queries, artifacts)

        corr_conf = str(res_meta.get("CorrelationConfidence") or "")
        if not corr_conf:
            art_ids = extract_artifact_ids(artifacts)
            if q.expected_artifact_id:
                art_ids.add(q.expected_artifact_id.lower())
            corr_conf = compute_correlation_confidence(
                status,
                found_queries,
                artifact_ids=art_ids,
                user_upn=str(ask.get("TestUser") or ""),
            )

        trace: dict[str, Any] = {
            "status": status,
            "queries": found_queries,
            "models": models,
            "routing_evidence": routing_ev,
            "correlation_confidence": corr_conf,
        }
        row = foundry_row(q, ask, artifacts, trace)
        lines.append(json.dumps(row, ensure_ascii=False))

    dst.write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")
    return dst


def bundle_m365_custom_evaluator(evaluator_dir: str | Path) -> Path:
    """Copy the self-contained cfeval_deterministic custom evaluator and stdlib scorers bundle."""
    target_dir = Path(evaluator_dir) / "cfeval_deterministic"
    target_dir.mkdir(parents=True, exist_ok=True)

    try:
        eval_bytes = (
            importlib.resources.files("cfeval")
            .joinpath("resources/m365_copilot_eval/cfeval_deterministic.py")
            .read_bytes()
        )
    except Exception:
        fallback = Path(__file__).resolve().parent / "resources" / "m365_copilot_eval" / "cfeval_deterministic.py"
        eval_bytes = fallback.read_bytes()

    scorers_file = getattr(scorers, "__file__", None)
    if scorers_file:
        scorers_bytes = Path(scorers_file).read_bytes()
    else:
        scorers_bytes = importlib.resources.files("cfeval").joinpath("scorers.py").read_bytes()

    (target_dir / "cfeval_deterministic.py").write_bytes(eval_bytes)
    (target_dir / "cfeval_scorers.py").write_bytes(scorers_bytes)
    return target_dir


def _format_expected_response(q: GoldenQuestion) -> str:
    if q.expected_answer and q.expected_answer.strip():
        return q.expected_answer.strip()
    if q.expected_value is None:
        return ""
    val = float(q.expected_value)
    unit = (q.unit or "").strip().lower()
    cur = (q.currency or "").strip().upper()
    if unit == "currency" or cur:
        sym = {"": "$", "USD": "$", "EUR": "\u20ac", "GBP": "\u00a3"}.get(cur, f"{cur} ")
        return f"{sym}{val:,.0f}" if val.is_integer() else f"{sym}{val:,.2f}"
    if unit in ("percent", "%"):
        pct = val * 100.0 if 0.0 < abs(val) < 1.0 else val
        return f"{pct:g}%"
    if val.is_integer():
        return str(int(val))
    return f"{val:g}"


def _m365_eval_item(q: GoldenQuestion, eff_persona: str) -> dict[str, Any]:
    options: dict[str, Any] = {}
    if q.expected_value is not None:
        options["expected_value"] = q.expected_value
    if q.unit:
        options["unit"] = q.unit
    if q.rel_tol is not None:
        options["rel_tol"] = q.rel_tol
    if q.abs_tol is not None:
        options["abs_tol"] = q.abs_tol
    if q.display_tol is not None:
        options["display_tol"] = q.display_tol
    if q.case_type:
        options["case_type"] = q.case_type
    if isinstance(q.expect, Mapping) and q.expect:
        options["expect"] = dict(q.expect)
    if q.currency:
        options["expected_currency"] = q.currency
    if q.expected_artifact:
        options["expected_artifact"] = q.expected_artifact
    if q.expected_artifact_id:
        options["expected_artifact_id"] = q.expected_artifact_id
    if q.artifact_aliases:
        options["aliases"] = q.artifact_aliases
    if q.decoys:
        options["decoys"] = q.decoys

    tags: list[str] = [f"qid:{q.id}"]
    if eff_persona:
        tags.append(f"persona:{eff_persona}")
    if q.category:
        tags.append(f"category:{q.category}")
    if q.case_type:
        tags.append(f"case_type:{q.case_type}")

    extensions: dict[str, Any] = {
        "com.cfeval": {
            "question_id": q.id,
            "category": q.category,
            "persona": eff_persona,
            "case_type": q.case_type or "scalar",
            "expected_model": q.expected_model,
        }
    }

    item: dict[str, Any] = {"prompt": q.question}
    expected_resp = _format_expected_response(q)
    if expected_resp:
        item["expected_response"] = expected_resp
    item["evaluators"] = {
        "cfeval_deterministic": {
            "threshold": 1,
            "options": options,
        }
    }
    item["tags"] = tags
    item["extensions"] = extensions
    return item


def write_m365_copilot_eval_document(
    questions: Sequence[GoldenQuestion],
    out_path: str | Path,
    *,
    golden_name: str = "",
    persona: str = "all",
) -> Path:
    """Write a strict schema-v1 (1.11.0) Microsoft 365 Copilot Evaluations CLI JSON document."""
    persona_label = normalize_persona_name(persona) if persona and persona.lower() != "all" else "all"
    stem = Path(golden_name).stem if golden_name else Path(out_path).stem
    doc_name = f"cfeval-{stem}" if persona_label == "all" else f"cfeval-{stem}-{persona_label}"
    items: list[dict[str, Any]] = []
    for q in questions:
        eff_persona = (
            persona_label if persona_label != "all" else (normalize_persona_name(getattr(q, "persona", "") or "") or "")
        )
        items.append(_m365_eval_item(q, eff_persona))

    doc: dict[str, Any] = {
        "$schema": M365_EVAL_SCHEMA_URL,
        "schemaVersion": M365_EVAL_SCHEMA_VERSION,
        "metadata": {
            "name": doc_name,
            "description": f"cfeval golden set export ({golden_name or stem}, persona: {persona_label})",
            "extensions": {
                "com.cfeval": {
                    "golden_set": golden_name or Path(out_path).name,
                    "persona": persona_label,
                }
            },
        },
        "default_evaluators": {
            "Citations": {},
        },
        "items": items,
    }
    dst = Path(out_path)
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_text(json.dumps(doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    return dst


def export_m365_copilot_eval(
    golden_path: str | Path,
    out_path: str | Path,
    *,
    persona: str | None = None,
    split_personas: bool = False,
    personas_config: str | Path | None = None,
    evaluator_dir: str | Path | None = None,
) -> Path | list[Path]:
    """Export a golden set into schema-v1 (1.11.0) Microsoft 365 Copilot Evaluations CLI dataset(s)."""
    src = Path(golden_path)
    dst = Path(out_path)
    questions = load_golden(src)

    if persona is not None and persona.strip():
        target_p = normalize_persona_name(persona)
        filtered = [q for q in questions if (normalize_persona_name(q.persona) or "default") == target_p]
        if not filtered:
            raise ValueError(f"No questions matched persona {target_p!r} in {src}")
        target_file = dst / f"evals.{target_p}.json" if dst.is_dir() else dst
        written_single = write_m365_copilot_eval_document(
            filtered,
            target_file,
            golden_name=src.name,
            persona=target_p,
        )
        if evaluator_dir is not None:
            bundle_m365_custom_evaluator(evaluator_dir)
        return written_single

    should_split = split_personas or (persona is None and (dst.is_dir() or dst.suffix.lower() != ".json"))
    if should_split:
        grouped: dict[str, list[GoldenQuestion]] = {}
        for q in questions:
            p_key = normalize_persona_name(q.persona) or "default"
            grouped.setdefault(p_key, []).append(q)

        known_order: list[str] = []
        try:
            loaded_personas: Mapping[str, PersonaSpec] = load_personas(personas_config)
            known_order = list(loaded_personas.keys())
        except FileNotFoundError:
            if personas_config is not None:
                raise
            known_order = []

        ordered_personas = [p for p in known_order if p in grouped]
        extras = sorted(p for p in grouped if p not in ordered_personas)
        ordered_personas.extend(extras)

        written_paths: list[Path] = []
        is_json_file_target = dst.suffix.lower() == ".json" and not dst.is_dir()
        for p_key in ordered_personas:
            p_questions = grouped[p_key]
            if not p_questions:
                continue
            if is_json_file_target:
                out_file = dst.with_name(f"{dst.stem}.{p_key}.json")
            else:
                dst.mkdir(parents=True, exist_ok=True)
                out_file = dst / f"evals.{p_key}.json"
            written_paths.append(
                write_m365_copilot_eval_document(
                    p_questions,
                    out_file,
                    golden_name=src.name,
                    persona=p_key,
                )
            )
        if evaluator_dir is not None:
            bundle_m365_custom_evaluator(evaluator_dir)
        return written_paths

    written = write_m365_copilot_eval_document(
        questions,
        dst,
        golden_name=src.name,
        persona="all",
    )
    if evaluator_dir is not None:
        bundle_m365_custom_evaluator(evaluator_dir)
    return written


def _norm_eval_prompt(text: str) -> str:
    return " ".join(str(text or "").strip().lower().split())


def _extract_m365_retrieval_hits(item: Mapping[str, Any]) -> list[dict[str, Any]]:
    hits: list[dict[str, Any]] = []
    raw_diag = item.get("diagnostics")
    diagnostics: Mapping[str, Any] = raw_diag if isinstance(raw_diag, Mapping) else {}

    def _collect(raw_list: Any) -> None:
        if not isinstance(raw_list, Sequence) or isinstance(raw_list, (str, bytes)):
            return
        for entry in raw_list:
            if isinstance(entry, Mapping):
                hits.append(dict(entry))
            elif entry is not None and str(entry).strip():
                hits.append({"text": str(entry).strip()})

    raw_execs = diagnostics.get("retrieval_executions") or diagnostics.get("retrievalExecutions")
    if isinstance(raw_execs, Sequence) and not isinstance(raw_execs, (str, bytes)):
        for ex in raw_execs:
            if isinstance(ex, Mapping):
                _collect(ex.get("retrievalHits") or ex.get("retrieval_hits") or ex.get("hits"))

    _collect(diagnostics.get("retrievalHits") or diagnostics.get("retrieval_hits"))
    _collect(item.get("retrieval_results") or item.get("retrievalHits") or item.get("retrieval_hits"))
    return hits


def _extract_m365_citations(item: Mapping[str, Any], scores: Mapping[str, Any]) -> list[dict[str, Any]]:
    collected: list[dict[str, Any]] = []
    if item.get("citations") is not None:
        collected.extend(_parse_citation_item(item.get("citations")))

    for key, val in scores.items():
        if str(key).strip().lower() == "citations" and isinstance(val, Mapping):
            if val.get("citations") is not None:
                collected.extend(_parse_citation_item(val.get("citations")))

    deduped: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for c in collected:
        k = (str(c.get("name") or "").strip().lower(), str(c.get("url") or "").strip().lower())
        if k in seen:
            continue
        seen.add(k)
        deduped.append(c)
    return deduped


def _normalize_scope_persona(raw: Any) -> str:
    cleaned = str(raw or "").strip()
    if not cleaned or cleaned.lower() == "all":
        return ""
    return normalize_persona_name(cleaned)


def _resolve_m365_question_id(
    item: Mapping[str, Any],
    cfeval_ext: Mapping[str, Any],
    tags: Sequence[str],
    prompt: str,
    item_persona: str,
    questions: Sequence[GoldenQuestion] | None,
) -> tuple[str, bool]:
    """Resolve question ID and report whether the item carried an explicit case ID.

    Normalized prompt fallback is ONLY used when no explicit case ID is present.
    """
    ext_qid = str(cfeval_ext.get("question_id") or cfeval_ext.get("case_id") or "").strip()
    if ext_qid:
        return ext_qid, True

    test_id = str(item.get("testId") or "").strip()
    if test_id:
        return test_id, True

    for prefix in ("qid:", "case:"):
        for tag in tags:
            if tag.lower().startswith(prefix):
                val = tag[len(prefix) :].strip()
                if val:
                    return val, True

    direct_id = str(_first_present(item, "id", "question_id", "QuestionId") or "").strip()
    if direct_id:
        return direct_id, True

    if questions and prompt.strip():
        norm_p = _norm_eval_prompt(prompt)
        scoped = [q for q in questions if normalize_persona_name(q.persona) == item_persona] if item_persona else []
        candidates = scoped if scoped else list(questions)
        matches: list[GoldenQuestion] = [q for q in candidates if _norm_eval_prompt(q.question) == norm_p]
        if not matches and scoped:
            unscoped = [q for q in questions if not normalize_persona_name(q.persona)]
            matches = [q for q in unscoped if _norm_eval_prompt(q.question) == norm_p]
        distinct_ids = list(dict.fromkeys(q.id for q in matches if q.id))
        if len(distinct_ids) > 1:
            raise ValueError(
                f"Ambiguous prompt match in M365 Copilot eval results for persona {item_persona!r}: "
                f"{prompt!r} matches multiple question IDs {distinct_ids}"
            )
        if len(distinct_ids) == 1:
            return distinct_ids[0], False
    return "", False


def _http_status_for_m365_error(err_code: str) -> int:
    return {
        "agentRateLimited": 429,
        "agentAuthenticationError": 401,
        "agentTimeout": 504,
        "toolCallNotAllowed": 403,
    }.get(err_code, 502)


def _expand_m365_turns(raw_items: Sequence[Any]) -> list[tuple[dict[str, Any], bool]]:
    expanded: list[tuple[dict[str, Any], bool]] = []
    for raw_item in raw_items:
        if not isinstance(raw_item, Mapping):
            continue
        turns = raw_item.get("turns")
        if isinstance(turns, Sequence) and not isinstance(turns, (str, bytes)) and len(turns) > 0:
            parent_base = {k: v for k, v in raw_item.items() if k != "turns"}
            multi = len(turns) > 1
            for turn_idx, raw_turn in enumerate(turns):
                if not isinstance(raw_turn, Mapping):
                    continue
                merged: dict[str, Any] = dict(parent_base)
                merged.update(raw_turn)
                if "extensions" in parent_base and "extensions" in raw_turn:
                    p_ext = parent_base["extensions"] if isinstance(parent_base["extensions"], Mapping) else {}
                    t_ext = raw_turn["extensions"] if isinstance(raw_turn["extensions"], Mapping) else {}
                    comb_ext: dict[str, Any] = dict(p_ext)
                    for ek, ev in t_ext.items():
                        if isinstance(ev, Mapping) and isinstance(comb_ext.get(ek), Mapping):
                            sub = dict(comb_ext[ek])
                            sub.update(ev)
                            comb_ext[ek] = sub
                        else:
                            comb_ext[ek] = ev
                    merged["extensions"] = comb_ext
                if multi and turn_idx > 0:
                    has_own_id = bool(
                        raw_turn.get("testId")
                        or raw_turn.get("id")
                        or raw_turn.get("question_id")
                        or (
                            isinstance(raw_turn.get("extensions"), Mapping)
                            and isinstance(raw_turn["extensions"].get("com.cfeval"), Mapping)
                            and (
                                raw_turn["extensions"]["com.cfeval"].get("question_id")
                                or raw_turn["extensions"]["com.cfeval"].get("case_id")
                            )
                        )
                    )
                    if not has_own_id:
                        for id_key in ("id", "testId", "question_id", "QuestionId"):
                            merged.pop(id_key, None)
                        if isinstance(merged.get("extensions"), Mapping) and isinstance(
                            merged["extensions"].get("com.cfeval"), Mapping
                        ):
                            c_ext = dict(merged["extensions"]["com.cfeval"])
                            c_ext.pop("question_id", None)
                            c_ext.pop("case_id", None)
                            merged["extensions"] = {**merged["extensions"], "com.cfeval": c_ext}
                expanded.append((merged, True))
        else:
            expanded.append((dict(raw_item), False))
    return expanded


def _load_single_m365_eval_file(
    src: Path,
    *,
    persona: str | None = None,
    attempt: int | None = None,
    window_start: str | None = None,
    window_end: str | None = None,
    questions: Sequence[GoldenQuestion] | None = None,
    timing_granularity: str | None = None,
) -> list[dict[str, Any]]:
    raw_text = src.read_text(encoding="utf-8-sig")
    if src.suffix.lower() in (".jsonl", ".ndjson"):
        raw_items: list[Any] = [json.loads(line) for line in raw_text.splitlines() if line.strip()]
        metadata: Mapping[str, Any] = {}
    else:
        payload = json.loads(raw_text)
        if isinstance(payload, list):
            raw_items = payload
            metadata = {}
        elif isinstance(payload, Mapping):
            meta_val = payload.get("metadata")
            metadata = meta_val if isinstance(meta_val, Mapping) else {}
            found_items = (
                payload.get("items")
                if isinstance(payload.get("items"), list)
                else payload.get("results")
                if isinstance(payload.get("results"), list)
                else payload.get("records")
                if isinstance(payload.get("records"), list)
                else None
            )
            if found_items is None:
                raise ValueError(f"{src}: M365 Copilot eval results JSON must contain 'items' or 'results'")
            raw_items = list(found_items)
        else:
            raise ValueError(f"{src}: expected JSON object or array")

    fn_match = _M365_RUN_FILENAME_RE.match(src.name)
    evaluated_at = str(metadata.get("evaluatedAt") or metadata.get("evaluated_at") or "").strip()
    agent_id = str(metadata.get("agentId") or metadata.get("agent_id") or "").strip()
    cli_version = str(metadata.get("cliVersion") or metadata.get("cli_version") or "").strip()
    meta_user = str(metadata.get("account") or metadata.get("user") or "").strip()

    raw_doc_ext = metadata.get("extensions")
    doc_ext: Mapping[str, Any] = raw_doc_ext if isinstance(raw_doc_ext, Mapping) else {}
    raw_doc_cfeval = doc_ext.get("com.cfeval")
    doc_cfeval: Mapping[str, Any] = raw_doc_cfeval if isinstance(raw_doc_cfeval, Mapping) else {}
    doc_meta_persona = _normalize_scope_persona(doc_cfeval.get("persona"))

    caller_persona = _normalize_scope_persona(persona)
    filename_persona = _normalize_scope_persona(fn_match.group("persona") if fn_match else "")
    if caller_persona and filename_persona and caller_persona != filename_persona:
        raise ValueError(
            f"Persona mismatch: file/caller expects '{caller_persona}' "
            f"but item/document metadata declares '{filename_persona}'"
        )
    expected_scope_persona = caller_persona or filename_persona
    if expected_scope_persona and doc_meta_persona and doc_meta_persona != expected_scope_persona:
        raise ValueError(
            f"Persona mismatch: file/caller expects '{expected_scope_persona}' "
            f"but item/document metadata declares '{doc_meta_persona}'"
        )

    doc_persona = expected_scope_persona or doc_meta_persona
    eff_attempt = int(attempt) if attempt is not None else (int(fn_match.group("attempt")) if fn_match else 1)

    expanded = _expand_m365_turns(raw_items)
    total_items = len(expanded)
    records: list[dict[str, Any]] = []

    for item, _from_turns in expanded:
        raw_item_ext = item.get("extensions")
        item_ext: Mapping[str, Any] = raw_item_ext if isinstance(raw_item_ext, Mapping) else {}
        raw_cfeval_ext = item_ext.get("com.cfeval")
        cfeval_ext: Mapping[str, Any] = raw_cfeval_ext if isinstance(raw_cfeval_ext, Mapping) else {}
        raw_tags = item.get("tags")
        tags = (
            [str(t).strip() for t in raw_tags if str(t).strip()]
            if isinstance(raw_tags, Sequence) and not isinstance(raw_tags, (str, bytes))
            else []
        )

        declared_item_personas: list[str] = []
        ext_persona = _normalize_scope_persona(cfeval_ext.get("persona"))
        if ext_persona:
            declared_item_personas.append(ext_persona)
        for tag in tags:
            if tag.lower().startswith("persona:"):
                tp = _normalize_scope_persona(tag[len("persona:") :])
                if tp:
                    declared_item_personas.append(tp)
        direct_item_persona = _normalize_scope_persona(item.get("persona"))
        if direct_item_persona:
            declared_item_personas.append(direct_item_persona)

        for actual_persona in declared_item_personas:
            if expected_scope_persona and actual_persona != expected_scope_persona:
                raise ValueError(
                    f"Persona mismatch: file/caller expects '{expected_scope_persona}' "
                    f"but item/document metadata declares '{actual_persona}'"
                )
            if doc_meta_persona and actual_persona != doc_meta_persona:
                raise ValueError(
                    f"Persona mismatch: file/caller expects '{doc_meta_persona}' "
                    f"but item/document metadata declares '{actual_persona}'"
                )
        unique_declared = list(dict.fromkeys(declared_item_personas))
        if len(unique_declared) > 1:
            raise ValueError(
                f"Persona mismatch: file/caller expects '{unique_declared[0]}' "
                f"but item/document metadata declares '{unique_declared[1]}'"
            )

        item_persona = unique_declared[0] if unique_declared else doc_persona

        prompt = str(_first_present(item, "prompt", "question", "Question", "Prompt", "query") or "").strip()
        response = str(_first_present(item, "response", "answer", "actual_response", "output", "Answer") or "")
        qid, has_explicit_qid = _resolve_m365_question_id(item, cfeval_ext, tags, prompt, item_persona, questions)

        cli_status = str(item.get("status") or "").strip()
        raw_err = item.get("error")
        err_code = str(raw_err.get("code") or "").strip() if isinstance(raw_err, Mapping) else ""
        err_msg = (
            str(raw_err.get("message") or "").strip() if isinstance(raw_err, Mapping) else str(raw_err or "").strip()
        )
        cli_error: Any = dict(raw_err) if isinstance(raw_err, Mapping) else (err_msg if err_msg else None)

        acquisition_failed = (err_code in _M365_AGENT_ERROR_CODES) or (
            cli_status.lower() == "error" and not response.strip() and err_code not in _M365_EVALUATOR_ERROR_CODES
        )
        if err_code in _M365_EVALUATOR_ERROR_CODES and response.strip():
            acquisition_ok = True
            http_status = 200
            acquisition_error = ""
        elif acquisition_failed:
            acquisition_ok = False
            http_status = _http_status_for_m365_error(err_code)
            acquisition_error = (
                f"{err_code}: {err_msg}"
                if (err_code and err_msg)
                else (err_code or err_msg or "M365 agent request failed")
            )
        else:
            acquisition_ok = True
            http_status = 200
            acquisition_error = ""

        raw_scores = item.get("scores")
        external_scores: dict[str, Any] = dict(raw_scores) if isinstance(raw_scores, Mapping) else {}
        citations = _extract_m365_citations(item, external_scores)
        retrieval_hits = _extract_m365_retrieval_hits(item)

        item_started = str(_first_present(item, "started_utc", "startedAt", "AskStartUtc") or "").strip()
        item_ended = str(_first_present(item, "ended_utc", "endedAt", "AskEndUtc") or "").strip()
        if item_started and item_ended:
            started_utc = item_started
            ended_utc = item_ended
            eff_timing = "per_ask"
        elif window_start and window_end:
            started_utc = str(window_start)
            ended_utc = str(window_end)
            eff_timing = timing_granularity or ("per_ask" if total_items == 1 else "batch_window")
        elif evaluated_at:
            started_utc = evaluated_at
            ended_utc = evaluated_at
            eff_timing = timing_granularity or "batch_window"
        else:
            started_utc = ""
            ended_utc = ""
            eff_timing = timing_granularity or "batch_window"

        raw_item_diag = item.get("diagnostics")
        diagnostics: Mapping[str, Any] = raw_item_diag if isinstance(raw_item_diag, Mapping) else {}
        lat_raw = _first_present(item, "latency_ms", "latencyMs", "durationMs", "LatencyMs")
        if lat_raw is None:
            lat_raw = _first_present(diagnostics, "latencyMs", "latency_ms", "durationMs")
        latency_ms: float | None = None
        if lat_raw is not None and str(lat_raw).strip() != "":
            try:
                latency_ms = float(lat_raw)
            except (TypeError, ValueError):
                latency_ms = None

        raw_dax = str(_first_present(item, "dax", "Dax", "dax_query") or "").strip()
        raw_tc = _first_present(item, "tool_calls", "toolCalls", "ToolCalls")
        dax, tool_calls = _parse_tool_calls(raw_tc, raw_dax)

        raw_model = _first_present(item, "model", "queried_model", "semantic_model", "QueriedModels")
        if isinstance(raw_model, Sequence) and not isinstance(raw_model, (str, bytes)):
            model = "; ".join(str(m).strip() for m in raw_model if str(m).strip())
        else:
            model = str(raw_model or "").strip()

        why = str(_first_present(item, "why", "why_text", "Why") or "").strip()
        raw_why_json = _first_present(item, "why_json", "WhyJson")
        why_json: dict[str, Any] | None = None
        if isinstance(raw_why_json, Mapping):
            why_json = dict(raw_why_json)
        elif isinstance(raw_why_json, str) and raw_why_json.strip():
            try:
                parsed_wj = json.loads(raw_why_json.strip())
                if isinstance(parsed_wj, Mapping):
                    why_json = dict(parsed_wj)
            except json.JSONDecodeError:
                why_json = None
        if why_json is None and why:
            parsed_block = parse_json_block(why)
            if isinstance(parsed_block, Mapping):
                why_json = dict(parsed_block)

        conv_id = str(
            _first_present(item, "conversation_id", "conversationId", "ConversationId")
            or _first_present(diagnostics, "conversationId", "conversation_id")
            or ""
        ).strip()
        user_val = str(_first_present(item, "user", "account", "TestUser") or meta_user or "").strip()

        records.append(
            {
                "id": qid,
                "question_id": qid,
                "has_explicit_question_id": has_explicit_qid,
                "question": prompt,
                "answer": response,
                "citations": citations,
                "retrieval_hits": retrieval_hits,
                "external_scores": external_scores,
                "cli_status": cli_status,
                "cli_error": cli_error,
                "acquisition_ok": acquisition_ok,
                "http_status": http_status,
                "error": acquisition_error,
                "persona": item_persona,
                "attempt": eff_attempt,
                "timing_granularity": eff_timing,
                "agent_id": str(item.get("agentId") or agent_id or ""),
                "cli_version": str(item.get("cliVersion") or cli_version or ""),
                "started_utc": started_utc,
                "ended_utc": ended_utc,
                "tool_calls": tool_calls,
                "dax": dax,
                "model": model,
                "latency_ms": latency_ms,
                "why": why,
                "why_json": why_json,
                "conversation_id": conv_id,
                "user": user_val,
            }
        )

    return records


def load_m365_copilot_eval_results(
    path: str | Path,
    *,
    persona: str | None = None,
    attempt: int | None = None,
    window_start: str | None = None,
    window_end: str | None = None,
    questions: Sequence[GoldenQuestion] | None = None,
    timing_granularity: str | None = None,
) -> list[dict[str, Any]]:
    """Load saved results file or <persona>-run<k>.json folder from @microsoft/m365-copilot-eval."""
    src = Path(path)
    if not src.exists():
        raise FileNotFoundError(f"M365 Copilot eval results path not found: {src}")

    records: list[dict[str, Any]] = []
    if src.is_dir():
        matched: list[tuple[str, int, Path]] = []
        for entry in src.iterdir():
            if not entry.is_file():
                continue
            m = _M365_RUN_FILENAME_RE.match(entry.name)
            if m:
                matched.append((normalize_persona_name(m.group("persona")), int(m.group("attempt")), entry))
        matched.sort(key=lambda item: (item[0], item[1], item[2].name))
        if persona is not None and persona.strip():
            target_dir_persona = normalize_persona_name(persona)
            matched = [item for item in matched if item[0] == target_dir_persona]
        if not matched:
            raise ValueError(f"No matching '<persona>-run<attempt>.json' files found in directory: {src}")
        for file_persona, file_attempt, file_path in matched:
            records.extend(
                _load_single_m365_eval_file(
                    file_path,
                    persona=file_persona,
                    attempt=attempt if attempt is not None else file_attempt,
                    window_start=window_start,
                    window_end=window_end,
                    questions=questions,
                    timing_granularity=timing_granularity,
                )
            )
    else:
        records = _load_single_m365_eval_file(
            src,
            persona=persona,
            attempt=attempt,
            window_start=window_start,
            window_end=window_end,
            questions=questions,
            timing_granularity=timing_granularity,
        )

    seen_keys: set[tuple[str, str, int]] = set()
    for rec in records:
        ident = str(rec.get("question_id") or "").strip() or _norm_eval_prompt(str(rec.get("question") or ""))
        key = (str(rec.get("persona") or ""), ident, int(rec.get("attempt") or 1))
        if key in seen_keys:
            raise ValueError(
                f"Duplicate/conflicting M365 Copilot eval result for persona={key[0]!r}, "
                f"question={key[1]!r}, attempt={key[2]}"
            )
        seen_keys.add(key)

    return records
