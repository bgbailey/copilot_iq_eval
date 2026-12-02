"""Unit and Hypothesis property tests for statistical engine (M1-06)."""

from __future__ import annotations

from pathlib import Path

import pytest
from hypothesis import given
from hypothesis import strategies as st

from cfeval.stats import (
    compare_runs,
    mcnemar_exact_p,
    pass_at_k,
    pass_pow_k,
    summarize_run_stats,
    wilson_interval,
)


def test_wilson_known_values_and_validation() -> None:
    assert wilson_interval(0, 0) == (0.0, 0.0)
    lo_all, hi_all = wilson_interval(20, 20)
    assert 0.83 < lo_all < 0.85
    assert hi_all == pytest.approx(1.0)

    lo_zero, hi_zero = wilson_interval(0, 20)
    assert lo_zero == pytest.approx(0.0)
    assert 0.15 < hi_zero < 0.17

    with pytest.raises(ValueError):
        wilson_interval(5, 4)
    with pytest.raises(ValueError):
        wilson_interval(-1, 4)


def test_pass_at_k_and_pass_pow_k_semantics() -> None:
    # Single trial with k=3 clamps k_eff=1 for pass_at_k while pass_pow_k uses exponent k
    assert pass_at_k(1, 1, 3) == pytest.approx(1.0)
    assert pass_at_k(1, 0, 3) == pytest.approx(0.0)
    assert pass_pow_k(4, 2, 3) == pytest.approx(0.125)
    # n=4, c=2, k=2 -> 1 - C(2,2)/C(4,2) = 1 - 1/6 = 5/6
    assert pass_at_k(4, 2, 2) == pytest.approx(5.0 / 6.0)
    assert pass_at_k(0, 0, 1) == 0.0
    assert pass_pow_k(0, 0, 1) == 0.0


def test_mcnemar_exact_p_known_cases_and_large_n() -> None:
    assert mcnemar_exact_p(0, 0) == 1.0
    assert mcnemar_exact_p(5, 5) == pytest.approx(1.0)
    # b=8, c=0 -> 2 * (0.5**8) = 2 / 256 = 0.0078125
    assert mcnemar_exact_p(8, 0) == pytest.approx(2.0 / 256.0)
    # Large discordant counts must not underflow
    p_large = mcnemar_exact_p(1200, 1200)
    assert p_large == pytest.approx(1.0)


@given(
    n=st.integers(min_value=1, max_value=500),
    frac=st.floats(min_value=0.0, max_value=1.0, allow_nan=False, allow_infinity=False),
)
def test_property_wilson_bounds_and_symmetry(n: int, frac: float) -> None:
    s = min(n, max(0, int(round(frac * n))))
    lo, hi = wilson_interval(s, n)
    p_hat = s / n
    assert 0.0 <= lo <= p_hat + 1e-12
    assert p_hat - 1e-12 <= hi <= 1.0

    # Monotonicity in successes
    if s < n:
        lo_next, hi_next = wilson_interval(s + 1, n)
        assert lo <= lo_next + 1e-12
        assert hi <= hi_next + 1e-12

    # Complement symmetry
    lo_comp, hi_comp = wilson_interval(n - s, n)
    assert lo == pytest.approx(1.0 - hi_comp, abs=1e-12)
    assert hi == pytest.approx(1.0 - lo_comp, abs=1e-12)


@given(
    p_num=st.integers(min_value=1, max_value=9),
)
def test_property_wilson_shrinks_with_sample_size(p_num: int) -> None:
    lo_small, hi_small = wilson_interval(p_num, 10)
    lo_large, hi_large = wilson_interval(p_num * 10, 100)
    assert (hi_large - lo_large) < (hi_small - lo_small)


@given(
    n=st.integers(min_value=1, max_value=30),
    c=st.integers(min_value=0, max_value=30),
    k=st.integers(min_value=1, max_value=10),
)
def test_property_pass_at_k_dominates_pass_pow_k(n: int, c: int, k: int) -> None:
    c_clamped = min(c, n)
    pk = pass_at_k(n, c_clamped, k)
    ppk = pass_pow_k(n, c_clamped, k)
    assert 0.0 <= ppk <= pk + 1e-12 <= 1.0 + 1e-12


@given(
    b=st.integers(min_value=0, max_value=80),
    c=st.integers(min_value=0, max_value=80),
)
def test_property_mcnemar_symmetry_and_range(b: int, c: int) -> None:
    p_bc = mcnemar_exact_p(b, c)
    p_cb = mcnemar_exact_p(c, b)
    assert 0.0 <= p_bc <= 1.0
    assert p_bc == pytest.approx(p_cb, abs=1e-12)


def test_summarize_run_stats_and_compare_runs() -> None:
    baseline = [
        {"QuestionId": "Q1", "Verdict": "PASS", "Category": "kpi", "Criticality": "critical"},
        {"QuestionId": "Q1", "Verdict": "PASS", "Category": "kpi", "Criticality": "critical"},
        {"QuestionId": "Q2", "Verdict": "FAIL", "Category": "kpi", "Criticality": "critical"},
        {"QuestionId": "Q3", "Verdict": "PASS", "Category": "routing", "Criticality": "standard"},
        {"QuestionId": "Q4", "Verdict": "INCONCLUSIVE", "Category": "routing", "Criticality": "standard"},
    ]
    summary = summarize_run_stats(baseline, k=2)
    assert summary["total_questions"] == 4
    assert summary["total_rows"] == 5
    assert summary["inconclusive_count"] == 1
    assert summary["critical_failures"] == 1
    assert "Q2" in summary["critical_failure_ids"]
    assert set(summary["by_category"]) == {"kpi", "routing"}

    candidate = [
        {"QuestionId": "Q1", "Verdict": "PASS", "Category": "kpi", "Criticality": "critical"},
        {"QuestionId": "Q2", "Verdict": "PASS", "Category": "kpi", "Criticality": "critical"},
        {"QuestionId": "Q3", "Verdict": "FAIL", "Category": "routing", "Criticality": "standard"},
        {"QuestionId": "Q4", "Verdict": "PASS", "Category": "routing", "Criticality": "standard"},
    ]
    comp = compare_runs(baseline, candidate, k=1)
    assert comp["paired_questions"] == 4
    assert comp["regressions"] == ["Q3"]
    assert set(comp["improvements"]) == {"Q2", "Q4"}
    assert comp["b"] == 1
    assert comp["c"] == 2
    assert comp["complete"] is True
    assert comp["missing_in_candidate"] == []
    assert comp["missing_in_baseline"] == []
    assert 0.0 <= comp["mcnemar_p"] <= 1.0


def test_summarize_observed_all_pass_rate_vs_pass_pow_k() -> None:
    rows = [
        {"QuestionId": "Q1", "Category": "kpi", "Verdict": "PASS"},
        {"QuestionId": "Q1", "Category": "kpi", "Verdict": "PASS"},
        {"QuestionId": "Q2", "Category": "kpi", "Verdict": "PASS"},
        {"QuestionId": "Q2", "Category": "kpi", "Verdict": "FAIL"},
        {"QuestionId": "Q3", "Category": "routing", "Verdict": "PASS"},
        {"QuestionId": "Q3", "Category": "routing", "Verdict": "PASS"},
    ]
    summary = summarize_run_stats(rows, k=2)
    # Q1: c=2/2 -> pass^2=1.0 (all pass), Q2: c=1/2 -> pass^2=0.25 (not all pass), Q3: c=2/2 -> pass^2=1.0 (all pass)
    assert summary["observed_all_pass_rate"] == pytest.approx(2.0 / 3.0)
    assert summary["mean_pass_pow_k"] == pytest.approx((1.0 + 0.25 + 1.0) / 3.0)
    assert summary["by_category"]["kpi"]["observed_all_pass_rate"] == pytest.approx(0.5)
    assert summary["by_category"]["routing"]["observed_all_pass_rate"] == pytest.approx(1.0)
    assert summary["per_question"]["Q1"]["observed_all_pass"] is True
    assert summary["per_question"]["Q2"]["observed_all_pass"] is False

    empty = summarize_run_stats([], k=2)
    assert empty["observed_all_pass_rate"] == 0.0


def test_compare_runs_completeness_prevents_survivorship_bias() -> None:
    baseline = [
        {"QuestionId": "Q01", "Verdict": "PASS", "Category": "kpi"},
        {"QuestionId": "Q02", "Verdict": "FAIL", "Category": "kpi"},
    ]
    candidate_subset = [
        {"QuestionId": "Q01", "Verdict": "PASS", "Category": "kpi"},
    ]
    comp = compare_runs(baseline, candidate_subset, k=1)
    assert comp["baseline_question_ids"] == ["Q01", "Q02"]
    assert comp["candidate_question_ids"] == ["Q01"]
    assert comp["shared_question_ids"] == ["Q01"]
    assert comp["missing_in_candidate"] == ["Q02"]
    assert comp["missing_in_baseline"] == []
    assert comp["complete"] is False
    # Overall rates reflect each run's scored rows, while paired delta strictly uses shared Q01 (0.0pp, not +50pp!)
    assert comp["baseline_pass_rate"] == pytest.approx(0.5)
    assert comp["candidate_pass_rate"] == pytest.approx(1.0)
    assert comp["paired_baseline_pass_rate"] == pytest.approx(1.0)
    assert comp["paired_candidate_pass_rate"] == pytest.approx(1.0)
    assert comp["paired_delta_pass_rate"] == pytest.approx(0.0)
    assert comp["delta_pass_rate"] == pytest.approx(0.0)
    assert comp["regressions"] == []

    # Explicit expected_question_ids flags questions missing in both runs
    comp_expected = compare_runs(
        [{"QuestionId": "Q01", "Verdict": "PASS"}],
        [{"QuestionId": "Q01", "Verdict": "PASS"}],
        expected_question_ids=["Q01", "Q02"],
    )
    assert comp_expected["complete"] is False
    assert comp_expected["missing_in_candidate"] == ["Q02"]
    assert comp_expected["missing_in_baseline"] == ["Q02"]

    # Disjoint runs are incomplete with zero paired delta
    comp_disjoint = compare_runs(
        [{"QuestionId": "Q01", "Verdict": "PASS"}],
        [{"QuestionId": "Q02", "Verdict": "PASS"}],
    )
    assert comp_disjoint["shared_question_ids"] == []
    assert comp_disjoint["complete"] is False
    assert comp_disjoint["paired_delta_pass_rate"] == 0.0
    assert comp_disjoint["delta_pass_rate"] == 0.0


def test_cli_compare_and_gate_enforce_completeness(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    import json

    from cfeval.cli import main
    from cfeval.sinks import JsonlSink

    root = tmp_path
    base_dir = root / "run-base"
    cand_dir = root / "run-cand"
    env_file = root / ".env"
    env_file.write_text("", encoding="utf-8")

    JsonlSink(base_dir).write("EvalRun", [{"RunId": "run-base", "Repeats": 1}])
    JsonlSink(base_dir).write(
        "EvalQuestion",
        [{"QuestionId": "Q01"}, {"QuestionId": "Q02"}],
    )
    JsonlSink(base_dir).write(
        "EvalResult",
        [
            {"AskId": "b:Q01:1", "QuestionId": "Q01", "Backend": "fabric-native", "Verdict": "PASS"},
            {"AskId": "b:Q02:1", "QuestionId": "Q02", "Backend": "fabric-native", "Verdict": "FAIL"},
        ],
    )

    JsonlSink(cand_dir).write("EvalRun", [{"RunId": "run-cand", "Repeats": 1}])
    JsonlSink(cand_dir).write(
        "EvalQuestion",
        [{"QuestionId": "Q01"}, {"QuestionId": "Q02"}],
    )
    JsonlSink(cand_dir).write(
        "EvalResult",
        [
            {"AskId": "c:Q01:1", "QuestionId": "Q01", "Backend": "fabric-native", "Verdict": "PASS"},
        ],
    )

    cmp_json = root / "cmp.json"
    rc_cmp = main(
        [
            "--env",
            str(env_file),
            "compare",
            "--baseline",
            str(base_dir),
            "--candidate",
            str(cand_dir),
            "--json-out",
            str(cmp_json),
        ]
    )
    out_cmp = capsys.readouterr().out
    assert rc_cmp == 0
    assert "incomplete" in out_cmp.lower()
    assert "Q02" in out_cmp
    cmp_payload = json.loads(cmp_json.read_text(encoding="utf-8"))
    assert cmp_payload["complete"] is False
    assert cmp_payload["missing_in_candidate"] == ["Q02"]
    assert cmp_payload["delta_pass_rate"] == pytest.approx(0.0)

    # Gate MUST return exit code 3 (never 0) on incomplete baseline comparison
    junit_path = root / "gate.xml"
    summary_md = root / "gate.md"
    rc_gate = main(
        [
            "--env",
            str(env_file),
            "gate",
            str(cand_dir),
            "--baseline",
            str(base_dir),
            "--min-pass-rate",
            "0.5",
            "--junit",
            str(junit_path),
            "--summary-md",
            str(summary_md),
        ]
    )
    out_gate = capsys.readouterr().out
    assert rc_gate == 3
    assert "incomplete comparison: missing in candidate (Q02)" in out_gate
    assert "incomplete comparison: missing in candidate (Q02)" in summary_md.read_text(encoding="utf-8")
    junit_text = junit_path.read_text(encoding="utf-8")
    assert "INCOMPLETE_COMPARISON" in junit_text
    assert 'failures="1"' in junit_text

    # Adding Q02 PASS to candidate makes comparison complete and gate passes (exit 0)
    JsonlSink(cand_dir).write(
        "EvalResult",
        [
            {"AskId": "c:Q02:1", "QuestionId": "Q02", "Backend": "fabric-native", "Verdict": "PASS"},
        ],
    )
    rc_gate_ok = main(
        [
            "--env",
            str(env_file),
            "gate",
            str(cand_dir),
            "--baseline",
            str(base_dir),
            "--min-pass-rate",
            "0.8",
        ]
    )
    capsys.readouterr()
    assert rc_gate_ok == 0


def test_compare_runs_planned_attempts_completeness_and_question_level_rates(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    from cfeval.cli import main
    from cfeval.sinks import JsonlSink

    baseline = [
        {"QuestionId": "Q01", "Attempt": 1, "Verdict": "PASS"},
        {"QuestionId": "Q01", "Attempt": 2, "Verdict": "PASS"},
        {"QuestionId": "Q02", "Attempt": 1, "Verdict": "FAIL"},
        {"QuestionId": "Q02", "Attempt": 2, "Verdict": "FAIL"},
    ]
    # Candidate completed only 1 passing attempt on Q01 in a planned 2-attempt run, and 1/2 on Q02
    candidate = [
        {"QuestionId": "Q01", "Attempt": 1, "Verdict": "PASS"},
        {"QuestionId": "Q02", "Attempt": 1, "Verdict": "PASS"},
        {"QuestionId": "Q02", "Attempt": 2, "Verdict": "FAIL"},
    ]
    comp = compare_runs(baseline, candidate, k=2, expected_attempts=2)
    assert comp["planned_attempts"] == 2
    assert comp["incomplete_in_candidate"] == ["Q01"]
    assert comp["incomplete_in_baseline"] == []
    assert comp["complete"] is False
    # Attempt-weighted paired candidate pass rate = 2/3; question-level under k=2 = 1/2 (Q01 passed, Q02 1/2 failed)
    assert comp["paired_baseline_pass_rate"] == pytest.approx(0.5)
    assert comp["paired_candidate_pass_rate"] == pytest.approx(2.0 / 3.0)
    assert comp["paired_question_baseline_pass_rate"] == pytest.approx(0.5)
    assert comp["paired_question_candidate_pass_rate"] == pytest.approx(0.5)

    # Also detect incomplete baseline attempts
    comp_base_inc = compare_runs(
        [{"QuestionId": "Q01", "Attempt": 1, "Verdict": "PASS"}],
        [
            {"QuestionId": "Q01", "Attempt": 1, "Verdict": "PASS"},
            {"QuestionId": "Q01", "Attempt": 2, "Verdict": "PASS"},
        ],
        k=2,
    )
    assert comp_base_inc["complete"] is False
    assert comp_base_inc["incomplete_in_baseline"] == ["Q01"]
    assert comp_base_inc["incomplete_in_candidate"] == []

    # CLI gate exits 3 when a 2-attempt run only completed 1 attempt on Q01 (both with and without --baseline)
    env_file = tmp_path / ".env"
    env_file.write_text("", encoding="utf-8")
    base_dir = tmp_path / "run-base-k2"
    cand_dir = tmp_path / "run-cand-k2"
    JsonlSink(base_dir).write("EvalRun", [{"RunId": "run-base-k2", "Repeats": 2}])
    JsonlSink(base_dir).write("EvalQuestion", [{"QuestionId": "Q01"}])
    JsonlSink(base_dir).write(
        "EvalResult",
        [
            {"AskId": "b:Q01:1", "QuestionId": "Q01", "Attempt": 1, "Backend": "fabric-native", "Verdict": "PASS"},
            {"AskId": "b:Q01:2", "QuestionId": "Q01", "Attempt": 2, "Backend": "fabric-native", "Verdict": "PASS"},
        ],
    )
    JsonlSink(cand_dir).write("EvalRun", [{"RunId": "run-cand-k2", "Repeats": 2}])
    JsonlSink(cand_dir).write("EvalQuestion", [{"QuestionId": "Q01"}])
    JsonlSink(cand_dir).write(
        "EvalResult",
        [
            {"AskId": "c:Q01:1", "QuestionId": "Q01", "Attempt": 1, "Backend": "fabric-native", "Verdict": "PASS"},
        ],
    )

    rc_paired = main(
        [
            "--env",
            str(env_file),
            "gate",
            str(cand_dir),
            "--baseline",
            str(base_dir),
            "--min-pass-rate",
            "0.5",
        ]
    )
    out_paired = capsys.readouterr().out
    assert rc_paired == 3
    assert "Q01" in out_paired
    assert "incomplete attempts in candidate" in out_paired

    rc_single = main(["--env", str(env_file), "gate", str(cand_dir), "--min-pass-rate", "0.5"])
    out_single = capsys.readouterr().out
    assert rc_single == 3
    assert "Q01" in out_single


def test_cli_gate_strict_backend_filtering_and_empty_run_dir_exit_3(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    from cfeval.cli import _load_latest_results_for_compare, main
    from cfeval.sinks import JsonlSink

    env_file = tmp_path / ".env"
    env_file.write_text("", encoding="utf-8")

    # 1) Run with only fabric-native rows must NOT fall back when --backend foundry is requested
    native_only = tmp_path / "run-native-only"
    JsonlSink(native_only).write("EvalRun", [{"RunId": "run-native-only", "Repeats": 1}])
    JsonlSink(native_only).write("EvalQuestion", [{"QuestionId": "Q01"}])
    JsonlSink(native_only).write(
        "EvalResult",
        [{"AskId": "n:Q01:1", "QuestionId": "Q01", "Attempt": 1, "Backend": "fabric-native", "Verdict": "PASS"}],
    )

    foundry_rows, _k = _load_latest_results_for_compare(native_only, "foundry", strict_backend=True)
    assert foundry_rows == []
    # Even without explicit strict_backend=True, never fall back across distinct backends
    foundry_rows_default, _k2 = _load_latest_results_for_compare(native_only, "foundry")
    assert foundry_rows_default == []

    rc_missing_backend = main(["--env", str(env_file), "gate", str(native_only), "--backend", "foundry"])
    out_mb = capsys.readouterr().out
    assert rc_missing_backend == 3
    assert "no EvalResult rows for backend foundry" in out_mb

    with pytest.raises(SystemExit, match="foundry"):
        main(
            [
                "--env",
                str(env_file),
                "compare",
                "--baseline",
                str(native_only),
                "--candidate",
                str(native_only),
                "--backend",
                "foundry",
            ]
        )

    # 2) Existing run directory with EvalRun.jsonl and empty EvalResult.jsonl -> exit 3 (not 4)
    empty_results_run = tmp_path / "run-empty-results"
    JsonlSink(empty_results_run).write("EvalRun", [{"RunId": "run-empty-results", "Repeats": 1}])
    (empty_results_run / "EvalResult.jsonl").write_text("", encoding="utf-8")
    rc_empty = main(["--env", str(env_file), "gate", str(empty_results_run)])
    out_empty = capsys.readouterr().out
    assert rc_empty == 3
    assert "no EvalResult rows for backend fabric-native" in out_empty

    # 3) Missing directory or non-run empty directory stays exit 4
    rc_missing_dir = main(["--env", str(env_file), "gate", str(tmp_path / "does-not-exist")])
    capsys.readouterr()
    assert rc_missing_dir == 4

    not_a_run = tmp_path / "plain-empty-dir"
    not_a_run.mkdir()
    rc_not_run = main(["--env", str(env_file), "gate", str(not_a_run)])
    capsys.readouterr()
    assert rc_not_run == 4
