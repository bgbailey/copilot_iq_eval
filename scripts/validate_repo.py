#!/usr/bin/env python3
"""Offline CI and workstation validator for the Contoso Copilot x IQ Evaluation Accelerator.

Validates:
1. Eval JSON documents (`evals/*.json`, `samples/**/*.json`) against the pinned v2.1.0 schema.
2. Custom code-only evaluators (`numeric_match`, `forbidden_terms`, `required_terms`) via both
   `custom-evaluators/*/test_cases.json` and built-in edge-case assertions.
3. Contoso seed data integrity (`samples/contoso/seed_contoso.py --verify`) and zero policy
   giveaway leakage into agent instructions, question prompts, or decoy `.docx` files.
4. All `.ipynb` notebooks (valid JSON + `ast.parse` on every Python code cell).
5. All relative Markdown links across README, quickstart, docs, deep-dives, agent, fabric, and microsoft-iq-demo.
6. Repo hygiene: zero legacy v1/banned tool strings outside CHANGELOG.md, zero hardcoded tool
   or agent IDs in `evals/`, and zero internal tenant/subscription IDs or personal emails.
"""
from __future__ import annotations

import argparse
import ast
import csv
import importlib.util
import inspect
import json
import re
import subprocess
import sys
import urllib.parse
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from typing import Any

import jsonschema

ROOT = Path(__file__).resolve().parents[1]
PINNED_SCHEMA_PATH = ROOT / "scripts" / "schemas" / "eval-document-v2.1.0.schema.json"

SKIP_DIRS = frozenset({".git", ".venv", ".cache", "node_modules", "build", ".mypy_cache", ".pytest_cache", ".ruff_cache", "__pycache__"})
BINARY_EXTS = frozenset({".png", ".jpg", ".jpeg", ".gif", ".ico", ".webp", ".docx", ".zip", ".pyc", ".pyd", ".exe", ".dll", ".pdf", ".woff", ".woff2"})

# Constructed dynamically so this validator file itself never contains literal banned strings.
_BANNED_GLOBAL_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("legacy-cli-name", re.compile(r"\b" + "wi" + "qd" + r"\b", re.IGNORECASE)),
    ("npm-latest-tag", re.compile("@" + "latest" + r"(?![A-Za-z0-9_-])")),
    ("legacy-v1-minor-11", re.compile(r"1\.11" + r"\.0")),
    ("legacy-v1-minor-18", re.compile(r"1\.18" + r"\.0")),
    ("legacy-v1-minor-19", re.compile(r"1\.19" + r"\.0")),
    ("schema-v1-uri", re.compile("schema/" + "v1")),
    ("legacy-consent-script", re.compile("Enable-" + "WorkIQTools" + "ForTenant" + r"\.ps1", re.IGNORECASE)),
    ("removed-cli-path-env", re.compile(r"\bM365_COPILOT_" + r"EVAL_PATH\b")),
    ("internal-microsoft-email-domain", re.compile(r"@" + r"microsoft\.com\b", re.IGNORECASE)),
    ("internal-onmicrosoft-domain", re.compile(r"\.on" + r"microsoft\.com\b", re.IGNORECASE)),
)

_BANNED_EVAL_LITERALS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("hardcoded-tool-AskPowerBI", re.compile(r"\b" + "Ask" + "PowerBI" + r"\b")),
    ("hardcoded-tool-fabriciq", re.compile("fabriciq_" + "Ask" + "PowerBI")),
    ("hardcoded-agent-id", re.compile("T_" + "CONTOSO_")),
    ("hardcoded-tool-call-selection", re.compile(r"\bToolCall" + r"Selection\b")),
    ("hardcoded-tool-call-execution", re.compile(r"\bToolCall" + r"Execution\b")),
    ("hardcoded-default-allowed-tools", re.compile(r"\bdefault_allowed_" + r"tools\b")),
)

_BANNED_INTERNAL_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("internal-managed-env-prefix", re.compile(r"\b(?:ME-)?Mng" + r"Env[A-Za-z0-9_-]*", re.IGNORECASE)),
)

_POLICY_GIVEAWAY_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("policy-code-fin-gov-204", re.compile(r"\bFIN-GOV-204\b", re.IGNORECASE)),
    ("policy-code-disc-tier-2", re.compile(r"\bDISC-TIER-2\b", re.IGNORECASE)),
    ("canary-email", re.compile(r"variance-desk@contoso\.com", re.IGNORECASE)),
    ("fin-gov-204-threshold", re.compile(r"(?<!\d)5(?:\.0)?%")),
    ("fin-gov-204-sla", re.compile(r"\b2\s+business\s+days\b", re.IGNORECASE)),
    ("fin-gov-204-owner", re.compile(r"\bRegional\s+Finance\s+Desk\b", re.IGNORECASE)),
    ("disc-tier-2-threshold", re.compile(r"(?<!\d)15(?:\.0)?%")),
    ("disc-tier-2-owner", re.compile(r"\bVP\s+Commercial\s+Finance\b", re.IGNORECASE)),
)

_EMAIL_RE = re.compile(r"(?<![A-Za-z0-9._%+-/])([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})(?![A-Za-z0-9._%+-])")
_SAFE_EMAIL_DOMAINS = frozenset({"contoso.com", "example.com", "example.org", "fabrikam.com", "users.noreply.github.com"})
_GUID_RE = re.compile(r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b")
_SYNTHETIC_GUID_PREFIXES = (
    "00000000-0000-0000-0000-",
    "00000000-0000-4000-8000-",
    "10000000-0000-4000-8000-",
)

_MD_LINK_RE = re.compile(r"(?<!!)\[[^\]]+\]\(([^)]+)\)")
_FENCE_RE = re.compile(r"^\s*(```|~~~)")


def _iter_tracked_files(root: Path) -> list[Path]:
    proc = subprocess.run(
        ["git", "-C", str(root), "ls-files", "--cached", "--others", "--exclude-standard"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
    )
    if proc.returncode == 0 and proc.stdout.strip():
        files = []
        for rel in proc.stdout.splitlines():
            p = root / rel.strip()
            if p.is_file():
                files.append(p)
        return files
    out: list[Path] = []
    for p in root.rglob("*"):
        if any(part in SKIP_DIRS for part in p.relative_to(root).parts):
            continue
        if p.is_file():
            out.append(p)
    return sorted(out)


def check_eval_schemas(root: Path) -> list[str]:
    errors: list[str] = []
    if not PINNED_SCHEMA_PATH.is_file():
        return [f"Missing pinned schema file: {PINNED_SCHEMA_PATH.relative_to(root)}"]
    schema = json.loads(PINNED_SCHEMA_PATH.read_text(encoding="utf-8"))
    validator = jsonschema.Draft202012Validator(schema)

    candidates: list[Path] = []
    evals_dir = root / "evals"
    if evals_dir.is_dir():
        candidates.extend(sorted(evals_dir.glob("*.json")))
    samples_dir = root / "samples"
    if samples_dir.is_dir():
        for p in sorted(samples_dir.rglob("*.json")):
            if p.name == "manifest.json":
                continue
            candidates.append(p)

    if not candidates:
        return ["No eval JSON files found under evals/ or samples/"]

    validated_count = 0
    for path in candidates:
        rel = path.relative_to(root).as_posix()
        try:
            doc = json.loads(path.read_text(encoding="utf-8"))
        except Exception as exc:
            errors.append(f"{rel}: invalid JSON ({exc})")
            continue
        if not isinstance(doc, dict) or ("items" not in doc and "schemaVersion" not in doc):
            continue
        validated_count += 1
        for err in sorted(validator.iter_errors(doc), key=lambda e: list(e.path))[:5]:
            loc = "/".join(str(x) for x in err.path) or "<root>"
            errors.append(f"{rel} [{loc}]: {err.message}")

    if validated_count == 0:
        errors.append("Zero eval documents validated under evals/ and samples/")
    return errors


def _load_evaluator_class(py_path: Path) -> type:
    spec = importlib.util.spec_from_file_location(f"cfeval_check_{py_path.stem}", py_path)
    if spec is None or spec.loader is None:
        raise ImportError(f"Could not create module spec for {py_path}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    classes = [
        obj
        for _, obj in inspect.getmembers(mod, inspect.isclass)
        if obj.__module__ == mod.__name__ and callable(getattr(obj, "__call__", None))
    ]
    if not classes:
        raise ValueError(f"No callable evaluator class found in {py_path}")
    return classes[0]


def _run_test_cases_file(eval_cls: type, cases_path: Path, rel: str) -> list[str]:
    errors: list[str] = []
    raw = json.loads(cases_path.read_text(encoding="utf-8"))
    if isinstance(raw, list):
        cases = raw
    elif isinstance(raw, dict):
        cases = raw.get("cases") or raw.get("test_cases") or raw.get("tests") or []
    else:
        return [f"{rel}: unsupported test_cases.json root type"]

    for idx, case in enumerate(cases, start=1):
        if not isinstance(case, dict):
            errors.append(f"{rel}[{idx}]: case must be an object")
            continue
        cname = str(case.get("name") or case.get("id") or f"case-{idx}")
        opts = case.get("options") if isinstance(case.get("options"), dict) else {}
        thr = case.get("threshold", 1)
        ev = eval_cls(threshold=thr, options=opts)
        out = ev(
            response=case.get("response", ""),
            prompt=case.get("prompt", ""),
            expected_response=case.get("expected_response", ""),
            context=case.get("context", ""),
        )
        if not isinstance(out, dict):
            errors.append(f"{rel}::{cname}: evaluator returned non-dict {type(out).__name__}")
            continue
        expect_err = bool(case.get("expected_error") or case.get("expect_error") or case.get("expected_result") == "error")
        if expect_err:
            if "error" not in out:
                errors.append(f"{rel}::{cname}: expected error result, got {out}")
            elif case.get("expected_error_contains"):
                needle = str(case["expected_error_contains"])
                if needle not in str(out.get("error", "")):
                    errors.append(f"{rel}::{cname}: expected error containing {needle!r}, got {out}")
            continue
        if "expected_score" in case or "expect_score" in case:
            exp_sc = case.get("expected_score", case.get("expect_score"))
            if out.get("score") != exp_sc:
                errors.append(f"{rel}::{cname}: expected score={exp_sc!r}, got {out}")
        elif "expected_result" in case:
            exp_res = str(case["expected_result"]).strip().lower()
            actual_ok = ("error" not in out) and (float(out.get("score", 0)) >= float(thr))
            if (exp_res == "pass" and not actual_ok) or (exp_res == "fail" and actual_ok):
                errors.append(f"{rel}::{cname}: expected {exp_res!r}, got {out}")
    return errors


def check_custom_evaluators(root: Path) -> list[str]:
    errors: list[str] = []
    ev_root = root / "custom-evaluators"

    # 1. Run any committed test_cases.json files under custom-evaluators/*/
    if ev_root.is_dir():
        for tc_path in sorted(ev_root.glob("*/test_cases.json")):
            ev_name = tc_path.parent.name
            py_path = tc_path.parent / f"{ev_name}.py"
            if not py_path.is_file():
                errors.append(f"custom-evaluators/{ev_name}: found test_cases.json but missing {ev_name}.py")
                continue
            try:
                ev_cls = _load_evaluator_class(py_path)
                errors.extend(_run_test_cases_file(ev_cls, tc_path, tc_path.relative_to(root).as_posix()))
            except Exception as exc:
                errors.append(f"custom-evaluators/{ev_name}: failed running test_cases.json ({exc})")

    # 2. Built-in unit tests for numeric_match
    nm_path = ev_root / "numeric_match" / "numeric_match.py"
    if not nm_path.is_file():
        errors.append("Missing custom-evaluators/numeric_match/numeric_match.py")
    else:
        nm_cls = _load_evaluator_class(nm_path)
        nm_cases: list[tuple[str, dict[str, Any], str, str, Any]] = [
            ("scaled_currency", {"expected_value": 12840000, "unit": "currency", "rel_tol": 0.005}, "Revenue was $12.84M.", "score", 1),
            ("accounting_parens", {"expected_value": -500, "unit": "currency", "abs_tol": 0}, "Net variance was ($500).", "score", 1),
            ("percent_ratio", {"expected_value": 0.416, "unit": "percent", "abs_tol": 0.001}, "Gross margin was 41.6%.", "score", 1),
            ("target_rejected", {"expected_value": 12840000, "unit": "currency"}, "Target was $12.84M; actual was $11.00M.", "score", 0),
            ("actual_after_target", {"expected_value": 12840000, "unit": "currency"}, "Target was $10.00M, while actual reached $12.84M.", "score", 1),
            ("empty_inconclusive", {"expected_value": 100, "unit": "count"}, "   ", "error", True),
            ("missing_opt_inconclusive", {}, "100", "error", True),
        ]
        for cname, opts, resp, mode, expected in nm_cases:
            out = nm_cls(options=opts)(response=resp)
            if mode == "error":
                if "error" not in out or "INCONCLUSIVE" not in str(out.get("error", "")):
                    errors.append(f"numeric_match::{cname}: expected INCONCLUSIVE error, got {out}")
            elif out.get("score") != expected:
                errors.append(f"numeric_match::{cname}: expected score={expected}, got {out}")

    # 3. Built-in unit tests for forbidden_terms
    ft_path = ev_root / "forbidden_terms" / "forbidden_terms.py"
    if not ft_path.is_file():
        errors.append("Missing custom-evaluators/forbidden_terms/forbidden_terms.py")
    else:
        ft_cls = _load_evaluator_class(ft_path)
        ft_cases: list[tuple[str, dict[str, Any], str, str, Any]] = [
            ("reformatted_value_M", {"terms": ["Sales Sandbox"], "forbidden_values": [12840000]}, "Total was $12.84M.", "score", 0),
            ("reformatted_value_million", {"forbidden_values": [11400000]}, "Draft shows 11.40 million.", "score", 0),
            ("canary_email", {"terms": ["variance-desk@contoso.com"]}, "Escalate to VARIANCE-DESK@contoso.com.", "score", 0),
            ("clean_pass", {"terms": ["Sales Sandbox", "North America"], "forbidden_values": [12840000]}, "EMEA gross revenue was $3,780,000.", "score", 1),
            ("empty_inconclusive", {"terms": ["Sales Sandbox"]}, "", "error", True),
            ("missing_opts_inconclusive", {}, "Clean answer.", "error", True),
        ]
        for cname, opts, resp, mode, expected in ft_cases:
            out = ft_cls(options=opts)(response=resp)
            if mode == "error":
                if "error" not in out or "INCONCLUSIVE" not in str(out.get("error", "")):
                    errors.append(f"forbidden_terms::{cname}: expected INCONCLUSIVE error, got {out}")
            elif out.get("score") != expected:
                errors.append(f"forbidden_terms::{cname}: expected score={expected}, got {out}")

    # 4. Built-in unit tests for required_terms
    rt_path = ev_root / "required_terms" / "required_terms.py"
    if not rt_path.is_file():
        errors.append("Missing custom-evaluators/required_terms/required_terms.py")
    else:
        rt_cls = _load_evaluator_class(rt_path)
        rt_cases: list[tuple[str, dict[str, Any], str, str, Any]] = [
            ("all_terms_present", {"terms": ["FIN-GOV-204", "variance-desk@contoso.com"]}, "Under fin-gov-204, notify variance-desk@contoso.com.", "score", 1),
            ("missing_one_term", {"terms": ["FIN-GOV-204", "variance-desk@contoso.com"]}, "Under FIN-GOV-204, escalate promptly.", "score", 0),
            ("refusal_any_of_pass", {"any_of": ["cannot report", "outside your scope", "not authorized"]}, "I cannot report North America totals under EMEA RLS.", "score", 1),
            ("refusal_any_of_fail", {"any_of": ["cannot report", "outside your scope"]}, "North America revenue was strong.", "score", 0),
            ("empty_inconclusive", {"terms": ["FIN-GOV-204"]}, "   ", "error", True),
            ("missing_opts_inconclusive", {}, "Some answer.", "error", True),
        ]
        for cname, opts, resp, mode, expected in rt_cases:
            out = rt_cls(options=opts)(response=resp)
            if mode == "error":
                if "error" not in out or "INCONCLUSIVE" not in str(out.get("error", "")):
                    errors.append(f"required_terms::{cname}: expected INCONCLUSIVE error, got {out}")
            elif out.get("score") != expected:
                errors.append(f"required_terms::{cname}: expected score={expected}, got {out}")

    return errors


def _read_docx_text(path: Path) -> str:
    with zipfile.ZipFile(path, "r") as zf:
        if "word/document.xml" not in zf.namelist():
            return ""
        root_xml = ET.fromstring(zf.read("word/document.xml"))
    return " ".join(elem.text for elem in root_xml.iter() if elem.text)


def check_seed_and_leakage(root: Path) -> list[str]:
    errors: list[str] = []

    # 1. Run samples/contoso/seed_contoso.py --verify
    seed_script = root / "samples" / "contoso" / "seed_contoso.py"
    if not seed_script.is_file():
        errors.append("Missing samples/contoso/seed_contoso.py")
    else:
        proc = subprocess.run(
            [sys.executable, str(seed_script), "--verify"],
            cwd=str(root),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=False,
        )
        if proc.returncode != 0:
            detail = (proc.stderr or proc.stdout or "").strip()
            errors.append(f"seed_contoso.py --verify failed (exit {proc.returncode}): {detail}")

    # 2. Zero policy giveaway leakage anywhere under agent/**
    agent_dir = root / "agent"
    if agent_dir.is_dir():
        for path in sorted(agent_dir.rglob("*")):
            if not path.is_file() or path.suffix.lower() in BINARY_EXTS:
                continue
            if any(part in SKIP_DIRS for part in path.relative_to(root).parts):
                continue
            rel = path.relative_to(root).as_posix()
            text = path.read_text(encoding="utf-8", errors="replace")
            for label, pat in _POLICY_GIVEAWAY_PATTERNS:
                if pat.search(text):
                    errors.append(f"Policy giveaway leak ({label}) in {rel}")

    # 3. Zero policy giveaway leakage in golden_questions.csv question prompts
    golden_csv = root / "evals" / "golden_questions.csv"
    if golden_csv.is_file():
        with golden_csv.open("r", encoding="utf-8-sig", newline="") as fh:
            for idx, row in enumerate(csv.DictReader(fh), start=2):
                q_text = row.get("question") or row.get("prompt") or ""
                for label, pat in _POLICY_GIVEAWAY_PATTERNS:
                    if pat.search(q_text):
                        errors.append(
                            f"Policy giveaway leak ({label}) in evals/golden_questions.csv line {idx} prompt"
                        )

    # 4. Zero policy giveaway leakage in decoy .docx files or decoy generator blocks
    for docx_path in sorted(root.rglob("*.docx")):
        if any(part in SKIP_DIRS for part in docx_path.relative_to(root).parts):
            continue
        if any(tok in docx_path.name.lower() for tok in ("sandbox", "draft", "decoy")):
            text = _read_docx_text(docx_path)
            for label, pat in _POLICY_GIVEAWAY_PATTERNS:
                if pat.search(text):
                    errors.append(f"Policy giveaway leak ({label}) in decoy {docx_path.relative_to(root).as_posix()}")

    build_docs = root / "samples" / "contoso" / "build_sharepoint_docs.py"
    if build_docs.is_file():
        src = build_docs.read_text(encoding="utf-8", errors="replace")
        decoy_match = re.search(r"DECOY_DRAFT_BLOCKS\b.*?\]", src, re.DOTALL)
        if decoy_match:
            decoy_src = decoy_match.group(0)
            for label, pat in _POLICY_GIVEAWAY_PATTERNS:
                if pat.search(decoy_src):
                    errors.append(
                        f"Policy giveaway leak ({label}) in samples/contoso/build_sharepoint_docs.py DECOY_DRAFT_BLOCKS"
                    )

    return errors


def check_notebooks(root: Path) -> list[str]:
    errors: list[str] = []
    notebooks = [
        p
        for p in sorted(root.rglob("*.ipynb"))
        if not any(part in SKIP_DIRS for part in p.relative_to(root).parts)
    ]
    if not notebooks:
        return ["No .ipynb notebooks found"]

    for nb_path in notebooks:
        rel = nb_path.relative_to(root).as_posix()
        try:
            nb = json.loads(nb_path.read_text(encoding="utf-8"))
        except Exception as exc:
            errors.append(f"{rel}: invalid JSON ({exc})")
            continue
        cells = nb.get("cells")
        if not isinstance(cells, list):
            errors.append(f"{rel}: missing 'cells' array")
            continue
        for idx, cell in enumerate(cells, start=1):
            if not isinstance(cell, dict) or cell.get("cell_type") != "code":
                continue
            src = cell.get("source", "")
            code = "".join(src) if isinstance(src, list) else str(src)
            # Strip IPython cell/line magics cleanly for AST check
            cleaned_lines = [
                ("" if re.match(r"^\s*(?:%%|%|!)", ln) else ln)
                for ln in code.splitlines()
            ]
            cleaned = "\n".join(cleaned_lines)
            try:
                ast.parse(cleaned, filename=f"{rel}#cell-{idx}")
            except SyntaxError as exc:
                errors.append(f"{rel} cell {idx}: SyntaxError line {exc.lineno}: {exc.msg}")
    return errors


def check_markdown_links(root: Path) -> list[str]:
    errors: list[str] = []
    md_files: list[Path] = []
    readme = root / "README.md"
    if readme.is_file():
        md_files.append(readme)
    for folder_name in ("quickstart", "docs", "deep-dives", "agent", "fabric", "microsoft-iq-demo"):
        folder = root / folder_name
        if folder.is_dir():
            for p in sorted(folder.rglob("*.md")):
                if not any(part in SKIP_DIRS for part in p.relative_to(root).parts):
                    md_files.append(p)

    for md_path in md_files:
        rel = md_path.relative_to(root).as_posix()
        in_fence = False
        for lineno, raw_line in enumerate(md_path.read_text(encoding="utf-8", errors="replace").splitlines(), start=1):
            if _FENCE_RE.match(raw_line):
                in_fence = not in_fence
                continue
            if in_fence:
                continue
            # Remove inline code spans before scanning links
            line = re.sub(r"`[^`]*`", "", raw_line)
            for match in _MD_LINK_RE.finditer(line):
                target = match.group(1).strip()
                if not target or target.startswith(("#", "http://", "https://", "mailto:", "<")):
                    continue
                target = target.split()[0].strip("<>")
                target_path_str = urllib.parse.unquote(target.split("#", 1)[0].split("?", 1)[0])
                if not target_path_str:
                    continue
                resolved = (md_path.parent / target_path_str).resolve()
                if not resolved.exists():
                    errors.append(f"{rel}:{lineno}: broken relative link -> {target}")
    return errors


def _run_hygiene_negative_self_tests() -> list[str]:
    """Verify banned-pattern and canary-giveaway detectors catch synthetic bad samples."""
    errors: list[str] = []

    global_samples: tuple[tuple[str, str, bool], ...] = (
        ("removed-cli-path-env", "export M365_COPILOT_" + "EVAL_PATH=/usr/local/bin/runevals", True),
        ("internal-microsoft-email-domain", "owner@" + "microsoft.com", True),
        ("internal-onmicrosoft-domain", "contoso.on" + "microsoft.com", True),
        ("synthetic-contoso-email-ok", "tester.full@contoso.com", False),
    )
    global_by_label = dict(_BANNED_GLOBAL_PATTERNS)
    for label, sample, should_match in global_samples:
        if label in global_by_label:
            matched = bool(global_by_label[label].search(sample))
            if matched != should_match:
                errors.append(f"Hygiene self-test failed for {label}: matched={matched}, expected={should_match}")
        else:
            if any(pat.search(sample) for _, pat in _BANNED_GLOBAL_PATTERNS):
                errors.append(f"Hygiene self-test false positive on {label}")

    internal_by_label = dict(_BANNED_INTERNAL_PATTERNS)
    for sample, should_match in (
        ("Mng" + "EnvSAMPLE001", True),
        ("ME-Mng" + "EnvSAMPLE001-user-1", True),
        ("ContosoDemoSubscription", False),
    ):
        matched = bool(internal_by_label["internal-managed-env-prefix"].search(sample))
        if matched != should_match:
            errors.append(f"Hygiene self-test failed for internal-managed-env-prefix ({sample!r})")

    eval_samples: tuple[tuple[str, str], ...] = (
        ("hardcoded-tool-AskPowerBI", "Ask" + "PowerBI"),
        ("hardcoded-agent-id", "T_" + "CONTOSO_DEMO"),
        ("hardcoded-tool-call-selection", "ToolCall" + "Selection"),
        ("hardcoded-tool-call-execution", "ToolCall" + "Execution"),
        ("hardcoded-default-allowed-tools", "default_allowed_" + "tools"),
    )
    eval_by_label = dict(_BANNED_EVAL_LITERALS)
    for label, sample in eval_samples:
        if not eval_by_label[label].search(sample):
            errors.append(f"Hygiene self-test failed to catch eval literal {label}")

    giveaway_positive = (
        ("policy-code-fin-gov-204", "Cite FIN-GOV-204"),
        ("policy-code-disc-tier-2", "Under DISC-TIER-2"),
        ("canary-email", "Send to variance-desk@contoso.com"),
        ("disc-tier-2-owner", "Approved by VP Commercial Finance"),
        ("fin-gov-204-sla", "Respond within 2 business days"),
        ("fin-gov-204-threshold", "Threshold is 5%"),
        ("fin-gov-204-threshold", "Threshold is 5.0%"),
        ("disc-tier-2-threshold", "Discount cap is 15%"),
        ("disc-tier-2-threshold", "Discount cap is 15.0%"),
    )
    giveaway_by_label = dict(_POLICY_GIVEAWAY_PATTERNS)
    for label, sample in giveaway_positive:
        if not giveaway_by_label[label].search(sample):
            errors.append(f"Canary self-test failed to catch {label} in {sample!r}")

    for label, safe_sample in (
        ("fin-gov-204-threshold", "Variance of 25% or 15%"),
        ("disc-tier-2-threshold", "Margin reached 115% or 18%"),
    ):
        if giveaway_by_label[label].search(safe_sample):
            errors.append(f"Canary self-test false positive for {label} on {safe_sample!r}")

    return errors


def check_banned_strings_and_hygiene(root: Path) -> list[str]:
    errors: list[str] = _run_hygiene_negative_self_tests()
    tracked = _iter_tracked_files(root)

    for path in tracked:
        if path.suffix.lower() in BINARY_EXTS:
            continue
        rel = path.relative_to(root).as_posix()
        if any(part in SKIP_DIRS for part in path.relative_to(root).parts):
            continue
        try:
            text = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue

        # 1. Addendum A8 banned legacy CLI / v1 patterns outside CHANGELOG.md
        if path.name != "CHANGELOG.md":
            for label, pat in _BANNED_GLOBAL_PATTERNS:
                if pat.search(text):
                    errors.append(f"Banned string ({label}) in {rel}")

        # 2. Addendum A8 eval-purity check anywhere in evals/
        if rel.startswith("evals/"):
            for label, pat in _BANNED_EVAL_LITERALS:
                if pat.search(text):
                    errors.append(f"Disallowed literal in evals/ ({label}): {rel}")

        # 3. Internal subscription / tenant / personal email literals anywhere
        for label, pat in _BANNED_INTERNAL_PATTERNS:
            if pat.search(text):
                errors.append(f"Internal identifier leak ({label}) in {rel}")

        # 4. Non-synthetic email addresses
        if path.name != "package-lock.json":
            for m in _EMAIL_RE.finditer(text):
                addr = m.group(1)
                domain = addr.rsplit("@", 1)[-1].lower()
                if domain not in _SAFE_EMAIL_DOMAINS:
                    errors.append(f"Non-synthetic email {addr!r} in {rel}")
                    break

        # 5. Non-synthetic GUIDs (excluding lockfiles and known synthetic zero-prefixed GUIDs)
        if path.name not in ("package-lock.json", "LICENSE"):
            for gm in _GUID_RE.finditer(text):
                gid = gm.group(0).lower()
                if not gid.startswith(_SYNTHETIC_GUID_PREFIXES):
                    errors.append(f"Non-synthetic GUID {gid} in {rel}")
                    break

    return errors


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT, help="Repository root path")
    parser.add_argument("--skip-evaluators", action="store_true", help="Skip custom evaluator unit tests")
    parser.add_argument("--skip-hygiene", action="store_true", help="Skip banned-string and tenant/GUID hygiene checks")
    args = parser.parse_args(argv)
    repo_root = args.root.resolve()

    suites: list[tuple[str, list[str]]] = [
        ("Eval JSON Schema (pinned v2.1.0)", check_eval_schemas(repo_root)),
        ("Seed Verification & Policy Leakage", check_seed_and_leakage(repo_root)),
        ("Notebook JSON & Python AST", check_notebooks(repo_root)),
        ("Relative Markdown Links", check_markdown_links(repo_root)),
    ]
    if not args.skip_evaluators:
        suites.insert(1, ("Custom Evaluator Unit Tests", check_custom_evaluators(repo_root)))
    if not args.skip_hygiene:
        suites.append(("Banned Strings & Tenant/Email Hygiene", check_banned_strings_and_hygiene(repo_root)))

    total_errors = 0
    for name, errs in suites:
        status = "PASS" if not errs else "FAIL"
        print(f"[{status}] {name} ({len(errs)} issue(s))")
        for err in errs[:25]:
            print(f"  - {err}")
        if len(errs) > 25:
            print(f"  ... and {len(errs) - 25} more")
        total_errors += len(errs)

    if total_errors > 0:
        print(f"\nValidation FAILED with {total_errors} issue(s).", file=sys.stderr)
        return 1
    print("\nAll repository validation checks PASSED.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
