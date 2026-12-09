"""Code-only check: passes when required terms, refusal phrases, or policy rules match.

Options:
  terms: list of strings that MUST all appear (case-insensitive, boundary-aware) in `response`.
  any_of: optional list of strings where at least one MUST appear (boundary-aware).
  policy: optional dict for structured policy checks without brittle substring matches:
    - action: e.g. "escalate" (requires affirmative escalation; rejects negation)
    - destination: exact email/destination token (rejects negated routing)
    - threshold: {"value": 5.0, "unit": "percent", "comparator": "gt", "required": true}
    - deadline: {"value": 2, "unit": "business_days"}
"""
import re

_NUMBER_WORDS = {
    "zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5,
    "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
    "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15,
    "sixteen": 16, "seventeen": 17, "eighteen": 18, "nineteen": 19, "twenty": 20,
    "thirty": 30,
}
_WORD_ALT = "|".join(sorted(_NUMBER_WORDS.keys(), key=len, reverse=True))
_QTY_RE = rf"(?:(?<![\d.,])(?P<num>\d+(?:\.\d+)?)(?![\d.,])|\b(?P<word>{_WORD_ALT})\b)"
_BUSINESS_DAY_RE = re.compile(rf"{_QTY_RE}\s+business\s+days?\b", re.IGNORECASE)
_BUSINESS_DAY_RANGE_RE = re.compile(
    rf"(?:(?<![\d.,])\d+(?![\d.,])|\b(?:{_WORD_ALT})\b)\s*(?:-|–|—|\bto\b|\bor\b)\s*"
    rf"(?:(?<![\d.,])\d+(?![\d.,])|\b(?:{_WORD_ALT})\b)\s+business\s+days?\b",
    re.IGNORECASE,
)
_BETWEEN_BD_RE = re.compile(
    rf"\bbetween\s+(?:(?<![\d.,])\d+(?![\d.,])|\b(?:{_WORD_ALT})\b)\s+and\s+"
    rf"(?:(?<![\d.,])\d+(?![\d.,])|\b(?:{_WORD_ALT})\b)\s+business\s+days?\b",
    re.IGNORECASE,
)
_PCT_RE = re.compile(
    rf"(?:(?<![\d.,])(?P<pnum>\d+(?:\.\d+)?)\s*(?:%|percent\b)|\b(?P<pword>{_WORD_ALT})\s*(?:%|percent\b))",
    re.IGNORECASE,
)
_ESCALATE_AFFIRM_RE = re.compile(r"\bescalat(?:e|ed|es|ing|ion)\b", re.IGNORECASE)
_ESCALATE_NEG_RE = re.compile(
    r"\b(?:do\s+not|don't|does\s+not|doesn't|need\s+not|no\s+need\s+to|not\s+required\s+to|"
    r"never|without|no)\s+(?:mandatory\s+|formal\s+|require\s+|trigger\s+|need\s+)?escalat(?:e|ing|ion)\b",
    re.IGNORECASE,
)
_GT_BEFORE_RE = re.compile(
    r"(?:\b(?:over|above|exceed(?:s|ed|ing)?|greater\s+than|more\s+than|higher\s+than|beyond|in\s+excess\s+of)\b|(?<![<>=])>)(?!\s*=)",
    re.IGNORECASE,
)
_INCLUSIVE_OR_WRONG_BEFORE_RE = re.compile(
    r"(?:\b(?:at\s+least|minimum\s+of|at\s+or\s+above|equal\s+to\s+or\s+greater(?:\s+than)?|"
    r"under|below|less\s+than|at\s+most|up\s+to)\b|>=|<=|≥|≤)",
    re.IGNORECASE,
)
_INCLUSIVE_AFTER_RE = re.compile(
    r"^\s*(?:or\s+(?:more|higher|greater|above|less|lower|below)|and\s+(?:above|over|up|higher)|\+)",
    re.IGNORECASE,
)
_CONTRAST_NEG_BEFORE_RE = re.compile(
    r"(?:\b(?:not|rather\s+than|instead\s+of|versus|vs\.?)\s*)$",
    re.IGNORECASE,
)


def _normalize_list(value):
    if value is None:
        return []
    if isinstance(value, str):
        return [value.strip()] if value.strip() else []
    return [str(item).strip() for item in value if str(item).strip()]


def _term_matches(term, text):
    """Boundary-aware case-insensitive match so '2 business days' never matches '12 business days'."""
    escaped = re.escape(term)
    if "@" in term:
        pat = rf"(?<![A-Za-z0-9._%+-]){escaped}(?![A-Za-z0-9-])(?!\.[A-Za-z0-9])"
    else:
        if term[0].isdigit():
            left = r"(?<![\d.,])"
        elif term[0].isalnum():
            left = r"(?<![A-Za-z0-9_])"
        else:
            left = ""
        if term[-1].isdigit():
            right = r"(?!\d)"
        elif term[-1].isalnum():
            right = r"(?![A-Za-z0-9_])"
        else:
            right = ""
        pat = f"{left}{escaped}{right}"
    return bool(re.search(pat, text, re.IGNORECASE))


def _parse_qty(match, num_group="num", word_group="word"):
    if match.group(num_group) is not None:
        return float(match.group(num_group))
    return float(_NUMBER_WORDS[match.group(word_group).lower()])


def _check_policy(text, policy):
    failures = []
    matched = []

    action = str(policy.get("action") or "").strip().lower()
    if action == "escalate":
        if _ESCALATE_NEG_RE.search(text):
            failures.append("negated escalation action")
        elif not _ESCALATE_AFFIRM_RE.search(text):
            failures.append("missing affirmative escalation action")
        else:
            matched.append("action:escalate")

    destination = str(policy.get("destination") or "").strip()
    if destination:
        if not _term_matches(destination, text):
            failures.append(f"missing destination {destination}")
        else:
            neg_dest = re.compile(
                rf"\b(?:do\s+not|don't|never|no\s+need\s+to|not)\s+(?:send|email|route|escalate|notify|copy)\b"
                rf"[^.!?\n]{{0,45}}{re.escape(destination)}",
                re.IGNORECASE,
            )
            if neg_dest.search(text):
                failures.append(f"negated destination {destination}")
            else:
                matched.append(f"destination:{destination}")

    threshold = policy.get("threshold")
    if isinstance(threshold, dict) and threshold.get("value") is not None:
        exp_val = float(threshold["value"])
        comp = str(threshold.get("comparator") or "gt").strip().lower()
        req = bool(threshold.get("required", True))
        valid_gt = False
        bad_comp = False
        for m in _PCT_RE.finditer(text):
            val = _parse_qty(m, "pnum", "pword")
            if abs(val - exp_val) > 1e-6:
                continue
            before = text[max(0, m.start() - 40):m.start()]
            after = text[m.end():min(len(text), m.end() + 24)]
            if comp == "gt":
                if _INCLUSIVE_OR_WRONG_BEFORE_RE.search(before) or _INCLUSIVE_AFTER_RE.search(after):
                    bad_comp = True
                elif _GT_BEFORE_RE.search(before):
                    valid_gt = True
        if bad_comp:
            failures.append(f"threshold comparator must be strictly > {exp_val:g}% (not inclusive/wrong)")
        elif valid_gt:
            matched.append(f"threshold:>{exp_val:g}%")
        elif req:
            failures.append(f"missing strictly-greater threshold > {exp_val:g}%")

    deadline = policy.get("deadline")
    if isinstance(deadline, dict) and deadline.get("value") is not None:
        exp_days = float(deadline["value"])
        unit = str(deadline.get("unit") or "business_days").strip().lower()
        if unit == "business_days":
            if _BUSINESS_DAY_RANGE_RE.search(text) or _BETWEEN_BD_RE.search(text):
                failures.append(f"ambiguous deadline range (expected exactly {int(exp_days)} business days)")
            else:
                applicable_vals = []
                for m in _BUSINESS_DAY_RE.finditer(text):
                    before = text[max(0, m.start() - 20):m.start()]
                    if _CONTRAST_NEG_BEFORE_RE.search(before):
                        continue
                    applicable_vals.append(_parse_qty(m))
                if not applicable_vals:
                    failures.append(f"missing deadline ({int(exp_days)} business days)")
                elif any(abs(v - exp_days) > 1e-6 for v in applicable_vals):
                    shown = ", ".join(f"{v:g}" for v in applicable_vals)
                    failures.append(
                        f"wrong or contradictory business-day deadline ({shown}; expected {int(exp_days)})"
                    )
                else:
                    matched.append(f"deadline:{int(exp_days)}_business_days")

    return matched, failures


class RequiredTermsEvaluator:
    def __init__(self, *, threshold=1, options=None, **_):
        opts = options or {}
        self._terms = _normalize_list(opts.get("terms"))
        self._any_of = _normalize_list(opts.get("any_of"))
        self._policy = opts.get("policy") if isinstance(opts.get("policy"), dict) else None

    def __call__(self, *, response="", **_):
        if not self._terms and not self._any_of and not self._policy:
            return {"error": "INCONCLUSIVE: required_terms needs options.terms, options.any_of, or options.policy"}
        text = response or ""
        if not text.strip():
            return {"error": "INCONCLUSIVE: empty response"}

        missing = [t for t in self._terms if not _term_matches(t, text)]
        matched_any = [t for t in self._any_of if _term_matches(t, text)]

        failures = []
        if missing:
            failures.append("missing required terms: " + ", ".join(missing))
        if self._any_of and not matched_any:
            failures.append("none of any_of matched: " + ", ".join(self._any_of))

        policy_matched = []
        if self._policy:
            policy_matched, policy_failures = _check_policy(text, self._policy)
            failures.extend(policy_failures)

        if failures:
            return {"score": 0, "reason": "Failed required_terms (" + "; ".join(failures) + ")."}

        parts = []
        if self._terms:
            parts.append("matched all required terms: " + ", ".join(self._terms))
        if matched_any:
            parts.append("matched any_of: " + matched_any[0])
        if policy_matched:
            parts.append("matched policy: " + ", ".join(policy_matched))
        return {"score": 1, "reason": "Passed (" + "; ".join(parts) + ")."}
