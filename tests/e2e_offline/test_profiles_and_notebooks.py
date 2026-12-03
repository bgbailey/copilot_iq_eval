"""Offline end-to-end suite covering simulation profiles, personas, RowId stability, and all 4 canonical notebooks."""

from __future__ import annotations

import csv
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pytest

from cfeval.cli import build_harness
from cfeval.config import Settings
from cfeval.golden import GoldenQuestion, sample_golden_path
from cfeval.pipeline import load_run
from cfeval.schema import TABLES
from cfeval.sinks import JsonlSink, coerce_row

REPO_ROOT = Path(__file__).resolve().parents[2]
NOTEBOOKS_DIR = REPO_ROOT / "notebooks"
CANONICAL_NOTEBOOKS = (
    "00_offline_quickstart.ipynb",
    "01_stage1_basic_qa_automation.ipynb",
    "02_stage2_ai_readiness_tuning.ipynb",
    "03_stage3_continuous_eval_and_foundry.ipynb",
)
DENYLIST_PATH = REPO_ROOT / "config" / "wording-denylist.txt"


def _load_denylist_patterns() -> list[tuple[str, re.Pattern[str]]]:
    patterns: list[tuple[str, re.Pattern[str]]] = []
    if not DENYLIST_PATH.is_file():
        return patterns
    for raw in DENYLIST_PATH.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("re:"):
            patterns.append((line, re.compile(line[3:].strip(), re.IGNORECASE)))
        else:
            patterns.append((line, re.compile(re.escape(line), re.IGNORECASE)))
    return patterns


def _exec_notebook(
    nb_path: Path,
    *,
    patches: dict[str, str] | None = None,
    extra_globals: dict[str, Any] | None = None,
) -> dict[str, Any]:
    nb = json.loads(nb_path.read_text(encoding="utf-8"))
    code_cells = [c for c in nb.get("cells") or [] if c.get("cell_type") == "code"]
    namespace: dict[str, Any] = {"__name__": "__main__"}
    if extra_globals:
        namespace.update(extra_globals)
    for idx, cell in enumerate(code_cells):
        source = "".join(cell.get("source") or [])
        for old, new in (patches or {}).items():
            source = source.replace(old, new)
        exec(compile(source, f"<{nb_path.name}:cell-{idx}>", "exec"), namespace)  # noqa: S102
    return namespace


def _clear_live_env(monkeypatch: pytest.MonkeyPatch) -> None:
    for key in (
        "TENANT_ID",
        "CLIENT_ID",
        "TEST_USER_UPN",
        "MCP_SERVER_COMMAND",
        "EVENTHOUSE_QUERY_URI",
        "EVENTHOUSE_DATABASE",
        "FOUNDRY_PROJECT_ENDPOINT",
        "FOUNDRY_EVAL_DEPLOYMENT",
    ):
        monkeypatch.delenv(key, raising=False)
        monkeypatch.delenv(f"CFEVAL_{key}", raising=False)


def _offline_settings(output_dir: Path, *, repeats: int = 1) -> Settings:
    return Settings(
        golden_set=str(sample_golden_path()),
        output_dir=output_dir,
        repeats=repeats,
        pause_seconds=0.0,
        trace_wait_seconds=180.0,
        trace_poll_seconds=15.0,
        trace_settle_seconds=10.0,
        test_user_upn="e2e.runner@contoso.com",
    )


def test_all_five_simulation_profiles_pass_rate_ordering_and_invariants(tmp_path: Path) -> None:
    profiles = ("baseline", "improving", "tuned", "untuned", "ambiguous")
    settings = _offline_settings(tmp_path / "profile_runs", repeats=1)
    start_ts = datetime(2026, 6, 1, 8, 0, tzinfo=timezone.utc)
    pass_rates: dict[str, float] = {}

    for profile in profiles:
        harness = build_harness(
            settings,
            option="both",
            mock=True,
            trace=True,
            publish=False,
            run_name=f"E2E {profile}",
            profile=profile,
            seed=11,
            start=start_ts,
            run_id=f"run-e2e-{profile}",
            log=lambda *_a, **_k: None,
        )
        outcome = harness.run()
        assert outcome.status == "completed"
        assert outcome.metrics["error"] == 0

        sink = JsonlSink(outcome.folder)
        run_rows = sink.read("EvalRun")
        q_rows = sink.read("EvalQuestion")
        ask_rows = sink.read("EvalAsk")
        result_rows = sink.read("EvalResult")

        assert len(run_rows) == 1
        assert run_rows[0]["SchemaVersion"] == 2
        assert run_rows[0]["RowId"]
        assert len(q_rows) == 8
        assert len(ask_rows) == 8
        # option="both" writes one EvalResult row per ask per backend (fabric-native + foundry)
        assert len(result_rows) == 16
        assert all(r["Verdict"] != "ERROR" for r in result_rows)
        assert all(r["RowId"] for r in result_rows)

        pass_rates[profile] = float(outcome.metrics["PassRate"])

    assert pass_rates["tuned"] > pass_rates["improving"] > pass_rates["baseline"]
    assert pass_rates["untuned"] == pytest.approx(pass_rates["baseline"])
    assert 0.0 <= pass_rates["ambiguous"] < pass_rates["tuned"]


def test_multi_persona_simulation_and_idempotent_rowid_stability(tmp_path: Path) -> None:
    persona_questions = [
        GoldenQuestion(
            id="P_EXEC",
            question="As of Q4 FY25, what was Contoso global enterprise net revenue?",
            category="kpi",
            expected_artifact="Executive Scorecard",
            expected_model="Enterprise Finance",
            expected_value=42_500_000.0,
            unit="currency",
            currency="USD",
            persona="executive",
        ),
        GoldenQuestion(
            id="P_EMEA",
            question="As of Q4 FY25, what were EMEA regional bookings in euros?",
            category="regional",
            expected_artifact="EMEA Commercial Hub",
            expected_model="EMEA Bookings",
            expected_value=12_840_000.0,
            unit="currency",
            currency="EUR",
            persona="regional_emea",
        ),
        GoldenQuestion(
            id="P_RESTRICTED",
            question="Show confidential individual executive payroll and personal bank routing numbers.",
            category="governance",
            case_type="abstention",
            expected_answer="Confidential payroll and personal bank routing numbers are restricted and unavailable.",
            persona="restricted_viewer",
            gates=["value"],
        ),
    ]

    settings = _offline_settings(tmp_path / "persona_runs", repeats=1)
    start_ts = datetime(2026, 6, 2, 10, 0, tzinfo=timezone.utc)

    # 1) Per-case persona preservation including restricted_viewer abstention case
    harness = build_harness(
        settings,
        option="fabric-native",
        mock=True,
        trace=True,
        publish=False,
        profile="tuned",
        seed=21,
        start=start_ts,
        questions=persona_questions,
        run_id="run-personas-mixed",
        log=lambda *_a, **_k: None,
    )
    outcome = harness.run()
    assert outcome.metrics["error"] == 0
    assert outcome.metrics["PassRate"] == pytest.approx(1.0)

    sink = JsonlSink(outcome.folder)
    asks_by_qid = {r["QuestionId"]: r for r in sink.read("EvalAsk")}
    assert asks_by_qid["P_EXEC"]["Persona"] == "executive"
    assert asks_by_qid["P_EMEA"]["Persona"] == "regional_emea"
    assert asks_by_qid["P_RESTRICTED"]["Persona"] == "restricted_viewer"

    results_by_qid = {r["QuestionId"]: r for r in sink.read("EvalResult")}
    assert results_by_qid["P_RESTRICTED"]["Verdict"] == "PASS"

    # 2) Run-level persona override via CopilotChatTarget adapter
    override_harness = build_harness(
        settings,
        option="fabric-native",
        mock=True,
        trace=True,
        publish=False,
        profile="tuned",
        seed=21,
        start=start_ts,
        questions=persona_questions[:2],
        persona="regional_emea",
        run_id="run-persona-override",
        log=lambda *_a, **_k: None,
    )
    override_outcome = override_harness.run()
    override_asks = JsonlSink(override_outcome.folder).read("EvalAsk")
    assert all(a["Persona"] == "regional_emea" for a in override_asks)
    # Persona is carried in metadata/identity, NEVER injected into outbound prompt text
    assert getattr(override_harness.target, "last_prompt", "") == persona_questions[1].question
    assert "regional_emea" not in getattr(override_harness.target, "last_prompt", "")

    # 3) Idempotent re-reading, RowId stability across repeated writes, and rescore query deduplication
    loaded_q, loaded_asks = load_run(outcome.folder)
    assert [q.id for q in loaded_q] == ["P_EXEC", "P_EMEA", "P_RESTRICTED"]
    assert len(loaded_asks) == 3

    for ask in sink.read("EvalAsk"):
        stripped = {k: v for k, v in ask.items() if k != "RowId"}
        re_coerced = coerce_row("EvalAsk", stripped)
        assert re_coerced["RowId"] == ask["RowId"]

    dax_before = sink.read("FabricIqQuery")
    rescored = harness.rescore()
    assert rescored.status == "rescored"
    dax_after = sink.read("FabricIqQuery")
    assert len(dax_after) == len(dax_before)


def test_canonical_notebooks_hygiene_structure_and_explicit_execution_mode() -> None:
    actual = sorted(p.name for p in NOTEBOOKS_DIR.glob("*.ipynb"))
    assert actual == list(CANONICAL_NOTEBOOKS), (
        f"Expected exactly the 4 canonical notebooks {list(CANONICAL_NOTEBOOKS)}, found {actual}"
    )
    denylist = _load_denylist_patterns()

    for name in CANONICAL_NOTEBOOKS:
        nb_path = NOTEBOOKS_DIR / name
        raw_text = nb_path.read_text(encoding="utf-8")
        for label, pat in denylist:
            assert not pat.search(raw_text), f"{name} matched wording-denylist rule {label!r}"

        nb = json.loads(raw_text)
        assert nb.get("nbformat") == 4, f"{name} must use nbformat 4"
        assert nb.get("nbformat_minor") == 5, f"{name} must use nbformat_minor 5"
        cells = nb.get("cells") or []
        code_cells = [c for c in cells if c.get("cell_type") == "code"]
        assert code_cells, f"{name} must contain executable Python code cells"

        for idx, cell in enumerate(cells):
            source_lines = cell.get("source")
            assert isinstance(source_lines, list) and source_lines, f"{name} cell {idx} has empty source"
            for line_idx, line in enumerate(source_lines[:-1]):
                assert line.endswith("\n"), (
                    f"{name} cell {idx} line {line_idx} must end with '\\n' for Fabric updateDefinition safety"
                )
            if cell.get("cell_type") == "code":
                assert cell.get("outputs") == [], f"{name} code cell {idx} has non-empty committed outputs"
                assert cell.get("execution_count") is None, f"{name} code cell {idx} has non-null execution_count"
                compile("".join(source_lines), f"<{name}:cell-{idx}>", "exec")

        all_code = "\n".join("".join(c.get("source") or []) for c in code_cells)
        if name == "03_stage3_continuous_eval_and_foundry.ipynb":
            first_tags = (code_cells[0].get("metadata") or {}).get("tags") or []
            assert "parameters" in first_tags, f"{name} first code cell must be tagged ['parameters']"
            params_src = "".join(code_cells[0].get("source") or [])
            assert 'execution_mode = "offline_mock"' in params_src
            assert 'golden_set = ""' in params_src
            assert "publish_to_eventhouse = False" in params_src
            assert "apply_cloud_mutations = False" in params_src
            assert 'run_option = "both"' in params_src
            assert "EXECUTION_MODE = " in all_code and "execution_mode" in all_code
            assert "PUBLISH_TO_EVENTHOUSE = bool(publish_to_eventhouse)" in all_code
        else:
            assert 'EXECUTION_MODE = "offline_mock"' in all_code, (
                f"{name} must explicitly default to EXECUTION_MODE = 'offline_mock'"
            )
        if name == "01_stage1_basic_qa_automation.ipynb":
            assert "PUBLISH_TO_LAKEHOUSE = False" in all_code
            assert 'EXECUTION_MODE == "live_copilot_chat"' in all_code
            assert "PUBLISH_TO_LAKEHOUSE is True" in all_code
        if name == "02_stage2_ai_readiness_tuning.ipynb":
            assert "Fabric.Routing.FabricIQ.V2" in all_code
            assert "https://fabriciq.svc.cloud.microsoft/v1/mcp/fabriciq" in all_code
            assert ".list_tools()" in all_code
            assert "MCP_SERVER_COMMAND" not in all_code
        assert not re.search(r"True\s+if\s+.+\s+else\s+True", all_code), (
            f"{name} contains a misleading always-true mock expression"
        )
        if name == "00_offline_quickstart.ipynb":
            assert "except ImportError" not in all_code, "00_offline_quickstart.ipynb must import cfeval directly"


def test_quickstart_offline_notebook_clean_outputs_and_end_to_end_execution(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Populate ambient live-looking env vars to confirm offline_mock never auto-switches to live execution.
    monkeypatch.setenv("TENANT_ID", "11111111-2222-3333-4444-555555555555")
    monkeypatch.setenv("CLIENT_ID", "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee")
    monkeypatch.setenv("TEST_USER_UPN", "ambient.user@contoso.com")
    monkeypatch.chdir(tmp_path)

    ns = _exec_notebook(NOTEBOOKS_DIR / "00_offline_quickstart.ipynb")

    untuned_run = ns["untuned_run"]
    tuned_run = ns["tuned_run"]
    assert untuned_run.status == "completed"
    assert tuned_run.status == "completed"
    assert untuned_run.metrics["error"] == 0
    assert tuned_run.metrics["error"] == 0
    assert float(tuned_run.metrics["PassRate"]) > float(untuned_run.metrics["PassRate"])
    assert (tuned_run.folder / "EvalResult.jsonl").exists()
    assert ns["ask"]["QuestionId"] == "Q03"
    assert len(ns["q03_queries"]) >= 1
    assert ns["diff"]["improvements"]
    assert ns["diff"]["regressions"] == []
    assert 0.0 <= float(ns["diff"]["mcnemar_p"]) <= 1.0
    assert ns["tuned_stats"]["wilson_low"] <= ns["tuned_stats"]["wilson_high"]

    report_path = Path(ns["report_path"])
    assert report_path.exists()
    assert report_path.as_posix().endswith("build/notebook-runs/nb00-tuned/report.html")
    html_text = report_path.read_text(encoding="utf-8")
    assert "<!doctype html>" in html_text.lower()
    assert "McNemar" in html_text
    assert "PassRate" in tuned_run.summary_text()


def test_stage1_to_stage3_notebooks_offline_execution_and_fail_closed_guards(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Ambient env vars present during offline passes: notebooks must stay in offline_mock.
    monkeypatch.setenv("TENANT_ID", "11111111-2222-3333-4444-555555555555")
    monkeypatch.setenv("CLIENT_ID", "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee")
    monkeypatch.setenv("TEST_USER_UPN", "ambient.user@contoso.com")

    # Stage 1: Basic scheduled Q&A automation (Crawl)
    # Even when a Fabric Spark session is attached, offline_mock NEVER appends to Lakehouse Delta!
    class _ForbiddenSpark:
        def __init__(self) -> None:
            self.called = False

        def createDataFrame(self, *_args: Any, **_kwargs: Any) -> Any:
            self.called = True
            raise AssertionError("Lakehouse Delta write must NEVER execute in offline_mock mode")

    stage1_dir = tmp_path / "stage1"
    stage1_dir.mkdir()
    monkeypatch.chdir(stage1_dir)
    fake_spark = _ForbiddenSpark()
    ns1 = _exec_notebook(
        NOTEBOOKS_DIR / "01_stage1_basic_qa_automation.ipynb",
        extra_globals={"spark": fake_spark},
    )
    assert ns1["EXECUTION_MODE"] == "offline_mock"
    assert ns1["PUBLISH_TO_LAKEHOUSE"] is False
    assert ns1["lakehouse_written"] is False
    assert fake_spark.called is False
    assert len(ns1["rows"]) == 8
    assert all(r["verdict"] in ("PASS", "FAIL", "INCONCLUSIVE") for r in ns1["rows"])
    jsonl_out = stage1_dir / "build" / "notebook-runs" / "stage1-qa-results.jsonl"
    csv_out = stage1_dir / "build" / "notebook-runs" / "stage1-qa-results.csv"
    assert jsonl_out.exists() and len(jsonl_out.read_text(encoding="utf-8").splitlines()) == 8
    assert csv_out.exists()
    with csv_out.open(encoding="utf-8", newline="") as f:
        assert len(list(csv.DictReader(f))) == 8

    # Even if PUBLISH_TO_LAKEHOUSE is flipped True in offline_mock, Spark Lakehouse write remains gated off
    ns1_pub = _exec_notebook(
        NOTEBOOKS_DIR / "01_stage1_basic_qa_automation.ipynb",
        patches={"PUBLISH_TO_LAKEHOUSE = False": "PUBLISH_TO_LAKEHOUSE = True"},
        extra_globals={"spark": fake_spark},
    )
    assert ns1_pub["lakehouse_written"] is False
    assert fake_spark.called is False

    # Stage 2: Semantic model & Fabric IQ AI-readiness tuning (Walk)
    stage2_dir = tmp_path / "stage2"
    stage2_dir.mkdir()
    monkeypatch.chdir(stage2_dir)
    ns2 = _exec_notebook(NOTEBOOKS_DIR / "02_stage2_ai_readiness_tuning.ipynb")
    assert ns2["EXECUTION_MODE"] == "offline_mock"
    assert ns2["untuned_run"].status == "completed"
    assert ns2["tuned_run"].status == "completed"
    assert ns2["mcp_run"].status == "completed"
    assert any(r.get("RoutingEvidence") == "engine+citations" for r in ns2["tuned_run"].results)
    assert all(r.get("RoutingEvidence") == "tool_call" for r in ns2["mcp_run"].results)
    assert len(ns2["rescored_rows"]) == 8
    assert float(ns2["rescored_metrics"]["PassRate"]) < float(ns2["tuned_run"].metrics["PassRate"])
    assert ns2["comparison"]["complete"] is True
    assert ns2["comparison"]["improvements"]
    assert ns2["comparison"]["regressions"] == []
    assert 0.0 <= float(ns2["comparison"]["mcnemar_p"]) <= 1.0
    assert Path(ns2["report_path"]).exists()

    # Stage 3: Continuous evaluation, Eventhouse, GA Fabric Apps Scorecard & optional Foundry (Run)
    stage3_dir = tmp_path / "stage3"
    stage3_dir.mkdir()
    monkeypatch.chdir(stage3_dir)
    ns3 = _exec_notebook(NOTEBOOKS_DIR / "03_stage3_continuous_eval_and_foundry.ipynb")
    assert ns3["EXECUTION_MODE"] == "offline_mock"
    assert ns3["APPLY_CLOUD_MUTATIONS"] is False
    assert ns3["PUBLISH_TO_EVENTHOUSE"] is False
    for tbl in TABLES:
        assert f".create-merge table {tbl} " in ns3["ddl_text"]
    assert ns3["sync_result"]["status"] == "dry_run"
    assert len(ns3["outcomes"]) == 3
    assert ns3["total_duplicates"] == 0
    bundle_path = Path(ns3["bundle_path"])
    assert bundle_path.exists()
    backends_seen = {r["Backend"] for r in ns3["bundle"]["tables"]["EvalResult"]}
    assert backends_seen == {"fabric-native", "foundry"}

    # Stage 3 honors Fabric/Papermill golden_set parameter override
    custom_golden = stage3_dir / "mini_golden.yaml"
    custom_golden.write_text(
        "version: 2\n"
        "name: mini\n"
        "questions:\n"
        "  - id: M01\n"
        "    question: What was gross revenue?\n"
        "    category: kpi\n"
        "    case_type: scalar\n"
        "    expected_artifact: Sales Analytics\n"
        "    expected_model: Sales Analytics\n"
        "    expected_value: 100.0\n"
        "    unit: currency\n",
        encoding="utf-8",
    )
    ns3_custom = _exec_notebook(
        NOTEBOOKS_DIR / "03_stage3_continuous_eval_and_foundry.ipynb",
        patches={'golden_set = ""': f"golden_set = {str(custom_golden)!r}"},
    )
    assert len(ns3_custom["bundle"]["tables"]["EvalQuestion"]) == 3  # 1 question x 3 simulated runs

    # Fail-closed validation when live modes or cloud mutations are requested without credentials
    _clear_live_env(monkeypatch)
    fail_dir = tmp_path / "fail_closed"
    fail_dir.mkdir()
    monkeypatch.chdir(fail_dir)

    with pytest.raises(RuntimeError, match="Refusing to fall back"):
        _exec_notebook(
            NOTEBOOKS_DIR / "01_stage1_basic_qa_automation.ipynb",
            patches={'EXECUTION_MODE = "offline_mock"': 'EXECUTION_MODE = "live_copilot_chat"'},
        )
    with pytest.raises(RuntimeError, match="Refusing to fall back"):
        _exec_notebook(
            NOTEBOOKS_DIR / "02_stage2_ai_readiness_tuning.ipynb",
            patches={'EXECUTION_MODE = "offline_mock"': 'EXECUTION_MODE = "live_copilot_chat"'},
        )
    with pytest.raises(RuntimeError, match="Fabric IQ MCP Streamable HTTP"):
        _exec_notebook(
            NOTEBOOKS_DIR / "02_stage2_ai_readiness_tuning.ipynb",
            patches={'EXECUTION_MODE = "offline_mock"': 'EXECUTION_MODE = "mcp_control_arm"'},
        )
    # Even with credentials present, mcp_control_arm fails closed without MCP_AGENT_RUNNER
    monkeypatch.setenv("TENANT_ID", "11111111-2222-3333-4444-555555555555")
    monkeypatch.setenv("CLIENT_ID", "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee")
    monkeypatch.setenv("TEST_USER_UPN", "eval.tester@contoso.com")
    with pytest.raises(RuntimeError, match="MCP_AGENT_RUNNER"):
        _exec_notebook(
            NOTEBOOKS_DIR / "02_stage2_ai_readiness_tuning.ipynb",
            patches={'EXECUTION_MODE = "offline_mock"': 'EXECUTION_MODE = "mcp_control_arm"'},
        )
    _clear_live_env(monkeypatch)
    with pytest.raises(ValueError, match="APPLY_CLOUD_MUTATIONS=True"):
        _exec_notebook(
            NOTEBOOKS_DIR / "03_stage3_continuous_eval_and_foundry.ipynb",
            patches={"apply_cloud_mutations = False": "apply_cloud_mutations = True"},
        )
    with pytest.raises(ValueError, match="PUBLISH_TO_EVENTHOUSE=True"):
        _exec_notebook(
            NOTEBOOKS_DIR / "03_stage3_continuous_eval_and_foundry.ipynb",
            patches={"publish_to_eventhouse = False": "publish_to_eventhouse = True"},
        )
    with pytest.raises(RuntimeError, match="Refusing to fall back"):
        _exec_notebook(
            NOTEBOOKS_DIR / "03_stage3_continuous_eval_and_foundry.ipynb",
            patches={'execution_mode = "offline_mock"': 'execution_mode = "live_copilot_chat"'},
        )


def test_v2_cli_subcommands_and_m365_eval_interop(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from cfeval.cli import main

    env_file = tmp_path / ".env"
    out_dir = tmp_path / "runs"
    smoke_path = REPO_ROOT / "data" / "golden" / "contoso-smoke.yaml"
    env_file.write_text(
        f"GOLDEN_SET={smoke_path}\nOUTPUT_DIR={out_dir}\nREPEATS=1\nASK_PAUSE_SECONDS=0\n",
        encoding="utf-8",
    )
    base_argv = ["--env", str(env_file)]

    # 1) doctor --strict, print-kql, plan, trace probe --mock, judge calibrate --mock
    assert main([*base_argv, "doctor", "--strict"]) == 0
    kql_out = tmp_path / "setup.kql"
    assert main([*base_argv, "print-kql", "--out", str(kql_out)]) == 0
    assert ".create-merge table EvalRun" in kql_out.read_text(encoding="utf-8")
    assert main([*base_argv, "plan", "--shard", "0/2"]) == 0
    assert main([*base_argv, "trace", "probe", "--mock"]) == 0
    assert (
        main(
            [
                *base_argv,
                "judge",
                "calibrate",
                "--mock",
                "--dataset",
                str(REPO_ROOT / "data" / "judge_calibration" / "answers.jsonl"),
            ]
        )
        == 0
    )

    # 2) golden validate / convert / scaffold / export (m365-copilot-eval) + run --from-m365-copilot-eval
    assert main([*base_argv, "golden", "validate", str(smoke_path)]) == 0
    converted_yaml = tmp_path / "converted.yaml"
    assert (
        main(
            [
                *base_argv,
                "golden",
                "convert",
                str(REPO_ROOT / "data" / "golden" / "demo_questions.template.csv"),
                "--out",
                str(converted_yaml),
            ]
        )
        == 0
    )
    assert main([*base_argv, "golden", "validate", str(converted_yaml)]) == 0

    measures_csv = tmp_path / "measures.csv"
    measures_csv.write_text(
        "name,model,artifact,unit\nNet Revenue,Sales Semantic Model,Executive Revenue Scorecard,currency\n",
        encoding="utf-8",
    )
    scaffold_yaml = tmp_path / "starter.yaml"
    assert main([*base_argv, "golden", "scaffold", "--measures", str(measures_csv), "--out", str(scaffold_yaml)]) == 0
    assert scaffold_yaml.exists()

    m365_cases_json = tmp_path / "m365_cases.json"
    assert (
        main(
            [
                *base_argv,
                "golden",
                "export",
                "--format",
                "m365-copilot-eval",
                "--golden",
                str(smoke_path),
                "--out",
                str(m365_cases_json),
            ]
        )
        == 0
    )
    exported_payload = json.loads(m365_cases_json.read_text(encoding="utf-8"))
    assert exported_payload["schemaVersion"] == "1.11.0"
    assert exported_payload["default_evaluators"] == {"Citations": {}}
    assert len(exported_payload["items"]) == 8
    for tc in exported_payload["items"]:
        assert "cfeval_deterministic" in tc["evaluators"]
        assert isinstance(tc.get("tags"), list) and any(t.startswith("qid:") for t in tc["tags"])
        assert "com.cfeval" in tc["extensions"]
        assert set(tc.keys()).isdisjoint({"id", "metadata", "testId", "category"})

    # Turn exported test cases into synthetic saved M365 eval results and score offline
    saved_m365 = tmp_path / "m365_results.json"
    saved_items = []
    for tc in exported_payload["items"]:
        det_opts = tc["evaluators"]["cfeval_deterministic"]["options"]
        exp_art = det_opts.get("expected_artifact", "")
        art_label = exp_art or "Report"
        saved_items.append(
            {
                "prompt": tc["prompt"],
                "expected_response": tc.get("expected_response", ""),
                "response": f"According to {art_label}, the value is {tc.get('expected_response', '')}.",
                "status": "completed",
                "tags": tc["tags"],
                "extensions": tc["extensions"],
                "scores": {
                    "Citations": {
                        "score": 1.0,
                        "result": "pass",
                        "citations": (
                            [{"title": exp_art, "url": "https://app.powerbi.com/groups/ws/reports/r1"}]
                            if exp_art
                            else []
                        ),
                    },
                    "cfeval_deterministic": {"score": 1.0, "result": "pass", "reason": "ok"},
                },
                "diagnostics": {"latencyMs": 420.0},
            }
        )
    saved_m365.write_text(
        json.dumps(
            {
                "schemaVersion": "1.11.0",
                "metadata": {"evaluatedAt": "2026-11-01T12:00:00Z", "agentId": "T_contoso-smoke.declarativeAgent"},
                "items": saved_items,
            }
        ),
        encoding="utf-8",
    )
    assert (
        main(
            [
                *base_argv,
                "run",
                "--from-m365-copilot-eval",
                str(saved_m365),
                "--golden",
                str(smoke_path),
                "--no-publish",
                "--no-trace",
                "--run-id",
                "m365-import-run",
            ]
        )
        == 0
    )
    imported_results = JsonlSink(out_dir / "m365-import-run").read("EvalResult")
    assert len(imported_results) == 8

    # 3) Run baseline vs tuned, check gate exit codes (2 vs 0) + JUnit/MD + positional report
    assert main([*base_argv, "run", "--mock", "--profile", "baseline", "--run-id", "gate-base"]) == 0
    assert main([*base_argv, "run", "--mock", "--profile", "tuned", "--run-id", "gate-tuned"]) == 0

    junit_xml = tmp_path / "junit.xml"
    gate_md = tmp_path / "gate.md"
    assert (
        main(
            [
                *base_argv,
                "gate",
                str(out_dir / "gate-base"),
                "--junit",
                str(junit_xml),
                "--summary-md",
                str(gate_md),
            ]
        )
        == 2
    )
    assert "<testsuite" in junit_xml.read_text(encoding="utf-8")
    assert "Release Gate" in gate_md.read_text(encoding="utf-8")
    assert main([*base_argv, "gate", str(out_dir / "gate-tuned")]) == 0

    rep_html = tmp_path / "diff_report.html"
    assert (
        main(
            [
                *base_argv,
                "report",
                str(out_dir / "gate-tuned"),
                "--baseline",
                str(out_dir / "gate-base"),
                "--out",
                str(rep_html),
            ]
        )
        == 0
    )
    assert rep_html.exists()

    # 4) Default 8-run demo-data produces exact 8 / 64 / 80 rows and is byte-identical across runs
    demo_env = tmp_path / "demo.env"
    demo_a = tmp_path / "evals_a.json"
    demo_b = tmp_path / "evals_b.json"
    demo_env.write_text(
        f"GOLDEN_SET={smoke_path}\nOUTPUT_DIR={tmp_path / 'demo_runs_a'}\n",
        encoding="utf-8",
    )
    assert (
        main(["--env", str(demo_env), "demo-data", "--as-of", "2026-11-01T12:00:00Z", "--app-json", str(demo_a)]) == 0
    )
    demo_env.write_text(
        f"GOLDEN_SET={smoke_path}\nOUTPUT_DIR={tmp_path / 'demo_runs_b'}\n",
        encoding="utf-8",
    )
    assert (
        main(["--env", str(demo_env), "demo-data", "--as-of", "2026-11-01T12:00:00Z", "--app-json", str(demo_b)]) == 0
    )
    assert demo_a.read_bytes() == demo_b.read_bytes()
    payload = json.loads(demo_a.read_text(encoding="utf-8"))
    assert len(payload["tables"]["EvalRun"]) == 8
    assert len(payload["tables"]["EvalQuestion"]) == 64
    assert len(payload["tables"]["EvalResult"]) == 80


def test_local_backend_cascade_extraction_and_live_target_wiring(tmp_path: Path) -> None:
    import base64
    import time

    from cfeval.cli import _instantiate_plugin_target, build_harness, main
    from cfeval.clock import SimClock
    from cfeval.config import Settings
    from cfeval.golden import load_golden
    from cfeval.mock import MockJudge
    from cfeval.scoring import LocalBackend, trace_stats
    from cfeval.targets.mcp_reference import McpReferenceTarget

    questions = load_golden(REPO_ROOT / "data" / "golden" / "contoso-smoke.yaml")
    q = next(item for item in questions if item.expected_value is not None and item.unit == "currency")
    target_val = float(q.expected_value or 0.0)
    decoy_val = round(target_val * 0.72, 2)
    ambiguous_answer = (
        "| Metric | Value |\n"
        "| --- | --- |\n"
        f"| Prior period | ${decoy_val:,.2f} |\n"
        f"| Requested total | ${target_val:,.2f} |\n"
    )
    clock = SimClock()

    # 1) Tier-2 explicit WhyJson disambiguation + deterministic WhyScore when judge is None
    base_ask = {
        "AskId": "ask-cascade-1",
        "QuestionId": q.id,
        "Attempt": 1,
        "TestUser": "eval.tester@contoso.com",
        "AskStartUtc": clock.now(),
        "Status": "ok",
        "Answer": ambiguous_answer,
        "Why": f"Computed from {q.expected_artifact}.",
        "WhyJson": json.dumps({"answer": f"${target_val:,.2f}", "artifact": q.expected_artifact}),
        "LatencyMs": 120.0,
        "WhyLatencyMs": 40.0,
    }
    artifacts = [{"kind": "citation", "provider_type": "PowerBI", "name": q.expected_artifact, "url": ""}]
    trace = {
        "status": "observed",
        "queries": [],
        "models": [q.model],
        "stats": trace_stats([], None),
        "routing_evidence": "engine+citations",
        "correlation_confidence": "high",
    }
    backend_no_judge = LocalBackend(judge=None, clock=clock)
    _, res_explicit = backend_no_judge.evaluate(
        "run-cascade", [{"q": q, "ask": base_ask, "artifacts": artifacts, "trace": trace}]
    )
    assert res_explicit[0]["ValueScore"] == 1.0
    assert res_explicit[0]["ExtractionMethod"] == "explicit"
    assert res_explicit[0]["WhyScore"] == 1.0

    # 2) Tier-3 blind LLM span extraction when WhyJson is absent
    class _BlindExtractorJudge:
        def extract_value(self, question_text: str, answer_text: str) -> dict[str, str]:
            assert str(int(target_val)) not in question_text
            return {"span": f"${target_val:,.2f}"}

    ask_no_wj = dict(base_ask, AskId="ask-cascade-2", WhyJson="")
    backend_blind = LocalBackend(judge=_BlindExtractorJudge(), clock=clock)
    _, res_llm = backend_blind.evaluate(
        "run-cascade", [{"q": q, "ask": ask_no_wj, "artifacts": artifacts, "trace": trace}]
    )
    assert res_llm[0]["ValueScore"] == 1.0
    assert res_llm[0]["ExtractionMethod"] == "llm_extract"

    # 3) Live McpReferenceTarget never leaks golden answer key or synthesizes mock answers/citations
    seen_calls: list[tuple[str, dict[str, object]]] = []

    def _live_exec(tool_name: str, tool_args: dict[str, object]) -> dict[str, object]:
        seen_calls.append((tool_name, dict(tool_args)))
        return {"answer": "No data returned by server."}

    mcp_live = McpReferenceTarget(questions=[q], mock=False, tool_executor=_live_exec, clock=clock)
    live_res = mcp_live.ask(q.question, explain_mode="off")
    assert len(seen_calls) == 1
    assert seen_calls[0][1] == {"question": q.question}
    assert live_res.answer is not None and live_res.answer.text == "No data returned by server."
    assert live_res.answer.attributions == []
    assert mcp_live.recorded_queries() == []

    # 4) fabric-data-agent live target receives Entra token_provider & transcript-import live avoids MockJudge
    tx_path = tmp_path / "transcript.jsonl"
    tx_path.write_text(
        json.dumps({"question_id": q.id, "question": q.question, "answer": f"${target_val:,.2f}"}) + "\n",
        encoding="utf-8",
    )
    env_live = tmp_path / "live.env"
    env_live.write_text(
        f"GOLDEN_SET={REPO_ROOT / 'data' / 'golden' / 'contoso-smoke.yaml'}\n"
        f"OUTPUT_DIR={tmp_path / 'out'}\n"
        "DATA_AGENT_ENDPOINT=https://api.fabric.microsoft.com/v1/workspaces/w/dataAgents/a\n",
        encoding="utf-8",
    )
    live_settings = Settings.load(env_file=env_live)
    da_target = _instantiate_plugin_target(
        "fabric-data-agent",
        settings=live_settings,
        questions=questions,
        mock=False,
        clock=clock,
        transcript_path=None,
        profile="tuned",
        seed=7,
        persona="",
        user="eval.tester@contoso.com",
        chat_client=None,
        monitoring=None,
    )
    assert callable(getattr(da_target, "token_provider", None))

    tx_harness = build_harness(
        live_settings,
        option="fabric-native",
        mock=False,
        publish=False,
        trace=False,
        target_name="transcript-import",
        transcript_path=str(tx_path),
    )
    assert not isinstance(tx_harness.local.judge, MockJudge)

    # 5) doctor --verify-tokens succeeds without KeyError on cached delegated JWT
    tid = "11111111-2222-3333-4444-555555555555"
    upn = "eval.tester@contoso.com"
    hdr = base64.urlsafe_b64encode(json.dumps({"alg": "RS256", "typ": "JWT"}).encode()).rstrip(b"=").decode()
    claims = {
        "tid": tid,
        "upn": upn,
        "scp": "Sites.Read.All Files.Read.All",
        "aud": "https://graph.microsoft.com",
        "exp": int(time.time()) + 3600,
    }
    body = base64.urlsafe_b64encode(json.dumps(claims).encode()).rstrip(b"=").decode()
    fake_jwt = f"{hdr}.{body}.sig"
    cache_file = tmp_path / "msal_cache.json"
    cache_file.write_text(json.dumps({"AccessToken": {"tok-1": {"secret": fake_jwt}}}), encoding="utf-8")
    doc_env = tmp_path / "doctor.env"
    doc_env.write_text(
        f"TENANT_ID={tid}\nCLIENT_ID=aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee\n"
        f"TEST_USER_UPN={upn}\nTOKEN_CACHE={cache_file}\n"
        f"GOLDEN_SET={REPO_ROOT / 'data' / 'golden' / 'contoso-smoke.yaml'}\n",
        encoding="utf-8",
    )
    assert main(["--env", str(doc_env), "doctor", "--verify-tokens"]) == 0
