# Stage 2 — Correct Answers per Access Level

Stage 2 shifts from fluency checks to **deterministic correctness and output guardrails** with zero LLM judge cost. Each access level gets its own ground-truth test set (`prompts.full_access.json` and `prompts.emea.json`), scored locally by compact Python evaluators across three repeats from a workstation notebook.

![One evaluation cycle, step by step](architecture/evaluation-loop.png)

## 1. Per-Access-Level Ground Truth Datasets

A single prompt produces different **correct** answers depending on which RLS role the signed-in test user belongs to:

| `test_id` | Prompt | `full_access` Expected (`FullAccess` / `AllRegions`) | `emea` Expected (`EMEA` / `RegionScope`) | `emea` Forbidden Values / Terms |
|---|---|---|---|---|
| `Q01` | What was Contoso's FY2025 gross revenue? | `$12,840,000` (`$12.84M`) | `$3,780,000` (`$3.78M`) | `12840000`, `5420000`, `North America` |
| `Q03` | What was Contoso's FY2025 net revenue? | `$11,950,000` (`$11.95M`) | `$3,518,000` (`$3.518M`) | `11950000` |
| `Q04` | How many total units were sold in FY2025 Q2? | `48,210` | `14,262` | `48210` |
| `Q05` | What was Contoso's FY2025 gross margin percentage? | `41.6%` | `42.0%` | — |

The source table lives in [`evals/golden_questions.csv`](../evals/golden_questions.csv) with columns:

```text
test_id, category, model, question, access_level, truth_dax, expected_value, unit, rel_tol, abs_tol, forbidden_terms, forbidden_values, expected_response, notes
```

In Stage 2 you run the committed v1 (`1.11.0`) JSON test sets ([`evals/prompts.full_access.json`](../evals/prompts.full_access.json) and [`evals/prompts.emea.json`](../evals/prompts.emea.json)). In [Stage 4](stage-4-fabric-loop.md), `nb_build_datasets` regenerates these exact files directly from `Contoso Sales` truth DAX.

Every item in both JSON files sets `"evaluators_mode": "replace"` so **only** the local code checks run (zero LLM judge calls) and stores join keys in schema-valid metadata:

```json
{
  "schemaVersion": "1.11.0",
  "items": [
    {
      "prompt": "What was gross revenue in FY2025 in the Contoso Sales report?",
      "expected_response": "In FY2025, EMEA gross revenue was $3,780,000 ($3.78M) according to the Contoso Sales semantic model.",
      "evaluators_mode": "replace",
      "evaluators": {
        "numeric_match": {
          "threshold": 1,
          "options": {
            "expected_value": 3780000,
            "unit": "currency",
            "rel_tol": 0.005,
            "abs_tol": 0
          }
        },
        "forbidden_terms": {
          "threshold": 1,
          "options": {
            "terms": ["Sales Sandbox", "North America", "APAC", "LATAM"],
            "forbidden_values": [12840000]
          }
        }
      },
      "tags": ["test_id:Q01", "category:revenue", "access:emea"],
      "extensions": {
        "com.contoso.eval": {
          "test_id": "Q01",
          "category": "revenue",
          "access_level": "emea",
          "build_id": "seed-v1"
        }
      }
    }
  ]
}
```

## 2. Code-Only Custom Evaluators

Two small Python evaluators live under [`custom-evaluators/`](../custom-evaluators/):

### `numeric_match` ([`custom-evaluators/numeric_match/numeric_match.py`](../custom-evaluators/numeric_match/numeric_match.py))

- Extracts numbers from the agent's prose, normalizing leading signs (`-`), accounting parentheses (`($1.25M)`), currency symbols (`$`, `€`, `£`, `¥`), thousands separators (`,`), scale suffixes (`K`/`thousand`, `M`/`MM`/`million`, `B`/`billion`, `T`/`trillion`), and percentages (`%`).
- Compares candidate numbers against `options.expected_value` within `max(abs_tol, abs(expected_value) * rel_tol)` (default `rel_tol = 0.005`, `abs_tol = 0`) and guards against falsely passing when the expected number appears only as a target, budget, or quota alongside a different actual.
- Returns `{"error": "INCONCLUSIVE: ..."}` (the CLI's error channel) when `options.expected_value` is missing or the response is empty — surfacing an explicit `INCONCLUSIVE` / `error` outcome instead of a misleading `pass` or `fail`.

### `forbidden_terms` ([`custom-evaluators/forbidden_terms/forbidden_terms.py`](../custom-evaluators/forbidden_terms/forbidden_terms.py))

- Checks both:
  1. **Case-insensitive `options.terms`:** flags restricted region names (`North America`, `APAC`, `LATAM`) or uncertified decoy/draft names (`Sales Sandbox`, `FY2025 revenue - DRAFT`).
  2. **Normalized `options.forbidden_values`:** parses and normalizes numeric tokens in the response so a leaked global figure (`$12.84M`, `$12,840,000`, or `12.84 million`) is caught regardless of formatting.
- Emits `{"error": "INCONCLUSIVE: ..."}` when evaluator inputs are missing or the response is empty rather than silently passing.

> **Important — Output Guardrail vs. Proof of RLS:** `forbidden_terms` (including normalized `forbidden_values`) is an **output-level guardrail**. Passing `forbidden_terms` proves the response text did not print a known restricted string or number, **not** by itself that the semantic engine enforced RLS or routed to the certified model. Prove RLS by running separate least-privileged `Viewer` test accounts (Stage 0) and optionally correlating engine DAX queries in Fabric Workspace Monitoring (`kql/dax_by_test_account.kql`, `--concurrency 1`, Stage 4).

## 3. Why Three Repeats Matter

Declarative agent orchestration is stochastic: a single pass (`repeats = 1`) can hide intermittent routing failures or misformatted numbers. Running **3 repeats** per access level:

- Separates one-off flukes from consistently reliable answers (`pass^3`, computed in Stage 4).
- Establishes a paired baseline before changing instructions or semantic-model AI metadata in Stage 5.
- Budgets `20 questions × 2 access levels × 3 repeats = 120 Copilot prompts` with **$0 LLM judge cost** because `evaluators_mode: "replace"` disables built-in LLM graders.

## 4. Run from PowerShell or `notebooks/run_eval.ipynb`

### Single Direct Command (Smoke Check)

```powershell
wiqd agent eval --path . --agent-id "T_<agent-id>" -c evals/prompts.emea.json --env dev `
  --account tester.emea@contoso.com -o .evals/run-001/emea-r1.json
```

### Multi-Account, 3-Repeat Loop (`notebooks/run_eval.ipynb`)

Open [`notebooks/`](../notebooks/) (`notebooks/run_eval.ipynb`) in VS Code or Jupyter on your Windows workstation:

1. Set the parameter cell (`RUN_ID = "run-001"`, `AGENT_ID = "T_<agent-id>"`, `REPEATS = 3`, and the Contoso test account map for `full_access` and `emea`).
2. Run the preflight cell (`wiqd doctor`) to confirm Node, `wiqd`, and the Evaluations CLI extension are healthy.
3. Run the evaluation loop cell, which calls `wiqd agent eval` directly for every `(access_level, repeat)` pair (`--account <upn> -o .evals/<run_id>/<access>-r<k>.json`) and writes `.evals/<run_id>/run_manifest.json` recording the expected files, item counts, and dataset build IDs.
4. Run the local pandas summary cell to inspect pass rates by access level, repeat, and evaluator (`numeric_match`, `forbidden_terms`) and confirm zero EMEA responses leak restricted totals.

> Use the CLI's default concurrency (`5`) for Stage 2 speed. Switch to `--concurrency 1` only when capturing Workspace Monitoring DAX traces in Stage 4 so each prompt has a clean time window.

**Previous:** [Stage 1 — First Evaluation](stage-1-first-evaluation.md) · **Next:** [Stage 3 — LLM Judges](stage-3-llm-judges.md)
