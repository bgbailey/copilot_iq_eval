"""LLM rubric evaluator: checks measure, period, scope, and figure completeness (1-5).

Portable across @microsoft/m365-copilot-eval 2.0.0-preview2 (`judge` injection across
Azure OpenAI and GitHub Copilot judge backends) while preserving backward compatibility
with CLI v1 (`1.18.0`/`1.19.0` `model_config` injection via kwargs).
"""
import json
import re
from pathlib import Path


def _parse_json(raw):
    if isinstance(raw, dict):
        return raw
    text = str(raw or "").strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.IGNORECASE | re.DOTALL).strip()
    return json.loads(text)


class AnswerCompletenessEvaluator:
    def __init__(self, *, judge=None, threshold=4, options=None, **kwargs):
        self._threshold = threshold
        self._options = options or {}
        self._judge = judge
        self._flow = None
        self._init_error = None
        self._prompty_path = Path(__file__).resolve().parent / "answer_completeness.prompty"

        if self._judge is not None:
            return

        legacy_config = kwargs.get("model_config")
        if not legacy_config:
            self._init_error = (
                "INCONCLUSIVE: answer_completeness requires a configured judge "
                "(set AZURE_AI_OPENAI_ENDPOINT and AZURE_AI_API_VERSION, or use CLI v2 judge injection)"
            )
            return
        from promptflow.client import load_flow

        prepared_config = dict(legacy_config)
        prepared_config.setdefault(
            "type",
            "azure_openai" if "azure_endpoint" in prepared_config else "openai",
        )
        self._flow = load_flow(
            source=str(self._prompty_path),
            model={"configuration": prepared_config},
        )

    def __call__(self, *, prompt="", response="", expected_response="", **_):
        if self._init_error:
            return {"error": self._init_error}
        if not (response or "").strip():
            return {"error": "INCONCLUSIVE: empty response"}
        inputs = {
            "user_prompt": prompt or "",
            "response": response or "",
            "expected_response": expected_response or "",
        }
        if self._judge is not None:
            raw = self._judge.invoke_prompty(prompty_path=self._prompty_path, inputs=inputs)
        else:
            raw = self._flow(**inputs)
        try:
            parsed = _parse_json(raw)
            score = parsed.get("score")
            if isinstance(score, bool) or not isinstance(score, (int, float)):
                raise ValueError(f"invalid score: {score!r}")
            int_score = int(score)
            if int_score != score or not (1 <= int_score <= 5):
                raise ValueError(f"score out of range 1..5: {score!r}")
            reason = str(parsed.get("reason") or "Scored by answer_completeness rubric.").strip()
            return {"score": int_score, "reason": reason}
        except Exception as exc:
            return {"error": f"INCONCLUSIVE: unparseable judge output ({exc}): {str(raw)[:160]}"}
