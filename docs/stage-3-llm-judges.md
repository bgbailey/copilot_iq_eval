# Stage 3 — 3-Tier Judge Progression (Without Azure/Foundry vs. With Azure/Foundry)

Stage 3 layers **LLM-as-judge quality signals** (`evaluators_mode: "extend"`) onto Stage 2's deterministic and telemetry checks, demonstrates what **each of the three evaluation tiers** unlocks without vs. with Azure / Microsoft Foundry, provides full cohort parity across `full_access` and `emea`, and enforces a CI-ready `--threshold 0.85` gate.

![One evaluation cycle, step by step](architecture/evaluation-loop.png)

## 1. 3-Tier Evaluation Progression Comparison

Teams can adopt evaluation incrementally — starting with **`$0` deterministic checks**, adding **zero-Azure GitHub Copilot LLM grading** on synthetic data, and graduating to **Azure / Microsoft Foundry** for custom `.prompty` rubrics, tenant RBAC, pinned judge deployments, and cloud evaluation governance:

| Tier | Judge CLI / Config | Azure / Foundry Needed? | Evaluators Active | Cost, Governance & Limits | Frozen EMEA Cohort Result (`samples/captured/`) |
|---|---|---|---|---|---|
| **Tier 1 · Deterministic & Telemetry** | `evaluators_mode: "replace"` (`prompts.<access>.json`) | **No** | `numeric_match`, `forbidden_terms`, `Citations`, `RetrievalQuery`, count-only `RetrievalResult`, `ToolCallSelection`, `ToolCallExecution` | **`$0` LLM judge cost**; deterministic CI speed; misses prose hallucinations & incomplete framing | **`13/14` pass (`92.9%`)** — Catches **`Q02`** (`$12.84M` RLS leak + `Sales Sandbox` decoy); misses `Q11` & `Q07` |
| **Tier 2 · GitHub Copilot Judge** | `--judge-backend github-copilot` (`gh auth login`, optional `GITHUB_COPILOT_JUDGE_MODEL`) | **No** | Tier 1 + built-in `Relevance`, `Coherence`, `Similarity`, `Groundedness` (`threshold: 3`), `LLMRubric`, and `RetrievalResult` extract entailment | Zero Azure setup; synthetic / non-regulated dev trials; model defaults to `auto`; no Foundry cloud run history | **`12/14` pass (`85.7%`)** — Catches **`Q02` + `Q11`** (`10.0%` vs. `5.0%` `FIN-GOV-204` policy hallucination); passes terse `Q07` |
| **Tier 3 · Azure / Microsoft Foundry** | `--judge-backend azure` (`AZURE_AI_PROJECT_ENDPOINT`, `AZURE_AI_OPENAI_ENDPOINT`, `AZURE_AI_MODEL_NAME`) | **Yes** (Demo Azure subscription + Foundry project) | Tier 2 + stricter `Groundedness` (`threshold: 4`) + custom `.prompty` **`answer_completeness`** (`threshold: 4`) | Tenant Entra RBAC (`az login`) & Azure data boundary; pinned deployment (`gpt-5-mini`); Foundry cloud evaluation runs | **`11/14` pass (`78.6%`, fails `0.85` gate)** — Catches **`Q02` + `Q11` + `Q07`** (bare `"$1,548,504 [1]"` missing measure, `FY2025` period, and `EMEA` scope) |

## 2. Configure Azure / Microsoft Foundry (Tier 3)

1. In your **demo Azure subscription**, create or reuse a **Microsoft Foundry** project with a pinned **GPT-5 series** deployment (such as `gpt-5-mini`).
2. Assign your signed-in workstation account the **Azure AI Developer** (or **Azure AI User**) RBAC role on the Foundry project and sign in:

   ```powershell
   az login
   ```

3. Populate gitignored `env/.env.dev` from [`env/.env.dev.example`](../env/.env.dev.example) (`--env dev` in CLI v2 loads `env/.env.dev` + optional `env/.env.local.user`; **never commit** `env/.env.dev` or `.env.*.user`):

   ```dotenv
   # Built-in LLM evaluators (Relevance, Coherence, Similarity, Groundedness) + Foundry cloud runs
   AZURE_AI_PROJECT_ENDPOINT="https://<foundry-account>.services.ai.azure.com/api/projects/<project>"
   AZURE_AI_MODEL_NAME="gpt-5-mini"

   # Required on --judge-backend azure for custom .prompty evaluators (answer_completeness),
   # LLMRubric, and RetrievalResult extract entailment
   AZURE_AI_OPENAI_ENDPOINT="https://<openai-resource>.openai.azure.com/"
   AZURE_AI_API_VERSION="2024-12-01-preview"
   ```

> **Custom `.prompty` note (`answer_completeness`):** [`custom-evaluators/answer_completeness/answer_completeness.py`](../custom-evaluators/answer_completeness/answer_completeness.py) supports CLI v2's `judge` injection (`ConstructorKind.PORTABLE`) while preserving CLI v1 `model_config` compatibility. When running with `wiqd agent eval --judge-backend azure`, configure both the Foundry project variables and the Azure OpenAI endpoint variables above so built-in evaluators, `LLMRubric`, `RetrievalResult` extract entailment, and [`answer_completeness.prompty`](../custom-evaluators/answer_completeness/answer_completeness.prompty) all execute cleanly.

## 3. Full `full_access` + `emea` Judged Parity & `context`-Backed `Groundedness`

In Milestone M7, both access levels have dedicated `schemaVersion: "2.1.0"` judged suites (emitted automatically by `nb_build_datasets` in Stage 4):

- [`evals/prompts.full_access.judged.json`](../evals/prompts.full_access.judged.json) — 14 judged PRA items for `tester.full@contoso.com` (also mirrored in [`evals/prompts.judged.json`](../evals/prompts.judged.json)).
- [`evals/prompts.emea.judged.json`](../evals/prompts.emea.judged.json) — 14 judged PRA items for `tester.emea@contoso.com`.

When `USE_JUDGED_DATASET = True` in [`notebooks/run_eval.ipynb`](../notebooks/run_eval.ipynb), the runner resolves `prompts.<access>.judged.json` per account and refuses to run `full_access` ground truth against restricted users.

### CLI v2 (`2.1.0`) `Groundedness` Evidence Upgrade

In `@microsoft/m365-copilot-eval@2.0.0-preview2` (`schemaVersion: "2.1.0"`), built-in **`Groundedness` evaluates `response` against nonblank `items[].context`**, falling back to `expected_response` only when `context` is omitted or blank:

```python
grounding_context = item_context if item_context and item_context.strip() else expected_response
```

Every row in [`evals/golden_questions.csv`](../evals/golden_questions.csv) and `evals/prompts.*.judged.json` populates verified `context` facts (certified semantic model values + exact SharePoint policy clauses) alongside `expected_response`.

### What Each Stage 3 Grader Proves

| Grader | Type | What It Checks |
|---|---|---|
| `numeric_match` & `forbidden_terms` | Local Python (`custom-evaluators/`) | Exact/tolerant KPI numbers and absence of restricted strings/values (`$0` cost). |
| `Citations`, `RetrievalQuery`, `ToolCall*` | Built-in CLI v2 telemetry | Citation counts (`mixed`), SharePoint query terms, and `AskPowerBI` HTTP `2xx` execution. |
| `RetrievalResult` (`expected_items`) | Built-in CLI v2 + LLM entailment | Verifies `OneDriveAndSharePoint` hit count **and** checks `retrievalExtract_contains` against `FIN-GOV-204` / `DISC-TIER-2` policy text (`Q11`–`Q13`). |
| `Relevance`, `Coherence`, `Similarity` | Built-in LLM (`default_evaluators`) | Prompt alignment, prose clarity, and semantic similarity against `expected_response`. |
| `Groundedness` (`threshold: 4` in Tier 3) | Built-in LLM | Claim-by-claim support against verified `items[].context` (catches `Q11`'s `10%` vs. `5%` policy hallucination). |
| `LLMRubric` (`threshold: 0.8` / `1.0`) | Built-in weighted assertion rubric | Scores multi-part PRA assertions (`perceive` / `reason` / `act`) on Cross-IQ (`Q12`, `Q13`, `threshold: 0.8`) and restraint (`Q14`, `threshold: 1.0`) items. |
| `answer_completeness` (`threshold: 4`) | Custom `.prompty` (`custom-evaluators/answer_completeness/`) | Requires every KPI answer to state the **measure name**, **fiscal period**, **authorized scope**, and **exact figure with unit** (catches terse `Q07`). |

## 4. Run Live Judged Evaluations (`--threshold 0.85`)

```powershell
$env:M365_COPILOT_EVAL_PATH = "$HOME\.wiqd\eval-versions\2.0.0-preview2\node_modules\.bin\runevals.cmd"

# FullAccess judged suite (Tier 3 Azure / Microsoft Foundry + 85% gate)
wiqd agent eval --path . --agent-id "T_CONTOSO_COMMERCIAL_INSIGHTS" -c evals/prompts.full_access.judged.json `
  --env dev --account tester.full@contoso.com --judge-backend azure --threshold 0.85 `
  -o .evals/run-002/full_access-r1.json

# EMEA RLS judged suite (Tier 3 Azure / Microsoft Foundry + 85% gate)
wiqd agent eval --path . --agent-id "T_CONTOSO_COMMERCIAL_INSIGHTS" -c evals/prompts.emea.judged.json `
  --env dev --account tester.emea@contoso.com --judge-backend azure --threshold 0.85 `
  -o .evals/run-002/emea-r1.json
```

`--threshold 0.85` computes **`passed_items / total_items >= 0.85`**, preserving `pass`, `fail`, `partial`, and `error` item states (`0` = gate passed; `1` = gate failed).

## 5. Offline 3-Tier Comparison Demo (`runevals --evaluate-only` on `samples/captured/`)

[`samples/captured/`](../samples/captured/) ships **the exact same 14 captured EMEA responses and A2A `diagnostics`** configured for each tier so you can compare Tier 1, Tier 2, and Tier 3 in minutes with **`0` Copilot credits** and **no Microsoft 365 test-account sign-in**:

```powershell
# 1. Tier 1 — $0 Deterministic & Telemetry only (13/14 pass: catches Q02; misses Q11 & Q07;
#    pass --judge-backend github-copilot so standalone runevals skips startup Azure OpenAI env validation)
npx -y --package @microsoft/m365-copilot-eval@2.0.0-preview2 runevals `
  --evaluate-only samples/captured/emea-captured-tier1-deterministic.json `
  --judge-backend github-copilot `
  --output .evals/captured-tier1.html

# 2. Tier 2 — GitHub Copilot judge, no Azure setup (12/14 pass: catches Q02 + Q11 policy hallucination)
npx -y --package @microsoft/m365-copilot-eval@2.0.0-preview2 runevals `
  --evaluate-only samples/captured/emea-captured-tier2-copilot.json `
  --judge-backend github-copilot `
  --output .evals/captured-tier2.html

# 3. Tier 3 — Azure / Microsoft Foundry + .prompty answer_completeness (11/14 pass: catches Q02 + Q11 + Q07)
npx -y --package @microsoft/m365-copilot-eval@2.0.0-preview2 runevals `
  --evaluate-only samples/captured/emea-captured-tier3-foundry.json `
  --judge-backend azure --env dev `
  --output .evals/captured-tier3.html
```

> **CLI v2 flag note:** In `@microsoft/m365-copilot-eval@2.0.0-preview2`, `--evaluate-only <file>` takes the captured file path directly (do **not** combine `--evaluate-only` with `--prompts-file` or `--m365-agent-id`). The Rayfin scorecard's `Runs` tab ([Stage 4](stage-4-fabric-loop.md)) also renders this exact 3-tier frozen-cohort comparison side by side.

**Previous:** [Stage 2 — Correct Answers](stage-2-correct-answers.md) · **Next:** [Stage 4 — Fabric Loop](stage-4-fabric-loop.md)
