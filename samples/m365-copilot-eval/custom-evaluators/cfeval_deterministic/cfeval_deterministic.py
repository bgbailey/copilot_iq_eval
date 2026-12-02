"""Code-only custom evaluator for @microsoft/m365-copilot-eval (runevals).

Drop this folder into `<your-agent-project>/custom-evaluators/cfeval_deterministic/`
to run zero-LLM, unit-aware numeric + citation/decoy checks powered by `cfeval.scorers`.
No Microsoft Foundry configuration is required because this evaluator is pure Python.
"""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from typing import Any

from cfeval.artifacts import extract_artifacts, make_artifact
from cfeval.scorers import FAIL, INCONCLUSIVE, PASS, extract_numbers, score_artifact, score_value, split_list


def _parse_expected_response(expected_response: str) -> tuple[dict[str, Any], Any, str, str]:
    """Parse optional JSON metadata or a numeric/unit literal from `expected_response`."""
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
                str(meta.get("expected_currency") or ""),
            )

    nums = extract_numbers(raw)
    if len(nums) == 1:
        hit = nums[0]
        currency = str(hit.get("currency") or "")
        unit = "currency" if currency else str(hit.get("unit") or "")
        return {}, hit.get("value"), unit, currency

    return {}, None, "", ""


def _normalize_citations(
    citations: Sequence[Any] | str | None,
    response: str,
    attributions: Sequence[Mapping[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Combine explicit citations, Graph-style attributions, and inline links from `response`."""
    artifacts = extract_artifacts(list(attributions or ()), response)
    seen: set[tuple[str, str]] = {
        (str(a.get("name") or "").strip().lower(), str(a.get("url") or "").strip().lower()) for a in artifacts
    }

    items: list[Any]
    if citations is None:
        items = []
    elif isinstance(citations, str):
        items = split_list(citations)
    else:
        items = list(citations)

    for entry in items:
        rec: dict[str, Any] | None = None
        if isinstance(entry, str):
            text = entry.strip()
            if not text:
                continue
            if text.lower().startswith(("http://", "https://")):
                rec = make_artifact("", text, "answer_link")
            else:
                rec = {
                    "kind": "",
                    "name": text,
                    "url": "",
                    "workspace_id": "",
                    "item_id": "",
                    "source": "citation",
                    "attribution_type": "citation",
                    "attribution_source": "model",
                    "answer_cited": True,
                }
        elif isinstance(entry, Mapping):
            url = str(entry.get("url") or entry.get("webUrl") or entry.get("seeMoreWebUrl") or "").strip()
            name = str(
                entry.get("name")
                or entry.get("title")
                or entry.get("providerDisplayName")
                or entry.get("displayName")
                or ""
            ).strip()
            item_id = str(entry.get("id") or entry.get("item_id") or entry.get("artifactId") or "").strip()
            if url:
                rec = make_artifact(name, url, "answer_link")
                if item_id and not rec.get("item_id"):
                    rec["item_id"] = item_id
            elif name or item_id:
                rec = {
                    "kind": str(entry.get("kind") or ""),
                    "name": name or item_id,
                    "url": "",
                    "workspace_id": str(entry.get("workspace_id") or ""),
                    "item_id": item_id,
                    "source": "citation",
                    "attribution_type": "citation",
                    "attribution_source": "model",
                    "answer_cited": True,
                }
        if rec is None:
            continue
        key = (str(rec.get("name") or "").strip().lower(), str(rec.get("url") or "").strip().lower())
        if key not in seen:
            seen.add(key)
            artifacts.append(rec)

    return artifacts


class CfevalDeterministicEvaluator:
    """Zero-LLM unit-aware numeric and citation/decoy evaluator for M365 Copilot evals."""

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
        response: str = "",
        expected_response: str = "",
        expected_value: Any = None,
        unit: str = "number",
        rel_tol: float = 0.005,
        abs_tol: float = 0.0,
        expected_artifact: str = "",
        decoys: Any = "",
        citations: Sequence[Any] | None = None,
        **kwargs: Any,
    ) -> dict[str, Any]:
        opts = self.options
        meta, parsed_val, parsed_unit, parsed_currency = _parse_expected_response(expected_response)

        eff_expected_value = (
            expected_value
            if expected_value is not None
            else (opts.get("expected_value") if opts.get("expected_value") is not None else parsed_val)
        )
        eff_unit = unit if unit != "number" else str(opts.get("unit") or meta.get("unit") or parsed_unit or "number")
        eff_rel_tol = float(rel_tol) if rel_tol != 0.005 else float(opts.get("rel_tol", meta.get("rel_tol", rel_tol)))
        eff_abs_tol = float(abs_tol) if abs_tol != 0.0 else float(opts.get("abs_tol", meta.get("abs_tol", abs_tol)))
        eff_artifact = str(
            expected_artifact or opts.get("expected_artifact") or meta.get("expected_artifact") or ""
        ).strip()
        eff_aliases = kwargs.get("aliases") or opts.get("aliases") or meta.get("aliases")
        eff_decoys = decoys if decoys not in ("", None, (), []) else (opts.get("decoys") or meta.get("decoys") or "")
        eff_currency = str(
            kwargs.get("expected_currency")
            or opts.get("expected_currency")
            or meta.get("expected_currency")
            or parsed_currency
            or ""
        )
        eff_case_type = str(kwargs.get("case_type") or opts.get("case_type") or meta.get("case_type") or "scalar")
        eff_expect = kwargs.get("expect") or opts.get("expect") or meta.get("expect")
        eff_display_aware = bool(kwargs.get("display_aware", opts.get("display_aware", True)))
        eff_max_display_rel = float(kwargs.get("max_display_rel", opts.get("max_display_rel", 0.01)))

        val_res: dict[str, Any] | None = None
        if eff_expected_value is not None or eff_case_type.lower() != "scalar":
            val_res = score_value(
                response,
                eff_expected_value,
                unit=eff_unit,
                rel_tol=eff_rel_tol,
                abs_tol=eff_abs_tol,
                display_aware=eff_display_aware,
                max_display_rel=eff_max_display_rel,
                case_type=eff_case_type,
                expect=eff_expect if isinstance(eff_expect, dict) else None,
                expected_currency=eff_currency,
            )

        art_res: dict[str, Any] | None = None
        has_artifact_gate = bool(eff_artifact or eff_aliases or split_list(eff_decoys))
        if has_artifact_gate:
            eff_citations = citations if citations is not None else opts.get("citations")
            raw_attributions = kwargs.get("attributions")
            norm_artifacts = _normalize_citations(
                eff_citations,
                response,
                attributions=raw_attributions if isinstance(raw_attributions, Sequence) else None,
            )
            art_res = score_artifact(
                norm_artifacts,
                eff_artifact,
                aliases=eff_aliases,
                decoys=eff_decoys,
            )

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
                active_scores.append(FAIL)
                reasons.append(f"artifact: {art_res.get('reason', 'decoy cited')}")
            elif eff_artifact or eff_aliases:
                active_scores.append(float(art_res["score"]))
                if art_res.get("reason"):
                    reasons.append(f"artifact: {art_res['reason']}")
            else:
                # Decoy-only check with no decoy hit does not penalize the numeric score.
                active_scores.append(PASS)
                reasons.append("artifact: no decoy cited")

        if not active_scores:
            final_score = INCONCLUSIVE
            verdict = "INCONCLUSIVE"
            match_kind = "inconclusive"
            reasons.append("no expected_value, expected_response number, expected_artifact, or decoys configured")
        elif decoy_hit or any(s <= FAIL for s in active_scores):
            final_score = FAIL
            verdict = "FAIL"
            if decoy_hit and (val_res is None or float(val_res["score"]) >= PASS):
                match_kind = "decoy_hit"
            elif val_res is not None:
                match_kind = str(val_res.get("match_kind") or "wrong_value")
            else:
                match_kind = "artifact_mismatch"
        elif any(s < PASS for s in active_scores):
            final_score = INCONCLUSIVE
            verdict = "INCONCLUSIVE"
            match_kind = str((val_res or {}).get("match_kind") or "inconclusive")
        else:
            final_score = PASS
            verdict = "PASS"
            match_kind = str((val_res or {}).get("match_kind") or "artifact_match")

        return {
            "score": float(final_score),
            "verdict": verdict,
            "match_kind": match_kind,
            "reason": "; ".join(reasons),
            "value_score": float(val_res["score"]) if val_res is not None else None,
            "artifact_score": float(art_res["score"]) if art_res is not None else None,
            "decoy_hit": decoy_hit,
            "extracted_value": val_res.get("extracted") if val_res is not None else None,
        }
