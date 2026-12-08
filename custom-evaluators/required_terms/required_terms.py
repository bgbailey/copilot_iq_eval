"""Code-only check: passes when required terms and/or refusal phrases appear.

Options:
  terms: list of strings that MUST all appear (case-insensitive) in `response`.
  any_of: optional list of strings where at least one MUST appear (case-insensitive).
"""


def _normalize_list(value):
    if value is None:
        return []
    if isinstance(value, str):
        return [value.strip()] if value.strip() else []
    return [str(item).strip() for item in value if str(item).strip()]


class RequiredTermsEvaluator:
    def __init__(self, *, threshold=1, options=None, **_):
        opts = options or {}
        self._terms = _normalize_list(opts.get("terms"))
        self._any_of = _normalize_list(opts.get("any_of"))

    def __call__(self, *, response="", **_):
        if not self._terms and not self._any_of:
            return {"error": "INCONCLUSIVE: required_terms needs options.terms or options.any_of"}
        text = response or ""
        if not text.strip():
            return {"error": "INCONCLUSIVE: empty response"}

        lowered = text.lower()
        missing = [t for t in self._terms if t.lower() not in lowered]
        matched_any = [t for t in self._any_of if t.lower() in lowered]

        failures = []
        if missing:
            failures.append("missing required terms: " + ", ".join(missing))
        if self._any_of and not matched_any:
            failures.append("none of any_of matched: " + ", ".join(self._any_of))
        if failures:
            return {"score": 0, "reason": "Failed required_terms (" + "; ".join(failures) + ")."}

        parts = []
        if self._terms:
            parts.append("matched all required terms: " + ", ".join(self._terms))
        if matched_any:
            parts.append("matched any_of: " + matched_any[0])
        return {"score": 1, "reason": "Passed (" + "; ".join(parts) + ")."}
