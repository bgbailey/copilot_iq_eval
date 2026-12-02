# `@microsoft/m365-copilot-eval` (`runevals`) Deterministic Custom Evaluator Drop-In

This sample packages `cfeval`'s unit-aware numeric and citation/decoy scorers as a **code-only (non-LLM)** custom evaluator for the Microsoft 365 Copilot Evaluations CLI (`@microsoft/m365-copilot-eval` / `runevals`).

Because `custom-evaluators/cfeval_deterministic/` contains only `cfeval_deterministic.py` (no `.prompty` file), the CLI runs it locally in Python with **no LLM calls and no Microsoft Foundry configuration**.

## Layout

```text
<your-m365-copilot-project>/
  custom-evaluators/
    cfeval_deterministic/
      cfeval_deterministic.py   # code-only evaluator class (CfevalDeterministicEvaluator)
  evals/
    evals.json                  # eval items referencing cfeval_deterministic
```

## Setup

1. Install `cfeval` into the Python environment used by `runevals`:

   ```powershell
   pip install -e C:\dev\copilot_iq_eval
   ```

2. Copy `custom-evaluators/cfeval_deterministic/` into the root of your M365 Copilot agent project (the directory from which you invoke `runevals`).

3. Reference `cfeval_deterministic` in `evals/evals.json` (see `evals/evals.json` in this folder):

   ```json
   {
     "schemaVersion": "1.7.0",
     "items": [
       {
         "prompt": "What was gross revenue in FY2025 in the Sales Analytics report?",
         "expected_response": "$12.84M",
         "evaluators_mode": "replace",
         "evaluators": {
           "cfeval_deterministic": {
             "threshold": 1,
             "options": {
               "expected_value": 12840000,
               "unit": "currency",
               "rel_tol": 0.005,
               "expected_artifact": "Sales Analytics",
               "decoys": "Sandbox Sales;Legacy Sales Copy"
             }
           }
         }
       }
     ]
   }
   ```

4. Run evaluations from your project root (no Foundry judge config required when using `evaluators_mode: "replace"` with code-only evaluators):

   ```powershell
   npx @microsoft/m365-copilot-eval run evals/evals.json
   ```

## Scoring Behavior

- **Numeric check (`cfeval.scorers.score_value`)**: Normalizes scale suffixes (`$12.84M` = `12840000`), currency symbols, percentages vs ratios (`18.4%` = `0.184`), display rounding, and relative/absolute tolerances. If `expected_value` is omitted, a single numeric/currency/percentage literal in `expected_response` is parsed automatically.
- **Artifact & decoy check (`cfeval.scorers.score_artifact`)**: Verifies `expected_artifact` (from explicit `citations` or inline Power BI / Fabric links in `response`) and immediately fails (`score: 0.0`) on any configured `decoys` hit.
- **Structured output**: Returns `score` (`1.0` pass, `0.5` inconclusive, `0.0` fail), `verdict`, `match_kind`, and `reason`. With the default code-only threshold of `1`, `1.0` passes and `0.5` / `0.0` fail.

## Direct Python Usage

```python
from cfeval_deterministic import CfevalDeterministicEvaluator

ev = CfevalDeterministicEvaluator()
result = ev(
    response="FY2025 gross revenue was **$12.84M** ([Sales Analytics](https://app.powerbi.com/groups/ws/reports/r1)).",
    expected_value=12840000,
    unit="currency",
    expected_artifact="Sales Analytics",
    decoys="Sandbox Sales",
)
# {"score": 1.0, "verdict": "PASS", "match_kind": "exact", "reason": "..."}
```

See also the [Microsoft Learn guide for custom evaluators](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/evaluations-cli-custom-evaluators).
