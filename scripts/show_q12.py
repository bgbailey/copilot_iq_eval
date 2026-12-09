#!/usr/bin/env python3
"""Try Q12 locally with zero tenant setup, logins, packages, Azure resources, or credits.

Reads the synthetic, unscored EMEA fixtures (`samples/captured/chat-emea-fixture.json` and
`samples/captured/agent-emea-fixture.json`) plus `evals/golden_questions.csv`, selects Q12
explicitly by `test_id` and `access_level`, and replays the repository's production
code-only checks (`numeric_match`, `forbidden_terms`, `required_terms`) alongside
citation/source inspection using the Python standard library only.
"""
from __future__ import annotations

import csv
import importlib.util
import inspect
import json
import re
import urllib.parse
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
GOLDEN_CSV = ROOT / "evals" / "golden_questions.csv"
CHAT_FIXTURE = ROOT / "samples" / "captured" / "chat-emea-fixture.json"
AGENT_FIXTURE = ROOT / "samples" / "captured" / "agent-emea-fixture.json"
TARGET_TEST_ID = "Q12"
TARGET_ROLE = "emea"

_MD_LINK_RE = re.compile(r'(?<!!)\[([^\[\]]+)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)')


def _load_evaluator(name: str) -> type:
    py_path = ROOT / "custom-evaluators" / name / f"{name}.py"
    spec = importlib.util.spec_from_file_location(f"show_q12_{name}", py_path)
    if spec is None or spec.loader is None:
        raise ImportError(f"Could not load evaluator {py_path}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    classes = [
        obj
        for _, obj in inspect.getmembers(mod, inspect.isclass)
        if obj.__module__ == mod.__name__ and callable(getattr(obj, "__call__", None))
    ]
    if not classes:
        raise RuntimeError(f"No callable evaluator class found in {py_path}")
    return classes[0]


def _load_golden_row(test_id: str, access_level: str) -> dict[str, str]:
    with GOLDEN_CSV.open("r", encoding="utf-8-sig", newline="") as fh:
        for row in csv.DictReader(fh):
            if (row.get("test_id") or "").strip() == test_id and (row.get("access_level") or "").strip() == access_level:
                return row
    raise LookupError(f"Row ({test_id}, {access_level}) not found in {GOLDEN_CSV}")


def _load_fixture_item(path: Path, test_id: str, access_level: str) -> tuple[dict[str, Any], dict[str, Any]]:
    doc = json.loads(path.read_text(encoding="utf-8"))
    meta = doc.get("metadata") if isinstance(doc, dict) else {}
    for item in doc.get("items") or []:
        ext = (item.get("extensions") or {}).get("com.contoso.eval") or {}
        if str(ext.get("test_id") or "").strip() == test_id and str(ext.get("access_level") or "").strip() == access_level:
            return meta if isinstance(meta, dict) else {}, item
    raise LookupError(f"Item ({test_id}, {access_level}) not found in {path}")


def _extract_urls(text: str) -> list[str]:
    urls: list[str] = []
    for match in _MD_LINK_RE.finditer(text or ""):
        u = match.group(2).strip()
        if u and u not in urls:
            urls.append(u)
    return urls


def _summarize_sources(urls: list[str], diagnostics: dict[str, Any], expected_doc_slug: str) -> tuple[str, str]:
    has_model_link = any(
        (urllib.parse.urlsplit(u).hostname or "").lower() in ("app.fabric.microsoft.com", "app.powerbi.com")
        for u in urls
    )
    has_playbook_link = any(
        (urllib.parse.urlsplit(u).hostname or "").lower().endswith(".sharepoint.com")
        and expected_doc_slug.lower() in urllib.parse.unquote(u).lower()
        for u in urls
    )
    hits = [
        str(hit.get("webUrl") or "")
        for ex in (diagnostics.get("retrieval_executions") or [])
        if isinstance(ex, dict)
        for hit in (ex.get("retrievalHits") or [])
        if isinstance(hit, dict) and hit.get("webUrl")
    ]
    has_playbook_hit = any(expected_doc_slug.lower() in urllib.parse.unquote(h).lower() for h in hits)

    cited_parts = []
    cited_parts.append("Fabric model link cited" if has_model_link else "No certified model link")
    cited_parts.append("SharePoint playbook cited" if has_playbook_link else "No playbook citation")
    obs_note = (
        "SharePoint retrieval hit present in fixture; runtime Fabric model telemetry not observed (Fixture evidence only)"
        if has_playbook_hit
        else "No SharePoint retrieval hit observed in fixture (Fixture evidence only)"
    )
    return "; ".join(cited_parts), obs_note


def _grade_and_print(label: str, fixture_path: Path, golden: dict[str, str]) -> None:
    meta, item = _load_fixture_item(fixture_path, TARGET_TEST_ID, TARGET_ROLE)
    response = str(item.get("response") or "")
    diagnostics = item.get("diagnostics") if isinstance(item.get("diagnostics"), dict) else {}
    raw_scores = item.get("scores")
    input_state = "unscored synthetic fixture" if not raw_scores else "pre-scored synthetic fixture"
    capture_mode = ((meta.get("extensions") or {}).get("com.contoso.eval") or {}).get("capture_mode", "synthetic_fixture")

    nm_cls = _load_evaluator("numeric_match")
    ft_cls = _load_evaluator("forbidden_terms")
    rt_cls = _load_evaluator("required_terms")

    nm_out = nm_cls(
        options={
            "expected_value": float(golden["expected_value"]),
            "unit": golden.get("unit") or "currency",
            "rel_tol": float(golden.get("rel_tol") or 0.005),
            "abs_tol": float(golden.get("abs_tol") or 0.0),
        }
    )(response=response)

    forbidden_terms = [t.strip() for t in (golden.get("forbidden_terms") or "").split(";") if t.strip()]
    forbidden_vals = [float(v.strip()) for v in (golden.get("forbidden_values") or "").split(";") if v.strip()]
    ft_out = ft_cls(options={"terms": forbidden_terms, "forbidden_values": forbidden_vals})(response=response)

    policy_rules = json.loads(golden["policy_rules"]) if (golden.get("policy_rules") or "").strip() else None
    rt_opts: dict[str, Any] = {}
    if policy_rules:
        rt_opts["policy"] = policy_rules
    rt_out = rt_cls(options=rt_opts)(response=response)

    urls = _extract_urls(response)
    cited_summary, obs_summary = _summarize_sources(urls, diagnostics, golden.get("expected_doc_slug") or "")

    rev_ok = nm_out.get("score") == 1
    pol_ok = rt_out.get("score") == 1
    leak_ok = ft_out.get("score") == 1
    overall = "PASS" if (rev_ok and pol_ok and leak_ok) else "FAIL"

    print(f"--- {label} ---")
    print(f"Input source   : {fixture_path.relative_to(ROOT).as_posix()} ({input_state}, capture_mode={capture_mode})")
    print(f"Grading mode   : offline deterministic replay (zero logins, zero Copilot credits, zero LLM cost)")
    print(f"Actual answer  : {response}")
    print(f"Revenue check  : {'PASS' if rev_ok else 'FAIL'} ($3.78M expected) - {nm_out.get('reason')}")
    print(f"Policy check   : {'PASS' if pol_ok else 'FAIL'} (escalate >5.0% to variance-desk@contoso.com within 2 business days) - {rt_out.get('reason')}")
    print(f"Scope/leak chk : {'PASS' if leak_ok else 'FAIL'} - {ft_out.get('reason')}")
    print(f"Sources cited  : {cited_summary}")
    if urls:
        for u in urls:
            print(f"                 - {u}")
    print(f"Observed trace : {obs_summary}")
    headline = "$3.78M: right." if rev_ok else "$3.78M: wrong."
    headline += " Policy: right." if pol_ok else " Policy: wrong."
    if rev_ok and pol_ok:
        headline += " Fixture evidence only."
    print(f"Replay verdict : {overall} -> {headline}")
    print()


def main() -> int:
    golden = _load_golden_row(TARGET_TEST_ID, TARGET_ROLE)
    print("=" * 78)
    print("Contoso Copilot x IQ Eval - Try Q12 Without a Tenant (Offline Fixture Replay)")
    print("=" * 78)
    print(f"Question ID    : {TARGET_TEST_ID} (run-as user role: {TARGET_ROLE} Viewer - NOT reviewer workspace admin)")
    print(f"Prompt         : {golden['question']}")
    print("Expected truth : $3,780,000 ($3.78M) EMEA FY2025 gross revenue; 6.2% variance exceeds 5.0%")
    print("                 -> escalate to variance-desk@contoso.com within 2 business days.")
    print("Provenance     : Both inputs below are synthetic and unscored; verdicts are local replay only.")
    print()

    _grade_and_print("1. Microsoft 365 Copilot Chat (EMEA baseline)", CHAT_FIXTURE, golden)
    _grade_and_print("2. Declarative Agent (Contoso Commercial Insights, EMEA)", AGENT_FIXTURE, golden)

    print("Note: Comparing Chat vs. Agent shows the difference between two front doors; it does not")
    print("prove a fix worked. For before/after proof, keep the same failed question, user, and target,")
    print("change one thing, and rerun with the same data and graders.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
