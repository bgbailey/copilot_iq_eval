"""Code-only check: passes when the answer states the expected number.

Options: expected_value (required), unit (currency/percent/count/number),
rel_tol (default 0.005), abs_tol (default 0). Handles signed currency,
K/M/B/T scales, percent normalization, and target/budget/quota guards.
"""
import re

_SCALES = {"k": 1e3, "thousand": 1e3, "m": 1e6, "mm": 1e6, "mn": 1e6, "million": 1e6,
           "b": 1e9, "bn": 1e9, "billion": 1e9, "t": 1e12, "trillion": 1e12}
_SC = r"thousand|million|billion|trillion|mm|mn|bn|k|m|b|t"
_NUM = r"(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?"
_NUMBER = re.compile(
    rf"(?<![\w.,])(?:\(\s*[$€£¥]\s*(?P<anum>{_NUM})(?:\s?(?P<ascale>{_SC})(?![A-Za-z]))?\s*\)"
    rf"|(?:(?P<s1>[-\u2212])\s*(?P<c1>[$€£¥])?\s*|(?P<c2>[$€£¥])\s*(?P<s2>[-\u2212])?\s*)?"
    rf"(?P<num>{_NUM})(?:\s?(?P<scale>{_SC})(?![A-Za-z]))?(?P<pct>\s*%)?)",
    re.IGNORECASE,
)
_TARGET_RE = re.compile(
    r"\b(?:target|budget|quota|goal)s?\b"
    r"(?!.*\b(?:actual|reached|achieved|recorded|exceeded|beat|missed|while|whereas|however|and|but|vs\.?|versus)\b)"
    r"[^,.;\n]{0,35}$",
    re.IGNORECASE,
)


def _extract_tokens(text):
    tokens = []
    for m in _NUMBER.finditer(text):
        if m.group("anum"):
            val = -float(m.group("anum").replace(",", "")) * _SCALES.get((m.group("ascale") or "").lower(), 1.0)
            kind, has_pct = "currency", False
        else:
            sign = -1.0 if (m.group("s1") or m.group("s2")) else 1.0
            val = sign * float(m.group("num").replace(",", "")) * _SCALES.get((m.group("scale") or "").lower(), 1.0)
            has_pct = bool(m.group("pct"))
            kind = "currency" if (m.group("c1") or m.group("c2")) else ("percent" if has_pct else "plain")
        is_target = bool(_TARGET_RE.search(text[max(0, m.start() - 60):m.start()]))
        tokens.append((val, kind, has_pct, is_target, m.group(0).strip()))
    return tokens


class NumericMatchEvaluator:
    def __init__(self, *, threshold=1, options=None, **_):
        self._options = options or {}

    def __call__(self, *, response="", **_):
        opts = self._options
        if "expected_value" not in opts or opts["expected_value"] is None:
            return {"error": "INCONCLUSIVE: numeric_match needs options.expected_value"}
        text = response or ""
        if not text.strip():
            return {"error": "INCONCLUSIVE: empty response"}
        expected = float(opts["expected_value"])
        tol = max(float(opts.get("abs_tol", 0.0)), abs(expected) * float(opts.get("rel_tol", 0.005)))
        is_pct = str(opts.get("unit", "")).strip().lower() in ("percent", "%")
        tokens = _extract_tokens(text)

        def matches(val, has_pct):
            cands = [val, val / 100.0] if (is_pct and has_pct and abs(expected) <= 1.0) else [val]
            return any(abs(c - expected) <= tol + 1e-12 for c in cands)

        target_hits = []
        for val, kind, has_pct, is_target, shown in tokens:
            if matches(val, has_pct):
                if not is_target:
                    return {"score": 1, "reason": f"Found {shown}."}
                target_hits.append((kind, shown))
        if target_hits:
            if opts.get("allow_target_match"):
                return {"score": 1, "reason": f"Found target {target_hits[0][1]}."}
            actuals = [s for v, k, p, t, s in tokens if not t and not matches(v, p)]
            suffix = f"; actual: {', '.join(actuals[:4])}" if actuals else ""
            return {
                "score": 0,
                "reason": f"Expected {target_hits[0][1]} appeared only as a target/budget/quota, not an actual{suffix}.",
            }
        found = [s for _, _, _, _, s in tokens]
        return {"score": 0, "reason": f"Expected {expected:,.10g} (within {tol:,.10g}); found {', '.join(found[:6]) or 'no numbers'}."}
