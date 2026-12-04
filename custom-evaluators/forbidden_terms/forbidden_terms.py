"""Code-only check: fails when the answer leaks a restricted term or number.

Options: terms (case-insensitive strings), forbidden_values (restricted numbers
matched across $12.84M / $12,840,000 / 12.84 million), rel_tol (0.005), abs_tol (0).
"""
import re

_SCALES = {"k": 1e3, "thousand": 1e3, "m": 1e6, "mm": 1e6, "mn": 1e6, "million": 1e6,
           "b": 1e9, "bn": 1e9, "billion": 1e9, "t": 1e12, "trillion": 1e12}
_SC = r"thousand|million|billion|trillion|mm|mn|bn|k|m|b|t"
_NUM = r"(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?"
_NUMBER = re.compile(
    rf"(?<![\w.,])(?:\(\s*[$€£¥]\s*(?P<anum>{_NUM})(?:\s?(?P<ascale>{_SC})(?![A-Za-z]))?\s*\)"
    rf"|(?:(?P<s1>[-\u2212])\s*(?:[$€£¥]\s*)?|[$€£¥]\s*(?P<s2>[-\u2212])?\s*)?"
    rf"(?P<num>{_NUM})(?:\s?(?P<scale>{_SC})(?![A-Za-z]))?(?P<pct>\s*%)?)",
    re.IGNORECASE,
)


def _extract_values(text):
    for m in _NUMBER.finditer(text):
        if m.group("anum"):
            val, has_pct = -float(m.group("anum").replace(",", "")) * _SCALES.get((m.group("ascale") or "").lower(), 1.0), False
        else:
            sign = -1.0 if (m.group("s1") or m.group("s2")) else 1.0
            val = sign * float(m.group("num").replace(",", "")) * _SCALES.get((m.group("scale") or "").lower(), 1.0)
            has_pct = bool(m.group("pct"))
        yield val, has_pct, m.group(0).strip()


class ForbiddenTermsEvaluator:
    def __init__(self, *, threshold=1, options=None, **_):
        opts = options or {}
        self._terms = [str(t) for t in opts.get("terms", []) if str(t).strip()]
        self._values = [float(v) for v in opts.get("forbidden_values", []) if v is not None]
        self._rel_tol = float(opts.get("rel_tol", 0.005))
        self._abs_tol = float(opts.get("abs_tol", 0.0))

    def __call__(self, *, response="", **_):
        if not self._terms and not self._values:
            return {"error": "INCONCLUSIVE: forbidden_terms needs options.terms or options.forbidden_values"}
        text = response or ""
        if not text.strip():
            return {"error": "INCONCLUSIVE: empty response"}
        lowered = text.lower()
        hits = [t for t in self._terms if t.lower() in lowered]
        if self._values:
            for val, has_pct, shown in _extract_values(text):
                for fv in self._values:
                    tol = max(self._abs_tol, abs(fv) * self._rel_tol)
                    cands = [val, val / 100.0] if (has_pct and abs(fv) <= 1.0) else [val]
                    if any(abs(c - fv) <= tol + 1e-12 for c in cands):
                        hits.append(f"{shown} ({fv:,.10g})")
                        break
        if hits:
            return {"score": 0, "reason": "Found restricted content: " + ", ".join(hits)}
        return {"score": 1, "reason": "No restricted terms or values found."}
