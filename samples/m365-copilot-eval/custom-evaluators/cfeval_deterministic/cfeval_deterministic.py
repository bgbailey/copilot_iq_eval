"""Code-only custom evaluator for @microsoft/m365-copilot-eval (runevals).

Drop this folder (`cfeval_deterministic.py` + `cfeval_scorers.py`) into
`<your-agent-project>/custom-evaluators/cfeval_deterministic/` to run zero-LLM,
unit-aware numeric, structured expectation, abstention, and inline-link/decoy
checks using only the Python standard library. No package install or external
judge configuration is required.
"""

from __future__ import annotations

import importlib.util
import json
import sys
from collections.abc import Mapping
from pathlib import Path
from typing import Any


def _load_scorers_module() -> Any:
    sibling = Path(__file__).resolve().parent / "cfeval_scorers.py"
    if sibling.is_file():
        mod_name = "_cfeval_deterministic_scorers"
        existing = sys.modules.get(mod_name)
        if existing is not None and getattr(existing, "__file__", None) == str(sibling):
            return existing
        spec = importlib.util.spec_from_file_location(mod_name, sibling)
        if spec is not None and spec.loader is not None:
            mod = importlib.util.module_from_spec(spec)
            sys.modules[mod_name] = mod
            spec.loader.exec_module(mod)
            return mod
    from cfeval import scorers as pkg_scorers

    return pkg_scorers


_SCORERS = _load_scorers_module()


def _pick(*values: Any) -> Any:
    for value in values:
        if value is not None:
            return value
    return None


def _parse_expected_response(expected_response: str | None) -> tuple[dict[str, Any], Any, str, str]:
    """Parse optional JSON metadata or a single numeric/unit literal from `expected_response`."""
    raw = str(expected_response or "").strip()
    if not raw:
        return {}, None, "", ""

    if raw.startswith("{") and raw.endswith("}"):
        try:
            decoded = json.loads(raw)
        except json.JSONDecodeError:
            decoded = None
        if isinstance(decoded, Mapping):
            meta = dict(decoded)
            return (
                meta,
                meta.get("expected_value"),
                str(meta.get("unit") or ""),
                str(meta.get("expected_currency") or meta.get("currency") or ""),
            )

    nums = _SCORERS.extract_numbers(raw)
    if len(nums) == 1:
        hit = nums[0]
        currency = str(hit.get("currency") or "")
        unit = "currency" if currency else str(hit.get("unit") or "")
        return {}, hit.get("value"), unit, currency

    return {}, None, "", ""


def _normalize_expect(raw: Any) -> dict[str, Any] | None:
    if isinstance(raw, Mapping):
        return dict(raw)
    if isinstance(raw, str):
        stripped = raw.strip()
        if stripped.startswith("{") and stripped.endswith("}"):
            try:
                decoded = json.loads(stripped)
            except json.JSONDecodeError:
                return None
            if isinstance(decoded, Mapping):
                return dict(decoded)
    return None


class CfevalDeterministicEvaluator:
    """Zero-LLM unit-aware numeric, structured, abstention, and inline-link evaluator."""

    def __init__(
        self,
        *,
        threshold: float = 1.0,
        options: Mapping[str, Any] | None = None,
        **_: Any,
    ) -> None:
        self.threshold = float(threshold)
        self.options: dict[str, Any] = dict(options or {})

    def __call__(
        self,
        *,
        prompt: str | None = "",
        response: str | None = "",
        expected_response: str | None = "",
        context: str | None = "",
        **kwargs: Any,
    ) -> dict[str, Any]:
        _ = (prompt, context)
        response_text = str(response or "")
        opts = self.options
        meta, parsed_val, parsed_unit, parsed_currency = _parse_expected_response(expected_response)

        raw_expected_value = _pick(
            kwargs.get("expected_value"),
            opts.get("expected_value"),
            meta.get("expected_value"),
            parsed_val,
        )
        eff_expected_value = None if raw_expected_value == "" else raw_expected_value

        eff_case_type = str(
            _pick(kwargs.get("case_type"), opts.get("case_type"), meta.get("case_type")) or "scalar"
        ).strip()
        eff_expect = _normalize_expect(_pick(kwargs.get("expect"), opts.get("expect"), meta.get("expect")))
        eff_unit = str(_pick(kwargs.get("unit"), opts.get("unit"), meta.get("unit"), parsed_unit or None) or "number")
        eff_rel_tol = float(_pick(kwargs.get("rel_tol"), opts.get("rel_tol"), meta.get("rel_tol"), 0.005))
        eff_abs_tol = float(_pick(kwargs.get("abs_tol"), opts.get("abs_tol"), meta.get("abs_tol"), 0.0))
        eff_display_aware = bool(
            _pick(kwargs.get("display_aware"), opts.get("display_aware"), meta.get("display_aware"), True)
        )
        eff_display_tol = float(
            _pick(
                kwargs.get("display_tol"),
                kwargs.get("max_display_rel"),
                opts.get("display_tol"),
                opts.get("max_display_rel"),
                meta.get("display_tol"),
                meta.get("max_display_rel"),
                0.01,
            )
        )
        eff_currency = str(
            _pick(
                kwargs.get("expected_currency"),
                kwargs.get("currency"),
                opts.get("expected_currency"),
                opts.get("currency"),
                meta.get("expected_currency"),
                meta.get("currency"),
                parsed_currency or None,
            )
            or ""
        )
        eff_artifact = str(
            _pick(kwargs.get("expected_artifact"), opts.get("expected_artifact"), meta.get("expected_artifact")) or ""
        ).strip()
        eff_artifact_id = str(
            _pick(
                kwargs.get("expected_artifact_id"),
                opts.get("expected_artifact_id"),
                meta.get("expected_artifact_id"),
            )
            or ""
        ).strip()
        eff_aliases = _pick(
            kwargs.get("aliases"),
            kwargs.get("artifact_aliases"),
            opts.get("aliases"),
            opts.get("artifact_aliases"),
            meta.get("aliases"),
            meta.get("artifact_aliases"),
        )
        eff_decoys = _pick(kwargs.get("decoys"), opts.get("decoys"), meta.get("decoys"))
        eff_expected_kind = _pick(kwargs.get("expected_kind"), opts.get("expected_kind"), meta.get("expected_kind"))

        ct_lower = eff_case_type.lower()
        is_scalar_type = ct_lower in ("scalar", "numeric", "number")

        val_res: dict[str, Any] | None = None
        if eff_expected_value is not None or not is_scalar_type:
            val_res = _SCORERS.score_value(
                response_text,
                eff_expected_value,
                unit=eff_unit,
                rel_tol=eff_rel_tol,
                abs_tol=eff_abs_tol,
                display_aware=eff_display_aware,
                display_tol=eff_display_tol,
                case_type=eff_case_type,
                expect=eff_expect,
                expected_currency=eff_currency,
            )

        has_artifact_target = bool(eff_artifact or eff_artifact_id or _SCORERS.split_list(eff_aliases))
        has_decoys = bool(_SCORERS.split_list(eff_decoys))
        has_artifact_gate = has_artifact_target or has_decoys

        art_res: dict[str, Any] | None = None
        artifact_deferred = False
        if has_artifact_gate:
            inline_artifacts = _SCORERS.extract_artifacts([], response_text)
            if inline_artifacts:
                art_res = _SCORERS.score_artifact(
                    inline_artifacts,
                    eff_artifact,
                    aliases=eff_aliases,
                    decoys=eff_decoys,
                    expected_id=eff_artifact_id,
                    expected_kind=eff_expected_kind,
                )
            else:
                artifact_deferred = True

        reasons: list[str] = []
        active_scores: list[float] = []
        decoy_hit = False

        if val_res is not None:
            active_scores.append(float(val_res["score"]))
            if val_res.get("reason"):
                reasons.append(f"value: {val_res['reason']}")

        if art_res is not None:
            decoy_hit = bool(art_res.get("decoy_hit"))
            if decoy_hit:
                active_scores.append(float(_SCORERS.FAIL))
                reasons.append(f"artifact: {art_res.get('reason', 'decoy cited')}")
            elif has_artifact_target:
                active_scores.append(float(art_res["score"]))
                if art_res.get("reason"):
                    reasons.append(f"artifact: {art_res['reason']}")
            else:
                active_scores.append(float(_SCORERS.PASS))
                reasons.append("artifact: no decoy cited")
        elif artifact_deferred:
            if val_res is not None:
                reasons.append("artifact: deferred to cfeval import (no inline links in response text)")
            elif has_artifact_target:
                active_scores.append(float(_SCORERS.INCONCLUSIVE))
                reasons.append("artifact: deferred to cfeval import (no inline links in response text)")
            else:
                active_scores.append(float(_SCORERS.PASS))
                reasons.append("artifact: no inline decoy links in response text")

        if not active_scores:
            return {
                "error": (
                    "INCONCLUSIVE: no expected_value, expected_response number, expected_artifact, or decoys configured"
                )
            }

        reason_text = "; ".join(reasons)
        if decoy_hit or any(s <= float(_SCORERS.FAIL) for s in active_scores):
            return {"score": 0.0, "reason": reason_text}
        if any(s < float(_SCORERS.PASS) for s in active_scores):
            return {"error": f"INCONCLUSIVE: {reason_text}"}
        return {"score": 1.0, "reason": reason_text}
