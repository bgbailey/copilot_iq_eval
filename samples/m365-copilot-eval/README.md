# `@microsoft/m365-copilot-eval` (`runevals`) Deterministic Custom Evaluator Drop-In

This sample packages `cfeval`'s unit-aware numeric, structured expectation, abstention, and inline-link/decoy scorers as a **self-contained, code-only (non-LLM)** custom evaluator for the Microsoft 365 Copilot Evaluations CLI (`@microsoft/m365-copilot-eval` / `runevals` and `wiqd agent eval`).

Because `custom-evaluators/cfeval_deterministic/` contains only pure-Python stdlib files (`cfeval_deterministic.py` and its sibling copy `cfeval_scorers.py`), the CLI runs it locally with **zero `pip install` steps, zero LLM calls, and no Microsoft Foundry configuration**.

## Layout

```text
<your-m365-copilot-project>/
  custom-evaluators/
    cfeval_deterministic/
      cfeval_deterministic.py   # code-only evaluator class (CfevalDeterministicEvaluator)
      cfeval_scorers.py         # bundled pure-stdlib copy of cfeval.scorers (no pip install needed)
  evals/
    evals.json                  # eval items referencing cfeval_deterministic
```

## Setup

### Option A: Export directly from a `cfeval` golden suite (recommended)

`cfeval golden export` generates per-persona Evaluations CLI datasets (`1.11.0`) and materializes both `cfeval_deterministic.py` and `cfeval_scorers.py` into `<project>/custom-evaluators/cfeval_deterministic/` automatically:

```powershell
cfeval golden export `
  --golden data/golden/contoso-smoke.yaml `
  --format m365-copilot-eval `
  --split-personas `
  --evaluator-dir custom-evaluators `
  --out evals/
```

### Option B: Copy this sample manually

Copy `custom-evaluators/cfeval_deterministic/` (both `cfeval_deterministic.py` and `cfeval_scorers.py`) into the root of your M365 Copilot agent project. No `pip install cfeval` is required inside the CLI's managed Python runtime because `cfeval_deterministic.py` loads its sibling `cfeval_scorers.py` directly via `importlib.util.spec_from_file_location`.

Reference `cfeval_deterministic` in `evals/evals.json` (see `evals/evals.json` in this folder):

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

## Running Evaluations

Always pass `--concurrency 1` (overriding the upstream default of `5`) when collecting per-prompt Fabric workspace monitoring telemetry, and pass `--account` explicitly for persona-scoped runs (replace `eval.finance@contoso.com` and the Contoso agent ID with your tenant's test account and deployed declarative agent ID):

### Via `wiqd agent eval` (recommended primary driver)

`wiqd agent eval` defaults to `--judge-backend github-copilot` so no Azure OpenAI / Foundry environment variables are needed:

```powershell
wiqd agent eval `
  --path . `
  --agent-id "T_contoso-sales.declarativeAgent" `
  -c evals/evals.finance_analyst.json `
  --account eval.finance@contoso.com `
  --concurrency 1 `
  --judge-backend github-copilot `
  --output results/finance_analyst-run1.json `
  --env dev
```

### Via pinned `@microsoft/m365-copilot-eval` (`runevals`)

Pass `--judge-backend github-copilot` explicitly so the standalone CLI does not require Azure judge environment variables:

```powershell
npx -y --package @microsoft/m365-copilot-eval@1.19.0 runevals `
  --prompts-file evals/evals.finance_analyst.json `
  --m365-agent-id "T_contoso-sales.declarativeAgent" `
  --account eval.finance@contoso.com `
  --judge-backend github-copilot `
  --concurrency 1 `
  --output results/finance_analyst-run1.json
```

## Scoring Behavior & Output Contract

- **CLI call contract**: `@microsoft/m365-copilot-eval` invokes `__call__(prompt, response, expected_response, context)` (it does not pass a separate `citations` argument). All scoring rules come from `options` (and optionally `expected_response`).
- **Numeric & structured expectations (`score_value`)**: Normalizes scale suffixes (`$12.84M` = `12840000`), currency symbols (`expected_currency`), percentages vs ratios (`18.4%` = `0.184`), display rounding (`display_aware`, `display_tol` / `max_display_rel`), relative/absolute tolerances (`rel_tol`, `abs_tol`), and rich `case_type` modes (`scalar`, `abstention`, `negative`, `refusal`, `ranked_list`, `set`, `table`, `record`, `direction`, `categorical`, `facts`, `citation_only`) via `expect`.
- **Inline link & decoy checks (`extract_artifacts` + `score_artifact`)**: Extracts inline Markdown and bare URLs directly from `response`. When inline links are present, `expected_artifact` / `aliases` are verified and any `decoys` hit fails immediately (`score: 0.0`). When `response` contains no inline links, full structured citation and Fabric DAX verification is deferred to `cfeval import`.
- **Strict output contract**:
  - **PASS**: `{"score": 1.0, "reason": "<explanation>"}`
  - **FAIL**: `{"score": 0.0, "reason": "<explanation>"}`
  - **INCONCLUSIVE**: `{"error": "INCONCLUSIVE: <explanation>"}` (prevents ambiguous or unconfigured cases from being coerced into a pass or fail)

## Direct Python Usage

```python
from cfeval_deterministic import CfevalDeterministicEvaluator

ev = CfevalDeterministicEvaluator(
    threshold=1,
    options={
        "expected_value": 12840000,
        "unit": "currency",
        "expected_artifact": "Sales Analytics",
        "decoys": "Sandbox Sales",
    },
)
result = ev(
    prompt="What was gross revenue in FY2025 in the Sales Analytics report?",
    response="FY2025 gross revenue was **$12.84M** ([Sales Analytics](https://app.powerbi.com/groups/ws/reports/r1)).",
    expected_response="$12.84M",
    context="",
)
# {"score": 1.0, "reason": "value: ...; artifact: expected artifact cited"}
```

See also the [Microsoft Learn guide for custom evaluators](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/evaluations-cli-custom-evaluators).
