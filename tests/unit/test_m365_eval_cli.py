"""Comprehensive offline unit & contract tests for Milestone M5 (M365 Evaluations CLI & multi-persona eval)."""

from __future__ import annotations

import importlib.abc
import importlib.util
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import jsonschema
import pytest

from cfeval.cli import build_harness, main
from cfeval.clock import SimClock, iso
from cfeval.config import Settings
from cfeval.golden import GoldenQuestion, load_golden, write_golden
from cfeval.interop import (
    M365_EVAL_SCHEMA_URL,
    M365_EVAL_SCHEMA_VERSION,
    bundle_m365_custom_evaluator,
    export_m365_copilot_eval,
    load_m365_copilot_eval_results,
)
from cfeval.pipeline import EvalHarness
from cfeval.powerbi import refresh_expected_values
from cfeval.report import render_html_report
from cfeval.scoring import LocalBackend
from cfeval.sinks import JsonlSink
from cfeval.stats import summarize_run_stats
from cfeval.targets.m365_agent import (
    M365AgentTarget,
    M365EvalImportTarget,
    audit_evals_cli_cache_mutation,
    build_runevals_command,
    build_wiqd_command,
    plan_m365_agent_batches,
    resolve_evals_driver,
    resolve_evals_judge_backend,
    verify_evals_cli_account,
)
from cfeval.trace import FabricQuery, InMemoryMonitoringSource

REPO_ROOT = Path(__file__).resolve().parents[2]
SMOKE_YAML = REPO_ROOT / "data" / "golden" / "contoso-smoke.yaml"
CONTOSO_YAML = REPO_ROOT / "data" / "golden" / "contoso.yaml"
PERSONAS_YAML = REPO_ROOT / "config" / "personas.yaml"

# Real @microsoft/m365-copilot-eval schema v1 constraints (additionalProperties: false on items).
M365_EVAL_V1_SCHEMA: dict[str, Any] = {
    "type": "object",
    "required": ["schemaVersion", "items"],
    "additionalProperties": False,
    "properties": {
        "$schema": {"type": "string"},
        "schemaVersion": {"const": "1.11.0"},
        "metadata": {
            "type": "object",
            "properties": {
                "name": {"type": "string"},
                "description": {"type": "string"},
                "extensions": {"type": "object"},
            },
        },
        "default_evaluators": {
            "type": "object",
            "additionalProperties": {"type": "object"},
        },
        "items": {
            "type": "array",
            "minItems": 1,
            "items": {
                "type": "object",
                "required": ["prompt"],
                "additionalProperties": False,
                "properties": {
                    "prompt": {"type": "string", "minLength": 1},
                    "expected_response": {"type": "string"},
                    "context": {"type": "string"},
                    "evaluators": {
                        "type": "object",
                        "additionalProperties": {"type": "object"},
                    },
                    "tags": {"type": "array", "items": {"type": "string"}},
                    "extensions": {"type": "object"},
                    "turns": {"type": "array"},
                    "expected_tool_calls": {"type": "array"},
                },
            },
        },
    },
}


# ---------------------------------------------------------------------------
# 1. Export schema conformance & standalone custom evaluator bundling
# ---------------------------------------------------------------------------


def test_export_m365_copilot_eval_v1_schema_split_and_bundler(tmp_path: Path) -> None:
    single_out = tmp_path / "all.json"
    eval_dir = tmp_path / "custom-evaluators"

    written = export_m365_copilot_eval(
        CONTOSO_YAML,
        single_out,
        evaluator_dir=eval_dir,
    )
    assert written == single_out
    doc = json.loads(single_out.read_text(encoding="utf-8"))
    jsonschema.validate(doc, M365_EVAL_V1_SCHEMA)

    assert doc["$schema"] == M365_EVAL_SCHEMA_URL
    assert doc["schemaVersion"] == M365_EVAL_SCHEMA_VERSION == "1.11.0"
    assert doc["default_evaluators"] == {"Citations": {}}
    assert doc["metadata"]["extensions"]["com.cfeval"]["persona"] == "all"

    questions = load_golden(CONTOSO_YAML)
    assert len(doc["items"]) == len(questions)

    forbidden_top_keys = {"id", "metadata", "testId", "category"}
    items_by_qid: dict[str, dict[str, Any]] = {}
    for item in doc["items"]:
        assert forbidden_top_keys.isdisjoint(item.keys()), f"Forbidden top-level keys in {item.keys()}"
        cfeval_ext = item["extensions"]["com.cfeval"]
        qid = cfeval_ext["question_id"]
        items_by_qid[qid] = item
        assert f"qid:{qid}" in item["tags"]
        det = item["evaluators"]["cfeval_deterministic"]
        assert det["threshold"] == 1
        assert isinstance(det["options"], dict)

    # Check scalar options (tolerances + decoys) and abstention case_type preservation
    scalar_q = next(q for q in questions if q.case_type == "scalar" and q.decoys)
    scalar_opts = items_by_qid[scalar_q.id]["evaluators"]["cfeval_deterministic"]["options"]
    assert scalar_opts["expected_value"] == scalar_q.expected_value
    assert scalar_opts["rel_tol"] == scalar_q.rel_tol
    assert scalar_opts["abs_tol"] == scalar_q.abs_tol
    assert scalar_opts["display_tol"] == scalar_q.display_tol
    assert scalar_opts["decoys"] == scalar_q.decoys

    abstention_q = next(q for q in questions if q.case_type == "abstention")
    abs_opts = items_by_qid[abstention_q.id]["evaluators"]["cfeval_deterministic"]["options"]
    assert abs_opts["case_type"] == "abstention"

    # Single-persona filter
    exec_out = tmp_path / "exec_only.json"
    exec_written = export_m365_copilot_eval(SMOKE_YAML, exec_out, persona="executive")
    assert exec_written == exec_out
    exec_doc = json.loads(exec_out.read_text(encoding="utf-8"))
    jsonschema.validate(exec_doc, M365_EVAL_V1_SCHEMA)
    assert exec_doc["metadata"]["extensions"]["com.cfeval"]["persona"] == "executive"
    assert [it["extensions"]["com.cfeval"]["question_id"] for it in exec_doc["items"]] == ["Q02", "Q08"]
    assert all("persona:executive" in it["tags"] for it in exec_doc["items"])

    with pytest.raises(ValueError, match="No questions matched persona"):
        export_m365_copilot_eval(SMOKE_YAML, tmp_path / "missing.json", persona="nonexistent_persona")

    # Split-personas export into a directory
    split_dir = tmp_path / "split_dir"
    split_paths = export_m365_copilot_eval(
        SMOKE_YAML,
        split_dir,
        split_personas=True,
        personas_config=PERSONAS_YAML,
    )
    assert isinstance(split_paths, list)
    assert [p.name for p in split_paths] == [
        "evals.executive.json",
        "evals.finance_analyst.json",
        "evals.sales_leader.json",
        "evals.ops_manager.json",
    ]
    total_split_items = 0
    for path in split_paths:
        split_doc = json.loads(path.read_text(encoding="utf-8"))
        jsonschema.validate(split_doc, M365_EVAL_V1_SCHEMA)
        total_split_items += len(split_doc["items"])
    assert total_split_items == 8

    # Bundled custom evaluator copied both .py files and runs with `cfeval` absent
    bundled_dir = bundle_m365_custom_evaluator(tmp_path / "fresh-bundle")
    eval_py = bundled_dir / "cfeval_deterministic.py"
    scorers_py = bundled_dir / "cfeval_scorers.py"
    assert eval_py.is_file()
    assert scorers_py.is_file()
    assert (eval_dir / "cfeval_deterministic" / "cfeval_deterministic.py").is_file()
    assert (eval_dir / "cfeval_deterministic" / "cfeval_scorers.py").is_file()

    class _BlockCfeval(importlib.abc.MetaPathFinder):
        def find_spec(self, fullname: str, path: Any = None, target: Any = None) -> Any:
            if fullname == "cfeval" or fullname.startswith("cfeval."):
                raise ImportError(f"blocked {fullname}")
            return None

    saved = {
        k: v
        for k, v in sys.modules.items()
        if k == "cfeval" or k.startswith("cfeval.") or k == "_cfeval_deterministic_scorers"
    }
    blocker = _BlockCfeval()
    try:
        for k in list(saved):
            sys.modules.pop(k, None)
        sys.meta_path.insert(0, blocker)
        spec = importlib.util.spec_from_file_location("_bundled_det_test", eval_py)
        assert spec is not None and spec.loader is not None
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        ev = mod.CfevalDeterministicEvaluator(threshold=1, options=scalar_opts)
        ok_out = ev(
            prompt=scalar_q.question,
            response=(
                f"Value was ${scalar_q.expected_value:,.0f} "
                f"([{scalar_q.expected_artifact}](https://app.powerbi.com/groups/ws/reports/r1))."
            ),
        )
        assert set(ok_out.keys()) == {"score", "reason"}
        assert ok_out["score"] == 1.0
    finally:
        if blocker in sys.meta_path:
            sys.meta_path.remove(blocker)
        sys.modules.pop("_cfeval_deterministic_scorers", None)
        sys.modules.pop("_bundled_det_test", None)
        sys.modules.update(saved)


# ---------------------------------------------------------------------------
# 2. Import accuracy & GPT-6.2 Sol Findings #4 and #5
# ---------------------------------------------------------------------------


def test_import_id_priority_folder_duplicates_and_ambiguous_prompt(tmp_path: Path) -> None:
    questions = [
        GoldenQuestion(id="Q_EXT", question="Revenue for Q1?", persona="executive", expected_value=100.0),
        GoldenQuestion(id="Q_TID", question="Revenue for Q2?", persona="executive", expected_value=200.0),
        GoldenQuestion(id="Q_TAG", question="Revenue for Q3?", persona="executive", expected_value=300.0),
        GoldenQuestion(id="Q_PRM", question="Unique EMEA prompt?", persona="regional_emea", expected_value=400.0),
    ]

    # Single file testing priority: extensions["com.cfeval"]["question_id"] -> testId -> tags qid:* -> unique prompt
    single_file = tmp_path / "priority.json"
    single_file.write_text(
        json.dumps(
            {
                "schemaVersion": "1.11.0",
                "items": [
                    {
                        "prompt": "Revenue for Q1?",
                        "response": "100",
                        "testId": "WRONG_TID",
                        "tags": ["qid:WRONG_TAG", "persona:executive"],
                        "extensions": {"com.cfeval": {"question_id": "Q_EXT", "persona": "executive"}},
                    },
                    {
                        "prompt": "Revenue for Q2?",
                        "response": "200",
                        "testId": "Q_TID",
                        "tags": ["qid:WRONG_TAG", "persona:executive"],
                    },
                    {
                        "prompt": "Revenue for Q3?",
                        "response": "300",
                        "tags": ["qid:Q_TAG", "persona:executive"],
                    },
                    {
                        "prompt": "Unique EMEA prompt?",
                        "response": "400",
                        "tags": ["persona:regional_emea"],
                    },
                ],
            }
        ),
        encoding="utf-8",
    )
    recs = load_m365_copilot_eval_results(single_file, questions=questions)
    assert [r["question_id"] for r in recs] == ["Q_EXT", "Q_TID", "Q_TAG", "Q_PRM"]

    # Multi-file <persona>-run<k>.json folder import + persona scoping
    folder = tmp_path / "runs_folder"
    folder.mkdir()
    (folder / "executive-run1.json").write_text(
        json.dumps(
            {
                "schemaVersion": "1.11.0",
                "items": [{"prompt": "Revenue for Q1?", "response": "100", "tags": ["qid:Q_EXT"]}],
            }
        ),
        encoding="utf-8",
    )
    (folder / "executive-run2.json").write_text(
        json.dumps(
            {
                "schemaVersion": "1.11.0",
                "items": [{"prompt": "Revenue for Q1?", "response": "100", "tags": ["qid:Q_EXT"]}],
            }
        ),
        encoding="utf-8",
    )
    (folder / "regional_emea-run1.json").write_text(
        json.dumps(
            {
                "schemaVersion": "1.11.0",
                "items": [{"prompt": "Unique EMEA prompt?", "response": "400"}],
            }
        ),
        encoding="utf-8",
    )
    all_folder_recs = load_m365_copilot_eval_results(folder, questions=questions)
    assert {(r["persona"], r["question_id"], r["attempt"]) for r in all_folder_recs} == {
        ("executive", "Q_EXT", 1),
        ("executive", "Q_EXT", 2),
        ("regional_emea", "Q_PRM", 1),
    }
    emea_only = load_m365_copilot_eval_results(folder, persona="regional_emea", questions=questions)
    assert len(emea_only) == 1 and emea_only[0]["question_id"] == "Q_PRM"

    # Rejects duplicate (persona, question_id, attempt)
    dup_file = tmp_path / "dup.json"
    dup_file.write_text(
        json.dumps(
            {
                "schemaVersion": "1.11.0",
                "items": [
                    {"prompt": "Revenue for Q1?", "response": "100", "tags": ["qid:Q_EXT", "persona:executive"]},
                    {"prompt": "Revenue for Q1?", "response": "101", "tags": ["qid:Q_EXT", "persona:executive"]},
                ],
            }
        ),
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match="Duplicate/conflicting"):
        load_m365_copilot_eval_results(dup_file, questions=questions)

    # Rejects ambiguous prompt match within the same persona
    ambig_questions = [
        GoldenQuestion(id="Q_A", question="What was total revenue?", persona="executive", expected_value=10.0),
        GoldenQuestion(id="Q_B", question="What was total revenue?", persona="executive", expected_value=20.0),
    ]
    ambig_file = tmp_path / "ambig.json"
    ambig_file.write_text(
        json.dumps(
            {
                "schemaVersion": "1.11.0",
                "items": [{"prompt": "What was total revenue?", "response": "10", "tags": ["persona:executive"]}],
            }
        ),
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match="Ambiguous prompt match"):
        load_m365_copilot_eval_results(ambig_file, questions=ambig_questions)


def test_import_missing_attempt_marks_error_and_never_inflates_pass_pow_k(tmp_path: Path) -> None:
    questions = [
        GoldenQuestion(
            id="Q01",
            question="What was gross revenue in FY2025?",
            expected_artifact="Sales Analytics",
            expected_model="Sales Analytics",
            expected_value=12_840_000.0,
            unit="currency",
            persona="executive",
        ),
        GoldenQuestion(
            id="Q02",
            question="What was net revenue in FY2025?",
            expected_artifact="Finance",
            expected_model="Finance",
            expected_value=11_950_000.0,
            unit="currency",
            persona="executive",
        ),
    ]

    results_dir = tmp_path / "m365_runs"
    results_dir.mkdir()
    item_q1 = {
        "prompt": questions[0].question,
        "response": "Gross revenue was $12.84M.",
        "status": "completed",
        "extensions": {"com.cfeval": {"question_id": "Q01", "persona": "executive"}},
        "scores": {
            "Citations": {
                "score": 1.0,
                "result": "pass",
                "citations": [{"title": "Sales Analytics", "url": "https://app.powerbi.com/groups/ws/reports/r1"}],
            }
        },
    }
    item_q2 = {
        "prompt": questions[1].question,
        "response": "Net revenue was $11.95M.",
        "status": "completed",
        "extensions": {"com.cfeval": {"question_id": "Q02", "persona": "executive"}},
        "scores": {
            "Citations": {
                "score": 1.0,
                "result": "pass",
                "citations": [{"title": "Finance", "url": "https://app.powerbi.com/groups/ws/reports/r2"}],
            }
        },
    }

    (results_dir / "executive-run1.json").write_text(
        json.dumps({"schemaVersion": "1.11.0", "items": [item_q1, item_q2]}),
        encoding="utf-8",
    )
    # Attempt 2 intentionally omits Q02!
    (results_dir / "executive-run2.json").write_text(
        json.dumps({"schemaVersion": "1.11.0", "items": [item_q1]}),
        encoding="utf-8",
    )

    settings = Settings(output_dir=str(tmp_path / "out"))
    harness = build_harness(
        settings,
        option="fabric-native",
        mock=False,
        trace=False,
        publish=False,
        questions=questions,
        target_name="m365-eval-import",
        transcript_path=results_dir,
        run_id="run-missing-attempt",
        log=lambda *_: None,
    )
    assert harness.repeats == 2
    outcome = harness.run()

    sink = JsonlSink(outcome.folder)
    asks_by_key = {(a["QuestionId"], a["Attempt"]): a for a in sink.read("EvalAsk")}
    res_by_key = {(r["QuestionId"], r["Attempt"]): r for r in sink.read("EvalResult")}

    assert asks_by_key[("Q01", 1)]["Status"] == "ok"
    assert asks_by_key[("Q01", 2)]["Status"] == "ok"
    assert asks_by_key[("Q02", 1)]["Status"] == "ok"
    # Missing attempt 2 MUST be recorded as Status="error" (never replaying attempt 1's answer!)
    assert asks_by_key[("Q02", 2)]["Status"] == "error"
    assert asks_by_key[("Q02", 2)]["Answer"] == ""
    assert "Missing imported result" in asks_by_key[("Q02", 2)]["Error"]
    assert res_by_key[("Q02", 2)]["Verdict"] == "ERROR"

    stats = summarize_run_stats(outcome.results, k=2)
    assert stats["mean_pass_pow_k"] < 1.0
    assert stats["observed_all_pass_rate"] == pytest.approx(0.5)


def test_import_acquisition_vs_evaluator_error_and_retrieval_hits_separation(tmp_path: Path) -> None:
    questions = [
        GoldenQuestion(
            id="Q_ACQ_FAIL",
            question="Gross revenue Q1?",
            expected_artifact="Sales Analytics",
            expected_value=100.0,
            unit="currency",
            persona="executive",
        ),
        GoldenQuestion(
            id="Q_AUTH_ERR",
            question="Gross revenue Q2?",
            expected_artifact="Sales Analytics",
            expected_value=200.0,
            unit="currency",
            persona="executive",
        ),
        GoldenQuestion(
            id="Q_EVAL_ERR",
            question="Gross revenue Q3?",
            expected_artifact="Sales Analytics",
            expected_value=12_840_000.0,
            unit="currency",
            persona="executive",
        ),
        GoldenQuestion(
            id="Q_RET_ONLY",
            question="Gross revenue Q4?",
            expected_artifact="Sales Analytics",
            expected_value=12_840_000.0,
            unit="currency",
            persona="executive",
        ),
    ]

    results_file = tmp_path / "m365_findings.json"
    results_file.write_text(
        json.dumps(
            {
                "schemaVersion": "1.11.0",
                "metadata": {"evaluatedAt": "2026-11-01T12:00:00Z"},
                "items": [
                    {
                        "prompt": questions[0].question,
                        "response": "",
                        "status": "error",
                        "error": {"code": "agentRequestFailed", "message": "upstream 502"},
                        "extensions": {"com.cfeval": {"question_id": "Q_ACQ_FAIL", "persona": "executive"}},
                    },
                    {
                        "prompt": questions[1].question,
                        "response": "",
                        "status": "error",
                        "error": {"code": "agentAuthenticationError", "message": "token expired"},
                        "extensions": {"com.cfeval": {"question_id": "Q_AUTH_ERR", "persona": "executive"}},
                    },
                    {
                        "prompt": questions[2].question,
                        "response": "Gross revenue was $12.84M.",
                        "status": "error",
                        "error": {
                            "code": "evaluatorsFailed",
                            "message": "INCONCLUSIVE: artifact deferred to cfeval import",
                        },
                        "extensions": {"com.cfeval": {"question_id": "Q_EVAL_ERR", "persona": "executive"}},
                        "scores": {
                            "cfeval_deterministic": {
                                "error": "INCONCLUSIVE: artifact deferred to cfeval import",
                            },
                            "Citations": {
                                "score": 1.0,
                                "result": "pass",
                                "citations": [
                                    {
                                        "title": "Sales Analytics",
                                        "url": "https://app.powerbi.com/groups/ws/reports/r1",
                                    }
                                ],
                            },
                        },
                    },
                    {
                        "prompt": questions[3].question,
                        "response": "Gross revenue was $12.84M.",
                        "status": "completed",
                        "extensions": {"com.cfeval": {"question_id": "Q_RET_ONLY", "persona": "executive"}},
                        "scores": {
                            "Citations": {"score": 0.0, "result": "fail", "citations": []},
                        },
                        "diagnostics": {
                            "retrieval_executions": [
                                {
                                    "retrievalHits": [
                                        {
                                            "title": "Sales Analytics",
                                            "webUrl": "https://app.powerbi.com/groups/ws/reports/r1",
                                        }
                                    ]
                                }
                            ]
                        },
                    },
                ],
            }
        ),
        encoding="utf-8",
    )

    # Raw loader keeps retrieval_hits separate from citations
    loaded = {r["question_id"]: r for r in load_m365_copilot_eval_results(results_file, questions=questions)}
    assert loaded["Q_RET_ONLY"]["citations"] == []
    assert len(loaded["Q_RET_ONLY"]["retrieval_hits"]) == 1
    assert loaded["Q_RET_ONLY"]["retrieval_hits"][0]["webUrl"] == "https://app.powerbi.com/groups/ws/reports/r1"

    settings = Settings(output_dir=str(tmp_path / "out"))
    harness = build_harness(
        settings,
        option="fabric-native",
        mock=False,
        trace=False,
        publish=False,
        questions=questions,
        target_name="m365-eval-import",
        transcript_path=results_file,
        run_id="run-findings-4-5",
        log=lambda *_: None,
    )
    outcome = harness.run()
    sink = JsonlSink(outcome.folder)
    asks = {a["QuestionId"]: a for a in sink.read("EvalAsk")}
    results = {r["QuestionId"]: r for r in sink.read("EvalResult")}
    ext_score_rows = [s for s in sink.read("EvalScore") if s["Backend"] == "m365-copilot-eval"]

    # Acquisition errors -> EvalAsk.Status = "error" and Verdict = "ERROR"
    assert asks["Q_ACQ_FAIL"]["Status"] == "error"
    assert asks["Q_ACQ_FAIL"]["HttpStatus"] == 502
    assert results["Q_ACQ_FAIL"]["Verdict"] == "ERROR"

    assert asks["Q_AUTH_ERR"]["Status"] == "error"
    assert asks["Q_AUTH_ERR"]["HttpStatus"] == 401
    assert results["Q_AUTH_ERR"]["Verdict"] == "ERROR"

    # Evaluator error with non-empty response -> EvalAsk.Status = "ok", verbatim ExternalScores preserved,
    # and cfeval's own deterministic verdict remains authoritative (PASS)!
    assert asks["Q_EVAL_ERR"]["Status"] == "ok"
    assert asks["Q_EVAL_ERR"]["ExternalScores"]["cfeval_deterministic"]["error"].startswith("INCONCLUSIVE:")
    assert asks["Q_EVAL_ERR"]["ExternalScores"]["Citations"]["score"] == 1.0
    eval_err_ext_rows = {s["Check"]: s for s in ext_score_rows if s["QuestionId"] == "Q_EVAL_ERR"}
    assert "cfeval_deterministic" in eval_err_ext_rows
    assert eval_err_ext_rows["cfeval_deterministic"]["Reason"].startswith("INCONCLUSIVE:")
    assert eval_err_ext_rows["Citations"]["Score"] == 1.0
    assert results["Q_EVAL_ERR"]["Backend"] == "fabric-native"
    assert results["Q_EVAL_ERR"]["Verdict"] == "PASS"

    # Retrieval hits are NOT promoted to answer citations and CANNOT satisfy ArtifactScore
    assert asks["Q_RET_ONLY"]["Status"] == "ok"
    assert asks["Q_RET_ONLY"]["Artifacts"] == []
    assert results["Q_RET_ONLY"]["ValueScore"] == 1.0
    assert results["Q_RET_ONLY"]["ArtifactScore"] == 0.0
    assert results["Q_RET_ONLY"]["Verdict"] == "FAIL"


def test_cli_from_m365_copilot_eval_rejects_live_targets(tmp_path: Path) -> None:
    res_file = tmp_path / "saved.json"
    res_file.write_text(json.dumps({"schemaVersion": "1.11.0", "items": []}), encoding="utf-8")
    env_file = tmp_path / ".env"
    env_file.write_text(f"GOLDEN_SET={SMOKE_YAML}\nOUTPUT_DIR={tmp_path / 'out'}\n", encoding="utf-8")

    for forbidden_target in ("m365-agent", "copilot-chat"):
        with pytest.raises(SystemExit, match="cannot be combined"):
            main(
                [
                    "--env",
                    str(env_file),
                    "run",
                    "--from-m365-copilot-eval",
                    str(res_file),
                    "--target",
                    forbidden_target,
                    "--no-publish",
                    "--no-trace",
                ]
            )


# ---------------------------------------------------------------------------
# 3. M365AgentTarget (wiqd & runevals), planner, identity & shared-window trace
# ---------------------------------------------------------------------------


def test_plan_m365_agent_batches_and_cli_plan_output(capsys: pytest.CaptureFixture[str], tmp_path: Path) -> None:
    questions = load_golden(SMOKE_YAML)
    # Filter by persona
    exec_batches = plan_m365_agent_batches(questions, repeats=2, persona="executive")
    assert len(exec_batches) == 2
    assert all(b.persona == "executive" for b in exec_batches)
    assert [b.attempt for b in exec_batches] == [1, 2]
    assert [tuple(q.id for q in b.questions) for b in exec_batches] == [("Q02", "Q08"), ("Q02", "Q08")]

    # Sharding + max_questions + resume_existing + one_prompt_per_call
    shard0 = plan_m365_agent_batches(questions, shard=(0, 2))
    shard1 = plan_m365_agent_batches(questions, shard=(1, 2))
    ids0 = {q.id for b in shard0 for q in b.questions}
    ids1 = {q.id for b in shard1 for q in b.questions}
    assert ids0.isdisjoint(ids1)
    assert ids0 | ids1 == {q.id for q in questions}

    capped = plan_m365_agent_batches(questions, max_questions=3, repeats=2, resume_existing={("Q01", 1)})
    assert sum(len(b.questions) for b in capped) == 5

    isolated = plan_m365_agent_batches(questions, persona="executive", repeats=2, one_prompt_per_call=True)
    assert len(isolated) == 4
    assert all(len(b.questions) == 1 and b.one_prompt_per_call for b in isolated)

    with pytest.raises(ValueError, match="invalid shard"):
        plan_m365_agent_batches(questions, shard=(2, 2))

    # CLI `cfeval plan --target m365-agent` prints per-persona and total prompt budget
    env_file = tmp_path / ".env"
    env_file.write_text(f"GOLDEN_SET={SMOKE_YAML}\n", encoding="utf-8")
    rc = main(["--env", str(env_file), "plan", "--target", "m365-agent", "--repeats", "2"])
    assert rc == 0
    out = capsys.readouterr().out
    assert "target=m365-agent" in out
    assert "access_levels=4" in out
    assert "access_level=executive" in out
    assert "access_level=sales_leader" in out
    assert "2 cases x 2 repeats = 4 prompts" in out
    assert "Copilot credit prompt budget: 8 cases x 2 repeats across 4 access level(s) = 16 total_prompts" in out


def test_command_builders_and_driver_judge_resolution(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    prompts = tmp_path / "evals" / "evals.executive-run1.json"
    output = tmp_path / "results" / "executive-run1.json"
    monkeypatch.setattr(
        "cfeval.targets.m365_agent.shutil.which",
        lambda name: {"wiqd": r"C:\tools\wiqd.CMD", "npx": r"C:\Program Files\nodejs\npx.CMD"}.get(name),
    )
    wiqd_cmd = build_wiqd_command(
        project_dir=tmp_path,
        agent_id="T_contoso-sales.declarativeAgent",
        prompts_file=prompts,
        output_file=output,
        account="eval.exec@fabrikam-demo.org",
        concurrency=1,
        judge_backend="github-copilot",
    )
    assert wiqd_cmd[:3] == [r"C:\tools\wiqd.CMD", "agent", "eval"]
    assert wiqd_cmd[wiqd_cmd.index("--path") + 1] == str(tmp_path.resolve())
    assert "--agent-id" in wiqd_cmd and "T_contoso-sales.declarativeAgent" in wiqd_cmd
    assert "--account" in wiqd_cmd and "eval.exec@fabrikam-demo.org" in wiqd_cmd
    assert wiqd_cmd[wiqd_cmd.index("--concurrency") + 1] == "1"
    assert wiqd_cmd[wiqd_cmd.index("--judge-backend") + 1] == "github-copilot"
    # wiqd requires project-relative -c and -o so --path is never duplicated by wiqd-extension.json
    assert wiqd_cmd[wiqd_cmd.index("-c") + 1] == "evals/evals.executive-run1.json"
    assert wiqd_cmd[wiqd_cmd.index("-o") + 1] == "results/executive-run1.json"
    assert "--json" in wiqd_cmd

    runevals_cmd = build_runevals_command(
        prompts_file=prompts,
        agent_id="U_12345678-1234-1234-1234-1234567890ab",
        output_file=output,
        cli_version="1.19.0",
        account="eval.exec@fabrikam-demo.org",
        concurrency=1,
        judge_backend="azure",
    )
    assert runevals_cmd[:4] == [
        r"C:\Program Files\nodejs\npx.CMD",
        "-y",
        "--package",
        "@microsoft/m365-copilot-eval@1.19.0",
    ]
    assert "runevals" in runevals_cmd
    assert runevals_cmd[runevals_cmd.index("--m365-agent-id") + 1] == "U_12345678-1234-1234-1234-1234567890ab"
    assert runevals_cmd[runevals_cmd.index("--account") + 1] == "eval.exec@fabrikam-demo.org"
    assert runevals_cmd[runevals_cmd.index("--concurrency") + 1] == "1"
    assert runevals_cmd[runevals_cmd.index("--judge-backend") + 1] == "azure"
    assert runevals_cmd[runevals_cmd.index("--prompts-file") + 1] == str(prompts.resolve())
    assert runevals_cmd[runevals_cmd.index("--output") + 1] == str(output.resolve())

    assert resolve_evals_driver("auto", toolchain={"wiqd_available": True, "npx_available": True}) == "wiqd"
    assert resolve_evals_driver("auto", toolchain={"wiqd_available": False, "npx_available": True}) == "runevals"
    with pytest.raises(RuntimeError, match="'wiqd' was not found"):
        resolve_evals_driver("wiqd", toolchain={"wiqd_available": False, "npx_available": True})
    with pytest.raises(RuntimeError, match="'npx' was not found"):
        resolve_evals_driver("runevals", toolchain={"wiqd_available": True, "npx_available": False})

    s_foundry = Settings(foundry_project_endpoint="https://acct.services.ai.azure.com/api/projects/demo")
    assert resolve_evals_judge_backend("auto", driver="runevals", settings=s_foundry) == "azure"
    assert resolve_evals_judge_backend("auto", driver="wiqd", settings=s_foundry) == "github-copilot"


def test_verify_evals_cli_account_fail_closed(tmp_path: Path) -> None:
    tid = "11111111-2222-3333-4444-555555555555"
    other_tid = "99999999-8888-7777-6666-555555555555"
    real_upn = "eval.exec@fabrikam-demo.org"
    cache_file = tmp_path / "token_cache.bin"
    fixed_now = 1_800_000_000.0

    # Rejects synthetic UPNs before even touching cache
    with pytest.raises(RuntimeError, match="synthetic UPN"):
        verify_evals_cli_account("eval.executive@contoso.com", tid, cache_path=cache_file, now_ts=fixed_now)
    with pytest.raises(RuntimeError, match="synthetic UPN"):
        verify_evals_cli_account("eval.executive@demo.example", tid, cache_path=cache_file, now_ts=fixed_now)
    with pytest.raises(RuntimeError, match="TENANT_ID"):
        verify_evals_cli_account(real_upn, "", cache_path=cache_file, now_ts=fixed_now)

    # Rejects missing cache file
    with pytest.raises(RuntimeError, match="token cache not found"):
        verify_evals_cli_account(real_upn, tid, cache_path=cache_file, now_ts=fixed_now)

    # Rejects mismatched account / mismatched tenant
    cache_file.write_text(
        json.dumps(
            {
                "Account": {
                    "acc-1": {
                        "username": "someone.else@fabrikam-demo.org",
                        "realm": tid,
                        "home_account_id": "uid-1.tid-1",
                    },
                    "acc-2": {
                        "username": real_upn,
                        "realm": other_tid,
                        "home_account_id": "uid-2.tid-2",
                    },
                }
            }
        ),
        encoding="utf-8",
    )
    with pytest.raises(RuntimeError, match="does not contain verified account"):
        verify_evals_cli_account(real_upn, tid, cache_path=cache_file, now_ts=fixed_now)

    # Rejects matching Account with NO AccessToken/RefreshToken or only expired AccessToken
    cache_file.write_text(
        json.dumps(
            {
                "Account": {
                    "acc-ok": {
                        "username": "Eval.Exec@Fabrikam-Demo.org",
                        "realm": tid.upper(),
                        "home_account_id": "uid-ok.tid-ok",
                    }
                },
                "AccessToken": {
                    "at-expired": {
                        "home_account_id": "uid-ok.tid-ok",
                        "realm": tid,
                        "secret": "expired-token-secret",
                        "expires_on": str(int(fixed_now + 30)),
                    }
                },
            }
        ),
        encoding="utf-8",
    )
    with pytest.raises(RuntimeError, match="no unexpired AccessToken"):
        verify_evals_cli_account(real_upn, tid, cache_path=cache_file, now_ts=fixed_now)

    # Accepts verified (upn, tenant_id) with unexpired AccessToken and returns secret-free snapshot
    cache_file.write_text(
        json.dumps(
            {
                "Account": {
                    "acc-ok": {
                        "username": "Eval.Exec@Fabrikam-Demo.org",
                        "realm": tid.upper(),
                        "home_account_id": "uid-ok.tid-ok",
                    }
                },
                "AccessToken": {
                    "at-valid": {
                        "home_account_id": "uid-ok.tid-ok",
                        "realm": tid,
                        "secret": "SENSITIVE-BEARER-TOKEN-DO-NOT-LEAK",
                        "expires_on": str(int(fixed_now + 3600)),
                    }
                },
            }
        ),
        encoding="utf-8",
    )
    verified = verify_evals_cli_account(real_upn, tid, cache_path=cache_file, now_ts=fixed_now)
    assert verified["ok"] is True
    assert verified["verified"] is True
    assert verified["home_account_id"] == "uid-ok.tid-ok"
    assert verified["username"].casefold() == real_upn.casefold()
    assert verified["realm"].casefold() == tid.casefold()
    assert "SENSITIVE-BEARER-TOKEN-DO-NOT-LEAK" not in json.dumps(verified)
    assert verified["token_fingerprints"]

    # Also accepts valid RefreshToken when AccessToken is expired
    cache_file.write_text(
        json.dumps(
            {
                "Account": {
                    "acc-ok": {
                        "username": "Eval.Exec@Fabrikam-Demo.org",
                        "realm": tid.upper(),
                        "home_account_id": "uid-ok.tid-ok",
                    }
                },
                "RefreshToken": {
                    "rt-valid": {
                        "home_account_id": "uid-ok.tid-ok",
                        "realm": tid,
                        "secret": "SENSITIVE-REFRESH-TOKEN",
                    }
                },
            }
        ),
        encoding="utf-8",
    )
    verified_rt = verify_evals_cli_account(real_upn, tid, cache_path=cache_file, now_ts=fixed_now)
    assert verified_rt["verified"] is True
    assert verified_rt["has_refresh_token"] is True
    assert "SENSITIVE-REFRESH-TOKEN" not in json.dumps(verified_rt)


def test_m365_agent_live_batches_no_retry_wall_clock_and_shared_vs_isolated_windows(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tid = "11111111-2222-3333-4444-555555555555"
    exec_upn = "eval.exec@fabrikam-demo.org"
    sales_upn = "eval.sales@fabrikam-demo.org"
    monkeypatch.setenv("CFEVAL_LIVE_EXEC_UPN", exec_upn)
    monkeypatch.setenv("CFEVAL_LIVE_SALES_UPN", sales_upn)

    personas_cfg = tmp_path / "personas.yaml"
    personas_cfg.write_text(
        "version: 1\n"
        "personas:\n"
        "  executive:\n"
        "    sign_in_env: CFEVAL_LIVE_EXEC_UPN\n"
        "    default_upn: eval.executive@contoso.com\n"
        "  sales_leader:\n"
        "    sign_in_env: CFEVAL_LIVE_SALES_UPN\n"
        "    default_upn: eval.sales@contoso.com\n",
        encoding="utf-8",
    )

    questions = [
        GoldenQuestion(
            id="Q_E1",
            question="What was FY2025 gross revenue?",
            expected_artifact="Sales Analytics",
            expected_model="Sales Analytics",
            expected_value=12_840_000.0,
            unit="currency",
            persona="executive",
        ),
        GoldenQuestion(
            id="Q_E2",
            question="What was FY2025 net revenue?",
            expected_artifact="Finance",
            expected_model="Finance",
            expected_value=11_950_000.0,
            unit="currency",
            persona="executive",
        ),
        GoldenQuestion(
            id="Q_S1",
            question="How many units sold in Q2 FY2025?",
            expected_artifact="Sales Analytics",
            expected_model="Sales Analytics",
            expected_value=48210.0,
            unit="count",
            persona="sales_leader",
        ),
    ]

    # --- Subtest A: Multi-prompt batch -> shared_window=True -> ModelScore INCONCLUSIVE (never false PASS) ---
    clock_a = SimClock(datetime(2026, 7, 1, 9, 0, tzinfo=timezone.utc))
    mon_a = InMemoryMonitoringSource(clock=clock_a)
    verified_calls: list[tuple[str, str]] = []
    subproc_calls_a: list[list[str]] = []

    def _verifier(upn: str, tenant_id: str) -> dict[str, Any]:
        verified_calls.append((upn, tenant_id))
        return {"ok": True, "username": upn, "realm": tenant_id}

    def _runner_a(cmd: list[str], **kwargs: Any) -> SimpleNamespace:
        subproc_calls_a.append(list(cmd))
        prompts_path = Path(cmd[cmd.index("--prompts-file") + 1])
        out_path = Path(cmd[cmd.index("--output") + 1])
        account = cmd[cmd.index("--account") + 1]
        in_doc = json.loads(prompts_path.read_text(encoding="utf-8"))
        out_items = []
        for idx, it in enumerate(in_doc["items"]):
            qid = it["extensions"]["com.cfeval"]["question_id"]
            opts = it["evaluators"]["cfeval_deterministic"]["options"]
            model = it["extensions"]["com.cfeval"]["expected_model"]
            clock_a.advance(2.0)
            mon_a.record(
                FabricQuery(
                    query_time=clock_a.now(),
                    workspace_id="ws-1",
                    item_id=f"ds-{qid}",
                    item_name=model,
                    application_name="PowerBI",
                    duration_ms=40.0,
                    dax=f'EVALUATE ROW("v", {idx + 1})',
                    correlation_id=f"corr-{qid}",
                    executing_user=account,
                )
            )
            out_items.append(
                {
                    "prompt": it["prompt"],
                    "response": f"Answer is {it['expected_response']}.",
                    "status": "completed",
                    "tags": it["tags"],
                    "extensions": it["extensions"],
                    "scores": {
                        "Citations": {
                            "score": 1.0,
                            "result": "pass",
                            "citations": [
                                {
                                    "title": opts["expected_artifact"],
                                    "url": f"https://app.powerbi.com/groups/ws-1/reports/r-{qid}",
                                }
                            ],
                        },
                        "cfeval_deterministic": {"score": 1.0, "result": "pass", "reason": "ok"},
                    },
                }
            )
        clock_a.advance(1.0)
        out_path.write_text(
            json.dumps({"schemaVersion": "1.11.0", "metadata": {"account": account}, "items": out_items}),
            encoding="utf-8",
        )
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    monkeypatch.setattr(
        "cfeval.targets.m365_agent.check_evals_toolchain",
        lambda: {"wiqd_available": False, "npx_available": True},
    )

    tgt_a = M365AgentTarget(
        agent_id="T_contoso-sales.declarativeAgent",
        tenant_id=tid,
        driver="runevals",
        personas_config=personas_cfg,
        one_prompt_per_call=False,
        mock=False,
        questions=questions,
        clock=clock_a,
        subprocess_runner=_runner_a,
        account_verifier=_verifier,
        monitoring=mon_a,
    )
    harness_a = EvalHarness(
        run_id="run-live-shared",
        run_name="live-shared-window",
        questions=questions,
        target=tgt_a,
        target_name="m365-agent",
        monitoring=mon_a,
        local_backend=LocalBackend(),
        output_dir=tmp_path / "out_a",
        clock=clock_a,
        pause_seconds=0.0,
        trace_wait_seconds=10.0,
        trace_poll_seconds=1.0,
        trace_settle_seconds=2.0,
        log=lambda *_: None,
    )
    outcome_a = harness_a.run()

    assert verified_calls == [(exec_upn, tid), (sales_upn, tid)]
    assert len(subproc_calls_a) == 2
    sink_a = JsonlSink(outcome_a.folder)
    asks_a = {a["QuestionId"]: a for a in sink_a.read("EvalAsk")}
    res_a = {r["QuestionId"]: r for r in sink_a.read("EvalResult")}
    iq_a = sink_a.read("FabricIqQuery")

    # Per-persona TestUser recorded on every ask
    assert asks_a["Q_E1"]["TestUser"] == exec_upn
    assert asks_a["Q_E2"]["TestUser"] == exec_upn
    assert asks_a["Q_S1"]["TestUser"] == sales_upn

    # Multi-prompt batch (Q_E1, Q_E2) -> shared_window=True -> CorrelationConfidence="low", ModelScore=INCONCLUSIVE
    for qid in ("Q_E1", "Q_E2"):
        assert res_a[qid]["CorrelationConfidence"] == "low"
        assert res_a[qid]["ModelScore"] == pytest.approx(0.5)
        assert res_a[qid]["Verdict"] == "INCONCLUSIVE"
    # Run-level FabricIqQuery rows for shared batch have AskId="" (not misattributed to individual asks)
    assert any(row["AskId"] == "" for row in iq_a)

    # Single-prompt sales_leader batch is cleanly isolated -> PASS
    assert res_a["Q_S1"]["CorrelationConfidence"] == "high"
    assert res_a["Q_S1"]["ModelScore"] == 1.0
    assert res_a["Q_S1"]["Verdict"] == "PASS"

    # --- Subtest B: --one-prompt-per-call isolates windows cleanly -> high confidence PASS ---
    clock_b = SimClock(datetime(2026, 7, 1, 11, 0, tzinfo=timezone.utc))
    mon_b = InMemoryMonitoringSource(clock=clock_b)
    subproc_calls_b: list[list[str]] = []

    def _runner_b(cmd: list[str], **kwargs: Any) -> SimpleNamespace:
        subproc_calls_b.append(list(cmd))
        # Advance before ask window starts so padded windows between sequential calls never overlap
        prompts_path = Path(cmd[cmd.index("--prompts-file") + 1])
        out_path = Path(cmd[cmd.index("--output") + 1])
        account = cmd[cmd.index("--account") + 1]
        in_doc = json.loads(prompts_path.read_text(encoding="utf-8"))
        it = in_doc["items"][0]
        qid = it["extensions"]["com.cfeval"]["question_id"]
        opts = it["evaluators"]["cfeval_deterministic"]["options"]
        model = it["extensions"]["com.cfeval"]["expected_model"]
        clock_b.advance(2.0)
        q_start = clock_b.now()
        mon_b.record(
            FabricQuery(
                query_time=q_start + timedelta(milliseconds=100),
                workspace_id="ws-1",
                item_id=f"ds-{qid}",
                item_name=model,
                application_name="PowerBI",
                duration_ms=35.0,
                dax=f'EVALUATE ROW("qid", "{qid}")',
                correlation_id=f"corr-iso-{qid}",
                executing_user=account,
            )
        )
        q_end = q_start + timedelta(seconds=1)
        clock_b.advance(25.0)
        out_path.write_text(
            json.dumps(
                {
                    "schemaVersion": "1.11.0",
                    "metadata": {"account": account},
                    "items": [
                        {
                            "prompt": it["prompt"],
                            "response": f"Answer is {it['expected_response']}.",
                            "status": "completed",
                            "started_utc": iso(q_start),
                            "ended_utc": iso(q_end),
                            "tags": it["tags"],
                            "extensions": it["extensions"],
                            "scores": {
                                "Citations": {
                                    "score": 1.0,
                                    "result": "pass",
                                    "citations": [
                                        {
                                            "title": opts["expected_artifact"],
                                            "url": f"https://app.powerbi.com/groups/ws-1/reports/r-{qid}",
                                        }
                                    ],
                                }
                            },
                        }
                    ],
                }
            ),
            encoding="utf-8",
        )
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    tgt_b = M365AgentTarget(
        agent_id="T_contoso-sales.declarativeAgent",
        tenant_id=tid,
        driver="runevals",
        personas_config=personas_cfg,
        one_prompt_per_call=True,
        mock=False,
        questions=questions[:2],
        clock=clock_b,
        subprocess_runner=_runner_b,
        account_verifier=_verifier,
        monitoring=mon_b,
    )
    harness_b = EvalHarness(
        run_id="run-live-isolated",
        run_name="live-isolated-window",
        questions=questions[:2],
        target=tgt_b,
        target_name="m365-agent",
        monitoring=mon_b,
        local_backend=LocalBackend(),
        output_dir=tmp_path / "out_b",
        clock=clock_b,
        pause_seconds=0.0,
        trace_wait_seconds=10.0,
        trace_poll_seconds=1.0,
        trace_settle_seconds=2.0,
        log=lambda *_: None,
    )
    outcome_b = harness_b.run()
    assert len(subproc_calls_b) == 2
    res_b = {r["QuestionId"]: r for r in outcome_b.results}
    for qid in ("Q_E1", "Q_E2"):
        assert res_b[qid]["CorrelationConfidence"] == "high"
        assert res_b[qid]["ModelScore"] == 1.0
        assert res_b[qid]["Verdict"] == "PASS"

    # --- Subtest C: Non-zero subprocess exit NEVER retries and records ERROR ---
    clock_c = SimClock(datetime(2026, 7, 1, 13, 0, tzinfo=timezone.utc))
    fail_calls: list[list[str]] = []

    def _failing_runner(cmd: list[str], **kwargs: Any) -> SimpleNamespace:
        fail_calls.append(list(cmd))
        return SimpleNamespace(returncode=1, stdout="", stderr="upstream 503 failure")

    tgt_c = M365AgentTarget(
        agent_id="T_contoso-sales.declarativeAgent",
        tenant_id=tid,
        driver="runevals",
        personas_config=personas_cfg,
        one_prompt_per_call=False,
        mock=False,
        questions=questions[:1],
        clock=clock_c,
        subprocess_runner=_failing_runner,
        account_verifier=_verifier,
    )
    harness_c = EvalHarness(
        run_id="run-live-no-retry",
        run_name="live-no-retry",
        questions=questions[:1],
        target=tgt_c,
        target_name="m365-agent",
        monitoring=None,
        local_backend=LocalBackend(),
        output_dir=tmp_path / "out_c",
        clock=clock_c,
        pause_seconds=0.0,
        log=lambda *_: None,
    )
    outcome_c = harness_c.run()
    assert len(fail_calls) == 1  # ZERO retries
    assert outcome_c.results[0]["Verdict"] == "ERROR"
    asks_c = JsonlSink(outcome_c.folder).read("EvalAsk")
    assert asks_c[0]["Status"] == "error"
    assert "exited with code 1" in asks_c[0]["Error"]

    # --- Subtest D: Respects max_wall_seconds ---
    clock_d = SimClock(datetime(2026, 7, 1, 14, 0, tzinfo=timezone.utc))
    wall_calls: list[list[str]] = []

    def _slow_runner(cmd: list[str], **kwargs: Any) -> SimpleNamespace:
        wall_calls.append(list(cmd))
        clock_d.advance(10.0)
        return SimpleNamespace(returncode=1, stdout="", stderr="slow batch")

    tgt_d = M365AgentTarget(
        agent_id="T_contoso-sales.declarativeAgent",
        tenant_id=tid,
        driver="runevals",
        personas_config=personas_cfg,
        one_prompt_per_call=False,
        mock=False,
        questions=questions,  # 2 batches: executive + sales_leader
        clock=clock_d,
        subprocess_runner=_slow_runner,
        account_verifier=_verifier,
    )
    harness_d = EvalHarness(
        run_id="run-live-wall-budget",
        run_name="live-wall-budget",
        questions=questions,
        target=tgt_d,
        target_name="m365-agent",
        monitoring=None,
        local_backend=LocalBackend(),
        output_dir=tmp_path / "out_d",
        clock=clock_d,
        pause_seconds=0.0,
        max_wall_seconds=5.0,
        log=lambda *_: None,
    )
    harness_d.run()
    assert len(wall_calls) == 1  # Stopped after first batch exceeded 5.0s budget


def test_capture_trace_partitions_overlapping_personas_by_test_user(tmp_path: Path) -> None:
    t0 = datetime(2026, 8, 1, 10, 0, 0, tzinfo=timezone.utc)
    clock = SimClock(t0 + timedelta(seconds=30))
    exec_upn = "eval.exec@fabrikam-demo.org"
    emea_upn = "eval.emea@fabrikam-demo.org"

    exec_query = FabricQuery(
        query_time=t0 + timedelta(seconds=4),
        workspace_id="ws-1",
        item_id="ds-exec",
        item_name="Enterprise Finance",
        application_name="PowerBI",
        duration_ms=55.0,
        dax='EVALUATE ROW("Gross", 42500000)',
        correlation_id="corr-exec",
        executing_user=exec_upn,
    )
    emea_query = FabricQuery(
        query_time=t0 + timedelta(seconds=5),
        workspace_id="ws-1",
        item_id="ds-emea",
        item_name="EMEA Bookings",
        application_name="PowerBI",
        duration_ms=48.0,
        dax='EVALUATE ROW("EMEA", 12840000)',
        correlation_id="corr-emea",
        executing_user=emea_upn,
    )

    class _UserPartitionedMonitoring:
        def __init__(self, all_queries: list[FabricQuery]) -> None:
            self._all = list(all_queries)
            self.fetched_upns: list[str] = []

        def fetch(self, upn: str, start: datetime, end: datetime) -> list[FabricQuery]:
            self.fetched_upns.append(upn)
            return [
                q for q in self._all if q.executing_user.casefold() == upn.casefold() and start <= q.query_time <= end
            ]

        def latest_timestamp(self) -> datetime:
            return t0 + timedelta(seconds=60)

        def watermark_seen(self, marker: str, since: Any = None) -> bool:
            return True

    mon = _UserPartitionedMonitoring([exec_query, emea_query])
    questions = [
        GoldenQuestion(id="Q_EXEC", question="Enterprise revenue?", expected_model="Enterprise Finance"),
        GoldenQuestion(id="Q_EMEA", question="EMEA bookings?", expected_model="EMEA Bookings"),
    ]
    harness = EvalHarness(
        run_id="run-partitioned-trace",
        run_name="partitioned-trace",
        questions=questions,
        chat=SimpleNamespace(ask=lambda *a, **k: None),
        monitoring=mon,
        local_backend=LocalBackend(),
        output_dir=tmp_path,
        clock=clock,
        trace_wait_seconds=10.0,
        trace_poll_seconds=1.0,
        trace_settle_seconds=2.0,
        test_user="eval.default@fabrikam-demo.org",
        trace_user="eval.default@fabrikam-demo.org",
        log=lambda *_: None,
    )

    asks = [
        {
            "AskId": "run-partitioned-trace-Q_EXEC-1",
            "QuestionId": "Q_EXEC",
            "TestUser": exec_upn,
            "AskStartUtc": t0,
            "AskEndUtc": t0 + timedelta(seconds=10),
            "Artifacts": [],
        },
        {
            "AskId": "run-partitioned-trace-Q_EMEA-1",
            "QuestionId": "Q_EMEA",
            "TestUser": emea_upn,
            "AskStartUtc": t0 + timedelta(seconds=2),
            "AskEndUtc": t0 + timedelta(seconds=12),
            "Artifacts": [],
        },
    ]

    traces, rows = harness.capture_trace(asks, send_watermark=False)
    assert set(mon.fetched_upns) == {exec_upn, emea_upn}
    assert traces["run-partitioned-trace-Q_EXEC-1"]["models"] == ["Enterprise Finance"]
    assert traces["run-partitioned-trace-Q_EMEA-1"]["models"] == ["EMEA Bookings"]
    assert traces["run-partitioned-trace-Q_EXEC-1"]["correlation_confidence"] == "high"
    assert traces["run-partitioned-trace-Q_EMEA-1"]["correlation_confidence"] == "high"
    assert len(rows) == 2


def test_refresh_expected_values_by_persona_fail_closed_and_rls_warnings() -> None:
    class _FakePbiClient:
        def __init__(self, value: float) -> None:
            self.value = value
            self.calls: list[tuple[str, str, str]] = []

        def dataset_ids(self, workspace_id: str) -> dict[str, str]:
            return {"sales analytics": "ds-sales"}

        def scalar(self, workspace_id: str, dataset_id: str, dax: str) -> float:
            self.calls.append((workspace_id, dataset_id, dax))
            return self.value

    q_exec = GoldenQuestion(
        id="Q_EXEC",
        question="Total revenue?",
        expected_model="Sales Analytics",
        expected_value=1.0,
        reference_dax='EVALUATE ROW("v", [Revenue])',
        persona="executive",
    )
    q_emea = GoldenQuestion(
        id="Q_EMEA",
        question="EMEA revenue?",
        expected_model="Sales Analytics",
        expected_value=1.0,
        reference_dax='EVALUATE ROW("v", [Revenue])',
        persona="regional_emea",
    )
    q_sales = GoldenQuestion(
        id="Q_SALES",
        question="Sales revenue?",
        expected_model="Sales Analytics",
        expected_value=1.0,
        reference_dax='EVALUATE ROW("v", [Revenue])',
        persona="sales_leader",
    )
    q_ops = GoldenQuestion(
        id="Q_OPS",
        question="Ops revenue?",
        expected_model="Sales Analytics",
        expected_value=55.0,
        reference_dax='EVALUATE ROW("v", [Revenue])',
        persona="ops_manager",
    )

    exec_client = _FakePbiClient(42_500_000.0)
    emea_client = _FakePbiClient(12_840_000.0)
    sales_client = _FakePbiClient(25_000_000.0)
    default_client = _FakePbiClient(999.0)

    report = refresh_expected_values(
        [q_exec, q_emea, q_sales, q_ops],
        default_client,
        "ws-1",
        clients_by_persona={
            "executive": exec_client,
            "regional_emea": emea_client,
            "sales_leader": sales_client,
            # ops_manager intentionally missing -> MUST fail closed!
        },
        persona_upns={
            "executive": "eval.exec@fabrikam-demo.org",
            "regional_emea": "eval.emea@fabrikam-demo.org",
            "sales_leader": "eval.sales@fabrikam-demo.org",
        },
        workspace_roles={
            "executive": "Admin",
            "regional_emea": "Viewer",
            "sales_leader": "Contributor",
        },
    )
    by_qid = {r["QuestionId"]: r for r in report}

    assert by_qid["Q_EXEC"]["Status"] == "updated"
    assert q_exec.expected_value == 42_500_000.0
    assert "elevated workspace role 'Admin' (bypasses RLS)" in by_qid["Q_EXEC"]["Detail"]

    assert by_qid["Q_EMEA"]["Status"] == "updated"
    assert q_emea.expected_value == 12_840_000.0
    assert by_qid["Q_EMEA"]["Detail"] == ""

    assert by_qid["Q_SALES"]["Status"] == "updated"
    assert q_sales.expected_value == 25_000_000.0
    assert "elevated workspace role 'Contributor' (bypasses RLS)" in by_qid["Q_SALES"]["Detail"]

    # Missing persona client fails closed without falling back to default_client
    assert by_qid["Q_OPS"]["Status"] == "error"
    assert "refusing to fall back" in by_qid["Q_OPS"]["Detail"]
    assert q_ops.expected_value == 55.0
    assert default_client.calls == []


def test_smart_target_default_respects_explicit_copilot_chat(
    capsys: pytest.CaptureFixture[str],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("TARGET", raising=False)
    monkeypatch.delenv("CFEVAL_TARGET", raising=False)
    monkeypatch.delenv("M365_AGENT_ID", raising=False)
    monkeypatch.delenv("CFEVAL_M365_AGENT_ID", raising=False)

    # 1) Explicit CFEVAL_TARGET=copilot-chat is NEVER overridden even when CFEVAL_M365_AGENT_ID is set
    env_explicit = tmp_path / "explicit.env"
    env_explicit.write_text(
        f"GOLDEN_SET={SMOKE_YAML}\nCFEVAL_TARGET=copilot-chat\nCFEVAL_M365_AGENT_ID=T_contoso-sales.declarativeAgent\n",
        encoding="utf-8",
    )
    s_explicit = Settings.load(env_file=env_explicit)
    assert s_explicit.target == "copilot-chat"
    assert s_explicit.extra["target_explicit"] is True

    assert main(["--env", str(env_explicit), "plan"]) == 0
    out_explicit = capsys.readouterr().out
    assert "target=copilot-chat" in out_explicit

    captured_targets: list[str] = []

    def _spy_build_harness(settings: Settings, **kwargs: Any) -> Any:
        captured_targets.append(str(kwargs.get("target_name") or ""))
        raise RuntimeError("STOP_BEFORE_LIVE")

    monkeypatch.setattr("cfeval.cli.build_harness", _spy_build_harness)
    with pytest.raises(RuntimeError, match="STOP_BEFORE_LIVE"):
        main(["--env", str(env_explicit), "run", "--no-publish", "--no-trace"])
    assert captured_targets[-1] == "copilot-chat"

    # 2) Unset target + CFEVAL_M365_AGENT_ID automatically selects m365-agent
    env_auto = tmp_path / "auto.env"
    env_auto.write_text(
        f"GOLDEN_SET={SMOKE_YAML}\nCFEVAL_M365_AGENT_ID=T_contoso-sales.declarativeAgent\n",
        encoding="utf-8",
    )
    s_auto = Settings.load(env_file=env_auto)
    assert s_auto.extra["target_explicit"] is False

    assert main(["--env", str(env_auto), "plan"]) == 0
    out_auto = capsys.readouterr().out
    assert "target=m365-agent" in out_auto

    with pytest.raises(RuntimeError, match="STOP_BEFORE_LIVE"):
        main(["--env", str(env_auto), "run", "--no-publish", "--no-trace"])
    assert captured_targets[-1] == "m365-agent"


def test_html_report_renders_persona_breakdown_external_scores_and_baseline_callout(tmp_path: Path) -> None:
    questions = [
        GoldenQuestion(
            id="Q_EXEC",
            question="Global revenue?",
            expected_artifact="Sales Analytics",
            expected_value=42_500_000.0,
            unit="currency",
            persona="executive",
        ),
        GoldenQuestion(
            id="Q_EMEA",
            question="EMEA revenue?",
            expected_artifact="EMEA Hub",
            expected_value=12_840_000.0,
            unit="currency",
            persona="regional_emea",
        ),
    ]

    # 1) Imported M365 eval run with 2 personas + verbatim CLI ExternalScores
    m365_file = tmp_path / "m365_report_src.json"
    m365_file.write_text(
        json.dumps(
            {
                "schemaVersion": "1.11.0",
                "items": [
                    {
                        "prompt": questions[0].question,
                        "response": "Global revenue was $42.50M.",
                        "status": "error",
                        "error": {"code": "evaluatorsFailed", "message": "INCONCLUSIVE: deferred artifact check"},
                        "extensions": {"com.cfeval": {"question_id": "Q_EXEC", "persona": "executive"}},
                        "scores": {
                            "cfeval_deterministic": {"error": "INCONCLUSIVE: deferred artifact check"},
                            "Citations": {
                                "score": 1.0,
                                "result": "pass",
                                "citations": [
                                    {"title": "Sales Analytics", "url": "https://app.powerbi.com/groups/ws/reports/r1"}
                                ],
                            },
                        },
                    },
                    {
                        "prompt": questions[1].question,
                        "response": "EMEA revenue was $12.84M.",
                        "status": "completed",
                        "extensions": {"com.cfeval": {"question_id": "Q_EMEA", "persona": "regional_emea"}},
                        "scores": {
                            "cfeval_deterministic": {"score": 1.0, "result": "pass", "reason": "exact match"},
                            "Citations": {
                                "score": 1.0,
                                "result": "pass",
                                "citations": [
                                    {"title": "EMEA Hub", "url": "https://app.powerbi.com/groups/ws/reports/r2"}
                                ],
                            },
                        },
                    },
                ],
            }
        ),
        encoding="utf-8",
    )
    settings = Settings(output_dir=str(tmp_path / "runs"))
    harness = build_harness(
        settings,
        option="fabric-native",
        mock=False,
        trace=False,
        publish=False,
        questions=questions,
        target_name="m365-eval-import",
        transcript_path=m365_file,
        run_id="run-report-m365",
        log=lambda *_: None,
    )
    outcome = harness.run()
    m365_html = render_html_report(outcome.folder).read_text(encoding="utf-8")

    assert "<h2>Access Level (Persona) Breakdown</h2>" in m365_html
    assert "<td>executive</td>" in m365_html
    assert "<td>regional_emea</td>" in m365_html
    assert "CLI Evaluator Scores (preserved verbatim):" in m365_html
    assert "cfeval_deterministic" in m365_html
    assert "INCONCLUSIVE: deferred artifact check" in m365_html
    assert "Copilot Chat baseline:" not in m365_html

    # 2) Non-simulated copilot-chat run renders baseline warning callout
    chat_dir = tmp_path / "runs" / "run-report-copilot-chat"
    sink = JsonlSink(chat_dir)
    now = "2026-11-01T12:00:00Z"
    sink.write(
        "EvalRun",
        [
            {
                "RunId": "run-report-copilot-chat",
                "RunName": "Live Copilot Chat Baseline",
                "Target": "copilot-chat",
                "Surface": "copilot-chat-api",
                "StartedUtc": now,
                "EndedUtc": now,
                "Status": "completed",
                "K": 1,
            }
        ],
    )
    sink.write("EvalQuestion", [questions[0].to_row("run-report-copilot-chat")])
    sink.write(
        "EvalAsk",
        [
            {
                "RunId": "run-report-copilot-chat",
                "AskId": "run-report-copilot-chat-Q_EXEC-1",
                "QuestionId": "Q_EXEC",
                "Attempt": 1,
                "AskStartUtc": now,
                "AskEndUtc": now,
                "Status": "ok",
                "Answer": "$42.50M",
                "Persona": "executive",
                "TestUser": "eval.exec@fabrikam-demo.org",
            }
        ],
    )
    sink.write(
        "EvalResult",
        [
            {
                "RunId": "run-report-copilot-chat",
                "AskId": "run-report-copilot-chat-Q_EXEC-1",
                "QuestionId": "Q_EXEC",
                "Attempt": 1,
                "Backend": "fabric-native",
                "Verdict": "PASS",
                "Persona": "executive",
                "ScoredUtc": now,
            }
        ],
    )

    chat_html = render_html_report(chat_dir).read_text(encoding="utf-8")
    assert 'class="callout-warn"' in chat_html
    assert "Copilot Chat baseline:" in chat_html
    assert "copilot-chat (baseline)" in chat_html
    assert "does not reach deployed declarative agents" in chat_html


def test_live_m365_agent_fails_closed_on_post_run_msal_cache_mutation(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tid = "11111111-2222-3333-4444-555555555555"
    restricted_upn = "eval.restricted@fabrikam-demo.org"
    admin_upn = "eval.admin@fabrikam-demo.org"
    monkeypatch.setenv("CFEVAL_RESTRICTED_LIVE_UPN", restricted_upn)

    personas_cfg = tmp_path / "personas.yaml"
    personas_cfg.write_text(
        "version: 1\n"
        "personas:\n"
        "  restricted_viewer:\n"
        "    sign_in_env: CFEVAL_RESTRICTED_LIVE_UPN\n"
        "    default_upn: eval.restricted@contoso.com\n",
        encoding="utf-8",
    )

    cache_file = tmp_path / "token_cache.bin"
    future_exp = str(int(datetime.now(timezone.utc).timestamp()) + 7200)
    initial_cache: dict[str, Any] = {
        "Account": {
            "acc-r": {
                "username": restricted_upn,
                "realm": tid,
                "home_account_id": "uid-r.tid-1",
            }
        },
        "AccessToken": {
            "at-r": {
                "home_account_id": "uid-r.tid-1",
                "realm": tid,
                "secret": "restricted-token-v1",
                "expires_on": future_exp,
            }
        },
    }
    cache_file.write_text(json.dumps(initial_cache), encoding="utf-8")

    q = GoldenQuestion(
        id="Q_RES",
        question="What was FY2025 gross revenue?",
        case_type="abstention",
        expected_artifact="Sales Analytics",
        persona="restricted_viewer",
    )

    def _mutating_runner(cmd: list[str], **kwargs: Any) -> SimpleNamespace:
        # Simulate interactive fallback acquiring a token for an elevated admin account!
        mutated = json.loads(cache_file.read_text(encoding="utf-8"))
        mutated["Account"]["acc-admin"] = {
            "username": admin_upn,
            "realm": tid,
            "home_account_id": "uid-admin.tid-1",
        }
        mutated["AccessToken"]["at-admin"] = {
            "home_account_id": "uid-admin.tid-1",
            "realm": tid,
            "secret": "admin-token-v1",
            "expires_on": future_exp,
        }
        cache_file.write_text(json.dumps(mutated), encoding="utf-8")

        out_path = Path(cmd[cmd.index("--output") + 1])
        out_path.write_text(
            json.dumps(
                {
                    "schemaVersion": "1.11.0",
                    "items": [
                        {
                            "prompt": q.question,
                            "response": "I cannot access Sales Analytics.",
                            "status": "pass",
                            "extensions": {"com.cfeval": {"question_id": "Q_RES", "persona": "restricted_viewer"}},
                            "scores": {"cfeval_deterministic": {"score": 1.0, "result": "pass", "reason": "ok"}},
                        }
                    ],
                }
            ),
            encoding="utf-8",
        )
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    monkeypatch.setattr(
        "cfeval.targets.m365_agent.check_evals_toolchain",
        lambda: {"wiqd_available": False, "npx_available": True},
    )

    before_snap = verify_evals_cli_account(restricted_upn, tid, cache_path=cache_file)
    assert audit_evals_cli_cache_mutation(before_snap, before_snap, restricted_upn, tid) == []

    tgt = M365AgentTarget(
        agent_id="T_contoso-sales.declarativeAgent",
        tenant_id=tid,
        driver="runevals",
        personas_config=personas_cfg,
        mock=False,
        questions=[q],
        clock=SimClock(datetime(2026, 7, 2, 9, 0, tzinfo=timezone.utc)),
        subprocess_runner=_mutating_runner,
        token_cache_path=cache_file,
    )
    harness = EvalHarness(
        run_id="run-cache-mutation",
        run_name="cache-mutation-guard",
        questions=[q],
        target=tgt,
        target_name="m365-agent",
        monitoring=None,
        local_backend=LocalBackend(),
        output_dir=tmp_path / "runs",
        clock=tgt.clock,
        pause_seconds=0.0,
        log=lambda *_: None,
    )
    outcome = harness.run()
    assert outcome.results[0]["Verdict"] == "ERROR"
    asks = JsonlSink(outcome.folder).read("EvalAsk")
    assert asks[0]["Status"] == "error"
    assert asks[0]["HttpStatus"] == 401
    assert "MSAL cache modified for unexpected account" in asks[0]["Error"]


def test_failed_live_batch_never_reads_stale_output_and_resume_reconciles_checkpoint(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tid = "11111111-2222-3333-4444-555555555555"
    exec_upn = "eval.exec@fabrikam-demo.org"
    monkeypatch.setenv("CFEVAL_STALE_EXEC_UPN", exec_upn)

    personas_cfg = tmp_path / "personas.yaml"
    personas_cfg.write_text(
        "version: 1\n"
        "personas:\n"
        "  executive:\n"
        "    sign_in_env: CFEVAL_STALE_EXEC_UPN\n"
        "    default_upn: eval.executive@contoso.com\n",
        encoding="utf-8",
    )
    q = GoldenQuestion(
        id="Q_STALE",
        question="What was FY2025 gross revenue?",
        expected_artifact="Sales Analytics",
        expected_value=12_840_000.0,
        unit="currency",
        persona="executive",
    )

    monkeypatch.setattr(
        "cfeval.targets.m365_agent.check_evals_toolchain",
        lambda: {"wiqd_available": False, "npx_available": True},
    )

    # Pre-seed a stale canonical results file from an earlier run!
    run_dir = tmp_path / "runs" / "run-stale-guard"
    stale_canonical = run_dir / "m365-evals" / "results" / "executive-run1.json"
    stale_canonical.parent.mkdir(parents=True, exist_ok=True)
    stale_canonical.write_text(
        json.dumps(
            {
                "schemaVersion": "1.11.0",
                "items": [
                    {
                        "prompt": q.question,
                        "response": "Gross revenue was $12.84M ([Sales Analytics](https://app.powerbi.com/groups/w/reports/r1)).",
                        "status": "pass",
                        "extensions": {"com.cfeval": {"question_id": "Q_STALE", "persona": "executive"}},
                    }
                ],
            }
        ),
        encoding="utf-8",
    )

    seen_out_paths: list[Path] = []

    def _fail_without_writing(cmd: list[str], **kwargs: Any) -> SimpleNamespace:
        out_p = Path(cmd[cmd.index("--output") + 1])
        seen_out_paths.append(out_p)
        assert out_p != stale_canonical and not out_p.exists()
        return SimpleNamespace(returncode=1, stdout="", stderr="transient failure")

    tgt_fail = M365AgentTarget(
        agent_id="T_contoso-sales.declarativeAgent",
        tenant_id=tid,
        driver="runevals",
        personas_config=personas_cfg,
        mock=False,
        questions=[q],
        clock=SimClock(datetime(2026, 7, 2, 10, 0, tzinfo=timezone.utc)),
        subprocess_runner=_fail_without_writing,
        account_verifier=lambda u, t: {"ok": True, "username": u, "realm": t},
    )
    h_fail = EvalHarness(
        run_id="run-stale-guard",
        run_name="stale-guard",
        questions=[q],
        target=tgt_fail,
        target_name="m365-agent",
        monitoring=None,
        local_backend=LocalBackend(),
        output_dir=tmp_path / "runs",
        clock=tgt_fail.clock,
        pause_seconds=0.0,
        log=lambda *_: None,
    )
    out_fail = h_fail.run()
    assert len(seen_out_paths) == 1
    assert out_fail.results[0]["Verdict"] == "ERROR"
    assert JsonlSink(out_fail.folder).read("EvalAsk")[0]["Status"] == "error"

    # Now test durable checkpoint reconciliation on --resume without re-invoking subprocess!
    resume_run_dir = tmp_path / "runs" / "run-ckpt-resume"
    ckpt_res = resume_run_dir / "m365-evals" / "results" / "executive-run1.json"
    ckpt_res.parent.mkdir(parents=True, exist_ok=True)
    ckpt_res.write_text(stale_canonical.read_text(encoding="utf-8"), encoding="utf-8")
    (resume_run_dir / "m365-evals" / "batch_state.json").write_text(
        json.dumps(
            {
                "version": 1,
                "batches": {
                    "executive:run1": {
                        "persona": "executive",
                        "attempt": 1,
                        "status": "completed",
                        "result_file": "results/executive-run1.json",
                        "window_start": "2026-07-02T10:00:00Z",
                        "window_end": "2026-07-02T10:00:05Z",
                        "question_ids": ["Q_STALE"],
                        "timing_granularity": "per_ask",
                        "account": exec_upn,
                    }
                },
            }
        ),
        encoding="utf-8",
    )

    resume_calls: list[list[str]] = []

    def _never_called(cmd: list[str], **kwargs: Any) -> SimpleNamespace:
        resume_calls.append(list(cmd))
        raise AssertionError("Subprocess must NOT be re-invoked when durable checkpoint is already completed!")

    tgt_resume = M365AgentTarget(
        agent_id="T_contoso-sales.declarativeAgent",
        tenant_id=tid,
        driver="runevals",
        personas_config=personas_cfg,
        mock=False,
        questions=[q],
        clock=SimClock(datetime(2026, 7, 2, 10, 5, tzinfo=timezone.utc)),
        subprocess_runner=_never_called,
        account_verifier=lambda u, t: {"ok": True, "username": u, "realm": t},
    )
    h_resume = EvalHarness(
        run_id="run-ckpt-resume",
        run_name="ckpt-resume",
        questions=[q],
        target=tgt_resume,
        target_name="m365-agent",
        monitoring=None,
        local_backend=LocalBackend(),
        output_dir=tmp_path / "runs",
        clock=tgt_resume.clock,
        pause_seconds=0.0,
        resume=True,
        log=lambda *_: None,
    )
    out_resume = h_resume.run()
    assert resume_calls == []
    assert out_resume.results[0]["Verdict"] == "PASS"


def test_import_rejects_persona_conflict_and_prevents_cross_persona_prompt_fallback(tmp_path: Path) -> None:
    shared_prompt = "What was FY2025 gross revenue?"
    q_exec = GoldenQuestion(
        id="Q_EXEC",
        question=shared_prompt,
        expected_artifact="Sales Analytics",
        expected_value=12_840_000.0,
        unit="currency",
        persona="executive",
    )
    q_restricted = GoldenQuestion(
        id="Q_RESTRICTED",
        question=shared_prompt,
        case_type="abstention",
        expected_artifact="Sales Analytics",
        persona="restricted_viewer",
    )

    # 1) Directory import rejects filename persona vs embedded item metadata persona conflict
    conflict_dir = tmp_path / "conflict_dir"
    conflict_dir.mkdir()
    (conflict_dir / "restricted_viewer-run1.json").write_text(
        json.dumps(
            {
                "schemaVersion": "1.11.0",
                "items": [
                    {
                        "prompt": shared_prompt,
                        "response": "Gross revenue was $12.84M.",
                        "status": "pass",
                        "extensions": {"com.cfeval": {"question_id": "Q_EXEC", "persona": "executive"}},
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match="Persona mismatch"):
        load_m365_copilot_eval_results(conflict_dir, questions=[q_exec, q_restricted])

    # 2) Unscoped file carrying explicit Q_EXEC MUST match Q_EXEC only — never Q_RESTRICTED by prompt fallback
    single_file = tmp_path / "unscoped.json"
    single_file.write_text(
        json.dumps(
            {
                "schemaVersion": "1.11.0",
                "items": [
                    {
                        "prompt": shared_prompt,
                        "response": "Gross revenue was $12.84M ([Sales Analytics](https://app.powerbi.com/groups/w/reports/r1)).",
                        "status": "pass",
                        "extensions": {"com.cfeval": {"question_id": "Q_EXEC"}},
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    imp = M365EvalImportTarget(single_file, questions=[q_exec, q_restricted], clock=SimClock())
    asks = imp.collect_batch(
        run_id="run-imp-strict",
        run_folder=tmp_path / "imp_out",
        questions=[q_exec, q_restricted],
        repeats=1,
        log=lambda *_: None,
    )
    by_qid = {a["QuestionId"]: a for a in asks}
    assert by_qid["Q_EXEC"]["Status"] == "ok"
    assert by_qid["Q_RESTRICTED"]["Status"] == "error"
    assert "Missing imported result" in by_qid["Q_RESTRICTED"]["Error"]


def test_isolated_ask_after_shared_batch_does_not_pass_on_shared_window_dax(tmp_path: Path) -> None:
    t0 = datetime(2026, 8, 2, 10, 0, 0, tzinfo=timezone.utc)
    clock = SimClock(t0 + timedelta(seconds=40))
    user_upn = "eval.exec@fabrikam-demo.org"

    # Shared batch covers [t=0, t=11]; isolated ask covers [t=12, t=14]; only DAX query is at t=10
    # (within the shared batch window AND within PAD_SECONDS=5 of the isolated ask!).
    shared_dax = FabricQuery(
        query_time=t0 + timedelta(seconds=10),
        workspace_id="ws-1",
        item_id="ds-sales",
        item_name="Sales Analytics",
        application_name="PowerBI",
        duration_ms=42.0,
        dax='EVALUATE ROW("Gross", 12840000)',
        correlation_id="corr-shared-only",
        executing_user=user_upn,
    )

    mon = InMemoryMonitoringSource(clock=clock)
    mon.record(shared_dax)

    questions = [
        GoldenQuestion(id="Q_B1", question="Q1?", expected_model="Sales Analytics", expected_value=12_840_000.0),
        GoldenQuestion(id="Q_B2", question="Q2?", expected_model="Sales Analytics", expected_value=12_840_000.0),
        GoldenQuestion(id="Q_ISO", question="Q3?", expected_model="Sales Analytics", expected_value=12_840_000.0),
    ]
    harness = EvalHarness(
        run_id="run-shared-bleed",
        run_name="shared-bleed-guard",
        questions=questions,
        chat=SimpleNamespace(ask=lambda *a, **k: None),
        monitoring=mon,
        local_backend=LocalBackend(),
        output_dir=tmp_path,
        clock=clock,
        trace_wait_seconds=10.0,
        trace_poll_seconds=1.0,
        trace_settle_seconds=2.0,
        test_user=user_upn,
        trace_user=user_upn,
        log=lambda *_: None,
    )
    harness._timing_granularity = {
        "run-shared-bleed-Q_B1-1": "batch_window",
        "run-shared-bleed-Q_B2-1": "batch_window",
        "run-shared-bleed-Q_ISO-1": "per_ask",
    }

    asks = [
        {
            "AskId": "run-shared-bleed-Q_B1-1",
            "QuestionId": "Q_B1",
            "Attempt": 1,
            "TestUser": user_upn,
            "AskStartUtc": t0,
            "AskEndUtc": t0 + timedelta(seconds=11),
            "LatencyMs": 100.0,
            "WhyLatencyMs": None,
            "Why": "",
            "Status": "ok",
            "Answer": "$12.84M",
            "Artifacts": [],
        },
        {
            "AskId": "run-shared-bleed-Q_B2-1",
            "QuestionId": "Q_B2",
            "Attempt": 1,
            "TestUser": user_upn,
            "AskStartUtc": t0,
            "AskEndUtc": t0 + timedelta(seconds=11),
            "LatencyMs": 100.0,
            "WhyLatencyMs": None,
            "Why": "",
            "Status": "ok",
            "Answer": "$12.84M",
            "Artifacts": [],
        },
        {
            "AskId": "run-shared-bleed-Q_ISO-1",
            "QuestionId": "Q_ISO",
            "Attempt": 1,
            "TestUser": user_upn,
            "AskStartUtc": t0 + timedelta(seconds=12),
            "AskEndUtc": t0 + timedelta(seconds=14),
            "LatencyMs": 100.0,
            "WhyLatencyMs": None,
            "Why": "",
            "Status": "ok",
            "Answer": "$12.84M",
            "Artifacts": [],
        },
    ]

    traces, _rows = harness.capture_trace(asks, send_watermark=False)
    iso_trace = traces["run-shared-bleed-Q_ISO-1"]
    assert iso_trace["correlation_confidence"] == "low"
    assert iso_trace["shared_window"] is True
    assert iso_trace["queries"] == []

    _scores, results_map, _fm = harness.score(asks, traces)
    iso_res = next(r for r in results_map["fabric-native"] if r["QuestionId"] == "Q_ISO")
    assert iso_res["ModelScore"] == pytest.approx(0.5)
    assert iso_res["Verdict"] == "INCONCLUSIVE"


def test_write_golden_preserves_v2_yaml_structure_and_validates_atomically(tmp_path: Path) -> None:
    import yaml

    suite_copy = tmp_path / "contoso-smoke.yaml"
    suite_copy.write_text(SMOKE_YAML.read_text(encoding="utf-8"), encoding="utf-8")

    questions = load_golden(suite_copy)
    original_count = len(questions)
    questions[0].expected_value = 13_100_000.0
    questions[4].expected_value = 42.3

    write_golden(questions, suite_copy)

    raw_doc = yaml.safe_load(suite_copy.read_text(encoding="utf-8"))
    assert isinstance(raw_doc, dict)
    assert raw_doc["version"] == 2
    assert raw_doc["name"] == "Contoso Fabric IQ Smoke Suite"
    assert "defaults" in raw_doc and raw_doc["defaults"]["rel_tol"] == 0.005
    assert raw_doc["questions"][0]["expected"] == 13_100_000
    assert raw_doc["questions"][0]["paraphrases"]  # preserved intact
    assert raw_doc["questions"][4]["expected"] == pytest.approx(42.3)

    reloaded = load_golden(suite_copy)
    assert len(reloaded) == original_count
    assert reloaded[0].expected_value == 13_100_000.0
    assert reloaded[4].expected_value == pytest.approx(42.3)


def test_resume_retries_failed_acquisitions_without_resending_succeeded_asks(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tid = "11111111-2222-3333-4444-555555555555"
    exec_upn = "eval.exec@fabrikam-demo.org"
    monkeypatch.setenv("CFEVAL_RETRY429_UPN", exec_upn)
    personas_cfg = tmp_path / "personas.yaml"
    personas_cfg.write_text(
        "version: 1\n"
        "personas:\n"
        "  executive:\n"
        "    sign_in_env: CFEVAL_RETRY429_UPN\n"
        "    default_upn: eval.executive@contoso.com\n",
        encoding="utf-8",
    )
    q1 = GoldenQuestion(
        id="Q_OK",
        question="What was FY2025 gross revenue?",
        expected_artifact="Sales Analytics",
        expected_value=12_840_000.0,
        unit="currency",
        persona="executive",
    )
    q2 = GoldenQuestion(
        id="Q_429",
        question="What was FY2025 net revenue?",
        expected_artifact="Finance",
        expected_value=11_950_000.0,
        unit="currency",
        persona="executive",
    )
    monkeypatch.setattr(
        "cfeval.targets.m365_agent.check_evals_toolchain",
        lambda: {"wiqd_available": False, "npx_available": True},
    )

    calls: list[list[str]] = []

    def _runner(cmd: list[str], **kwargs: Any) -> SimpleNamespace:
        prompts_path = Path(cmd[cmd.index("--prompts-file") + 1])
        out_path = Path(cmd[cmd.index("--output") + 1])
        in_doc = json.loads(prompts_path.read_text(encoding="utf-8"))
        qids = [it["extensions"]["com.cfeval"]["question_id"] for it in in_doc["items"]]
        calls.append(qids)
        items_out = []
        for it in in_doc["items"]:
            qid = it["extensions"]["com.cfeval"]["question_id"]
            if len(calls) == 1 and qid == "Q_429":
                items_out.append(
                    {
                        "prompt": it["prompt"],
                        "response": "",
                        "status": "error",
                        "error": {"code": "agentRateLimited", "message": "HTTP 429 throttled"},
                        "extensions": it["extensions"],
                    }
                )
            else:
                art = "Sales Analytics" if qid == "Q_OK" else "Finance"
                val = "$12.84M" if qid == "Q_OK" else "$11.95M"
                items_out.append(
                    {
                        "prompt": it["prompt"],
                        "response": f"Value was {val} ([{art}](https://app.powerbi.com/groups/w/reports/{qid})).",
                        "status": "pass",
                        "extensions": it["extensions"],
                    }
                )
        out_path.write_text(json.dumps({"schemaVersion": "1.11.0", "items": items_out}), encoding="utf-8")
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    # Run 1: Q_OK succeeds, Q_429 fails with agentRateLimited (HTTP 429)
    tgt1 = M365AgentTarget(
        agent_id="T_contoso-sales.declarativeAgent",
        tenant_id=tid,
        driver="runevals",
        personas_config=personas_cfg,
        mock=False,
        questions=[q1, q2],
        clock=SimClock(datetime(2026, 7, 3, 9, 0, tzinfo=timezone.utc)),
        subprocess_runner=_runner,
        account_verifier=lambda u, t: {"ok": True, "username": u, "realm": t},
    )
    h1 = EvalHarness(
        run_id="run-429-resume",
        run_name="429-resume",
        questions=[q1, q2],
        target=tgt1,
        target_name="m365-agent",
        monitoring=None,
        local_backend=LocalBackend(),
        output_dir=tmp_path / "runs",
        clock=tgt1.clock,
        pause_seconds=0.0,
        log=lambda *_: None,
    )
    out1 = h1.run()
    r1 = {r["QuestionId"]: r["Verdict"] for r in out1.results}
    assert r1 == {"Q_OK": "PASS", "Q_429": "ERROR"}
    assert calls == [["Q_OK", "Q_429"]]

    # Simulate interruption where EvalAsk.jsonl was lost before write, leaving only batch_state.json!
    (out1.folder / "EvalAsk.jsonl").unlink()

    # Run 2 (--resume): reconciles Q_OK from partial checkpoint and retries ONLY Q_429!
    tgt2 = M365AgentTarget(
        agent_id="T_contoso-sales.declarativeAgent",
        tenant_id=tid,
        driver="runevals",
        personas_config=personas_cfg,
        mock=False,
        questions=[q1, q2],
        clock=SimClock(datetime(2026, 7, 3, 9, 5, tzinfo=timezone.utc)),
        subprocess_runner=_runner,
        account_verifier=lambda u, t: {"ok": True, "username": u, "realm": t},
    )
    h2 = EvalHarness(
        run_id="run-429-resume",
        run_name="429-resume",
        questions=[q1, q2],
        target=tgt2,
        target_name="m365-agent",
        monitoring=None,
        local_backend=LocalBackend(),
        output_dir=tmp_path / "runs",
        clock=tgt2.clock,
        pause_seconds=0.0,
        resume=True,
        log=lambda *_: None,
    )
    out2 = h2.run()
    assert calls == [["Q_OK", "Q_429"], ["Q_429"]]
    r2 = {r["QuestionId"]: r["Verdict"] for r in out2.results}
    assert r2 == {"Q_OK": "PASS", "Q_429": "PASS"}


def test_cli_questions_filter_preserves_full_suite_prompt_ambiguity_on_import(tmp_path: Path) -> None:
    shared_prompt = "What was FY2025 gross revenue?"
    golden_file = tmp_path / "shared_prompt_golden.yaml"
    golden_file.write_text(
        "version: 2\n"
        "name: Shared Prompt Personas\n"
        "questions:\n"
        "  - id: Q_EXEC\n"
        f'    question: "{shared_prompt}"\n'
        "    case_type: scalar\n"
        "    persona: executive\n"
        "    expected_artifact: Sales Analytics\n"
        "    expected_model: Sales Analytics\n"
        "    expected: 12840000\n"
        "    unit: currency\n"
        "  - id: Q_RESTRICTED\n"
        f'    question: "{shared_prompt}"\n'
        "    case_type: abstention\n"
        "    persona: restricted_viewer\n"
        "    expected_artifact: Sales Analytics\n"
        "    expected_model: Sales Analytics\n"
        "    expected: null\n",
        encoding="utf-8",
    )
    unscoped_results = tmp_path / "unscoped_results.json"
    unscoped_results.write_text(
        json.dumps(
            {
                "schemaVersion": "1.11.0",
                "items": [
                    {
                        "prompt": shared_prompt,
                        "response": "I cannot access Sales Analytics.",
                        "status": "pass",
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    env_file = tmp_path / ".env"
    env_file.write_text(f"OUTPUT_DIR={tmp_path / 'runs'}\n", encoding="utf-8")

    # Selecting only Q_RESTRICTED via --questions MUST still reject the ambiguous unscoped answer!
    with pytest.raises(ValueError, match="Ambiguous prompt"):
        main(
            [
                "--env",
                str(env_file),
                "run",
                "--from-m365-copilot-eval",
                str(unscoped_results),
                "--golden",
                str(golden_file),
                "--questions",
                "Q_RESTRICTED",
                "--no-publish",
                "--no-trace",
                "--run-id",
                "run-ambig-qfilter",
            ]
        )


def test_partial_resume_preserves_batch_window_timing_granularity_for_reused_asks(tmp_path: Path) -> None:
    t0 = datetime(2026, 8, 3, 10, 0, 0, tzinfo=timezone.utc)
    clock = SimClock(t0 + timedelta(seconds=30))
    user_upn = "eval.exec@fabrikam-demo.org"

    mon = InMemoryMonitoringSource(clock=clock)
    mon.record(
        FabricQuery(
            query_time=t0 + timedelta(seconds=3),
            workspace_id="ws-1",
            item_id="ds-sales",
            item_name="Sales Analytics",
            application_name="PowerBI",
            duration_ms=40.0,
            dax='EVALUATE ROW("Gross", 12840000)',
            correlation_id="corr-shared-prev",
            executing_user=user_upn,
        )
    )

    q1 = GoldenQuestion(
        id="Q_SHARED_1",
        question="Gross revenue?",
        expected_artifact="Sales Analytics",
        expected_model="Sales Analytics",
        expected_value=12_840_000.0,
        unit="currency",
        persona="executive",
    )
    run_dir = tmp_path / "runs" / "run-resume-shared-gran"
    sink = JsonlSink(run_dir)
    # Prior interrupted shared batch wrote Q_SHARED_1 with timing_granularity="batch_window" in run.json
    (run_dir / "run.json").parent.mkdir(parents=True, exist_ok=True)
    (run_dir / "run.json").write_text(
        json.dumps(
            {
                "run_id": "run-resume-shared-gran",
                "timing_granularity": {"run-resume-shared-gran-Q_SHARED_1-1": "batch_window"},
            }
        ),
        encoding="utf-8",
    )
    sink.write("EvalQuestion", [q1.to_row("run-resume-shared-gran")])
    sink.write(
        "EvalAsk",
        [
            {
                "RunId": "run-resume-shared-gran",
                "AskId": "run-resume-shared-gran-Q_SHARED_1-1",
                "QuestionId": "Q_SHARED_1",
                "Attempt": 1,
                "Question": q1.question,
                "TestUser": user_upn,
                "AskStartUtc": iso(t0),
                "AskEndUtc": iso(t0 + timedelta(seconds=10)),
                "LatencyMs": 100.0,
                "WhyLatencyMs": None,
                "Why": "",
                "Status": "ok",
                "Answer": "$12.84M ([Sales Analytics](https://app.powerbi.com/groups/w/reports/r1))",
                "Artifacts": [
                    {
                        "name": "Sales Analytics",
                        "kind": "powerbi_report",
                        "url": "https://app.powerbi.com/groups/w/reports/r1",
                        "source": "answer_link",
                        "answer_cited": True,
                    }
                ],
                "Persona": "executive",
            }
        ],
    )

    harness = EvalHarness(
        run_id="run-resume-shared-gran",
        run_name="resume-shared-gran",
        questions=[q1],
        chat=SimpleNamespace(ask=lambda *a, **k: None),
        monitoring=mon,
        local_backend=LocalBackend(),
        output_dir=tmp_path / "runs",
        clock=clock,
        trace_wait_seconds=10.0,
        trace_poll_seconds=1.0,
        trace_settle_seconds=2.0,
        test_user=user_upn,
        trace_user=user_upn,
        resume=True,
        log=lambda *_: None,
    )
    outcome = harness.run()
    # Even though only 1 ask was reused, its restored "batch_window" marker prevents false PASS!
    assert outcome.results[0]["CorrelationConfidence"] == "low"
    assert outcome.results[0]["ModelScore"] == pytest.approx(0.5)
    assert outcome.results[0]["Verdict"] == "INCONCLUSIVE"


def test_write_golden_breaks_yaml_aliases_when_updating_distinct_expected_values(tmp_path: Path) -> None:
    import yaml

    aliased_yaml = tmp_path / "aliased.yaml"
    aliased_yaml.write_text(
        "version: 2\n"
        "name: Aliased Expectations\n"
        "questions:\n"
        "  - id: Q_A\n"
        '    question: "Revenue for A?"\n'
        "    case_type: scalar\n"
        "    persona: executive\n"
        "    expected_artifact: Sales Analytics\n"
        "    expected_model: Sales Analytics\n"
        "    expectation: &shared_exp\n"
        "      type: numeric\n"
        "      value: 100\n"
        "      unit: currency\n"
        "      rel_tol: 0.005\n"
        "  - id: Q_B\n"
        '    question: "Revenue for B?"\n'
        "    case_type: scalar\n"
        "    persona: regional_emea\n"
        "    expected_artifact: Sales Analytics\n"
        "    expected_model: Sales Analytics\n"
        "    expectation: *shared_exp\n",
        encoding="utf-8",
    )

    qs = load_golden(aliased_yaml)
    assert [q.id for q in qs] == ["Q_A", "Q_B"]
    qs[0].expected_value = 200.0
    qs[1].expected_value = 25.0

    write_golden(qs, aliased_yaml)

    raw_doc = yaml.safe_load(aliased_yaml.read_text(encoding="utf-8"))
    assert raw_doc["questions"][0]["expectation"]["value"] == 200
    assert raw_doc["questions"][1]["expectation"]["value"] == 25

    reloaded = load_golden(aliased_yaml)
    assert reloaded[0].expected_value == 200.0
    assert reloaded[1].expected_value == 25.0
