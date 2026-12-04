# Reference — Commands, Schema, Tables, Costs, and Platform Status

Complete technical reference for the **Copilot × IQ Evaluation Accelerator** (`copilot_iq_eval`, Milestone M6). All facts and links were checked on **2026-12-03**.

![Evaluate a Copilot agent with Work IQ Dev Tools, orchestrated in Microsoft Fabric](architecture/architecture.png)

## 1. CLI Commands Reference

### Work IQ Dev Tools (`wiqd`) and Evaluations CLI (`runevals`)

```powershell
# Preflight environment check and managed Evaluations CLI version inspection
wiqd doctor
wiqd ext show microsoft.eval --json

# Stage 1 — Starter run (default Relevance & Coherence; GitHub Copilot trial judge)
wiqd agent eval --path . --agent-id "T_<agent-id>" -c evals/starter.json --env dev `
  --account tester.full@contoso.com -o .evals/stage1-full.html

# Stage 2 — Deterministic code-only checks (per access level and repeat; $0 judge cost)
wiqd agent eval --path . --agent-id "T_<agent-id>" -c evals/prompts.emea.json --env dev `
  --account tester.emea@contoso.com -o .evals/run-001/emea-r1.json

# Stage 2/4 — Sequential execution for clean Workspace Monitoring DAX trace windows
wiqd agent eval --path . --agent-id "T_<agent-id>" -c evals/prompts.emea.json --env dev `
  --account tester.emea@contoso.com --concurrency 1 -o .evals/run-001/emea-r1.json

# Stage 3 — Microsoft Foundry judge + 85% item pass-rate gate
wiqd agent eval --path . --agent-id "T_<agent-id>" -c evals/prompts.judged.json --env dev `
  --account tester.full@contoso.com --judge-backend azure --threshold 0.85 `
  -o .evals/run-002/full-r1.json

# Standalone Evaluations CLI alternative (live run)
npx -y --package @microsoft/m365-copilot-eval@latest runevals `
  --prompts-file evals/starter.json --m365-agent-id "T_<agent-id>" `
  --account tester.full@contoso.com --output .evals/stage1-full.html

# Standalone Evaluations CLI — Offline re-scoring of saved responses (no M365 sign-in or Copilot credits)
npx -y --package @microsoft/m365-copilot-eval@latest runevals --evaluate-only `
  --prompts-file .evals/run-002/full-r1.json --output .evals/run-002/full-r1-rescore.html

# Stage 5 (optional) — Production usage insights (reads M365_TITLE_ID from env/.env.dev; NO --agent-id flag)
wiqd auth login
wiqd agent monitor --path . --env dev --query "How often was this agent used last week?"
```

### Microsoft Fabric CLI (`fab`) and Fabric Apps (`rayfin`)

```powershell
# Authenticate Fabric CLI
fab auth login

# Pull latest validated datasets from eval_lh
fab cp "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/datasets/latest/prompts.full_access.json" evals/prompts.full_access.json
fab cp "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/datasets/latest/prompts.emea.json" evals/prompts.emea.json

# Push run JSON outputs and run_manifest.json to OneLake
fab cp .evals/run-001/emea-r1.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/emea-r1.json"
fab cp .evals/run-001/run_manifest.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/run_manifest.json"

# Trigger post-run analytics pipeline and dataset build notebook
fab job run "Contoso Eval.Workspace/pl_eval_after_run.DataPipeline" -P run_id:string=run-001
fab job run "Contoso Eval.Workspace/nb_build_datasets.Notebook"
fab job run-sch "Contoso Eval.Workspace/nb_build_datasets.Notebook"

# Build and deploy the GA Fabric Apps (Rayfin) scorecard
npm --prefix app run build
npx rayfin up
```

## 2. Dataset Schema v1 (`1.11.0`) Reference

`wiqd@1.2.0-alpha.20261125.1` pins `@microsoft/m365-copilot-eval@1.18.0` (schema `1.10.0`), while npm `latest` is `1.19.0` (schema `1.11.0`). **Both** enforce `additionalProperties: false` on `SingleTurnEvaluation`, rejecting top-level `testId` and `category`. Using `"schemaVersion": "1.11.0"` runs cleanly on both `1.18.0` and `1.19.0` with **zero `.bak` auto-migration rewrites**.

| Field Path | Required | Description |
|---|---|---|
| `schemaVersion` | Yes | Always `"1.11.0"`. |
| `default_evaluators` | Optional | Top-level evaluator map applied to all items unless overridden (for example, `Relevance`, `Coherence`, `Similarity` in [`evals/prompts.judged.json`](../evals/prompts.judged.json)). |
| `items[].prompt` | Yes | Natural-language user question sent to the deployed declarative agent. |
| `items[].expected_response` | Recommended | Ground-truth answer including verified facts (measure, figure, period, scope). Also used as the evidence input for built-in `Groundedness`. |
| `items[].tags` | Recommended | Array of string labels (for example, `["test_id:Q01", "category:revenue", "access:emea"]`), echoed verbatim to results JSON. |
| `items[].extensions["com.contoso.eval"]` | Recommended | Stable join-key object echoed verbatim to results JSON: `test_id`, `category`, `access_level`, `build_id`. |
| `items[].evaluators_mode` | Optional | `"replace"` (Stage 2: code-only checks, zero LLM judge calls) or `"extend"` (Stage 3: built-in LLM judges plus item-level checks). |
| `items[].evaluators` | Optional | Object keyed by evaluator name (`numeric_match`, `forbidden_terms`, `Groundedness`, `answer_completeness`) with `threshold` and `options` (`expected_value`, `unit`, `rel_tol`, `abs_tol`, `terms`, `forbidden_values`). |

### Statuses, Error Channel, and Threshold Semantics

- **Item `status`:** `pass`, `fail`, `partial`, or `error`.
- **`INCONCLUSIVE` signaling:** Custom Python evaluators return `{"error": "INCONCLUSIVE: <reason>"}` when inputs are malformed or unparseable, keeping `INCONCLUSIVE` distinct from pass/fail.
- **`--threshold <0..1>`:** Evaluated as **`passed_items / total_items`**. Only `pass` items count in the numerator; `partial` and `error` items are preserved cleanly.

## 3. Lakehouse (`eval_lh`) Delta Tables and `ReviewNote`

### OneLake Files Layout (`eval_lh`)

- `Files/golden/golden_questions.csv` — columns in [`evals/golden_questions.csv`](../evals/golden_questions.csv): `test_id, category, model, question, access_level, truth_dax, expected_value, unit, rel_tol, abs_tol, forbidden_terms, forbidden_values, expected_response, notes`.
- `Files/datasets/<build_id>/` — immutable build folder containing `prompts.<access_level>.json` and `manifest.json`.
- `Files/datasets/latest/` — atomically updated only after every truth DAX query passes validation.
- `Files/runs/<run_id>/` — raw CLI results (`<access_level>-r<k>.json`) plus `run_manifest.json`.

### Four Delta Tables (Exposed via SQL Analytics Endpoint)

| Table | Columns | Write Semantics |
|---|---|---|
| `eval_expected` | `build_id, test_id, access_level, truth_value, truth_dax, built_utc` | Written by `nb_build_datasets` after full truth-DAX validation. |
| `eval_runs` | `run_id, access_level, repeat, started_utc, agent_id, dataset, cli_version, judge_backend, judge_model, items, passed` | Written idempotently by `nb_after_run` via validated run-scoped `replaceWhere`. |
| `eval_items` | `run_id, access_level, repeat, test_id, category, prompt, expected_response, response, passed, error` | Preserves raw `pass`/`fail`/`partial`/`error` semantics; written via validated run-scoped `replaceWhere`. |
| `eval_scores` | `run_id, access_level, repeat, test_id, evaluator, score, threshold, result, reason` | Per-grader scores and reasons; written via validated run-scoped `replaceWhere`. |

After writing the Delta tables, `nb_after_run` refreshes the Lakehouse SQL analytics endpoint metadata so the Rayfin scorecard reflects the latest run immediately.

### Reviewer Write-Back Table (Rayfin App Managed SQL Database)

| Entity | Columns | Backing Service |
|---|---|---|
| `ReviewNote` | `run_id, test_id, access_level, verdict, note, reviewer, reviewed_utc` | Rayfin app managed SQL database (`services.data: true`; `services.functions: false` when functions package pins are unavailable). |

## 4. Costs, Budgeting, and Operational Limits

### Copilot Credits Prompt Budget

Every evaluated prompt invokes the deployed declarative agent and bills usage-based Copilot credits:

```text
prompts_per_cycle = questions × access_levels × repeats
```

| Scenario | Questions | Access Levels | Repeats | Prompts / Cycle | LLM Judge Cost |
|---|---:|---:|---:|---:|---|
| Stage 1 starter (`evals/starter.json`) | 5 | 2 | 1 | **10** | GitHub Copilot trial or Azure judge |
| Stage 2 smoke check | 20 | 2 | 1 | **40** | **$0** (`evaluators_mode: "replace"`) |
| Stage 2 full baseline/candidate | 20 | 2 | 3 | **120** | **$0** (`evaluators_mode: "replace"`) |
| Stage 3 judged comparison | 20 | 2 | 3 | **120** | Foundry / Azure OpenAI tokens |
| Expanded domain suite (`50–100` tier) | 50 | 2 | 3 | **300** | Foundry / Azure OpenAI tokens |

### Key Limits and Rules

- **Workstation OS broker auth:** `wiqd agent eval` / `runevals` signs in interactively via the OS auth broker per `--account <upn>`. Never open, copy, or decrypt `~/.m365-copilot-agent-evals/token_cache.bin`.
- **RLS role enforcement:** Power BI / Fabric RLS **never** applies to workspace `Admin`, `Member`, or `Contributor` roles. Test accounts must hold least-privileged `Viewer` / Read-only permissions only.
- **Output guardrail vs. RLS proof:** `forbidden_terms` (including normalized `forbidden_values`) checks response text only. Prove RLS with distinct `Viewer` accounts plus optional Workspace Monitoring DAX trace (`kql/dax_by_test_account.kql`, `--concurrency 1`, 30–180s ingestion lag).
- **Groundedness evidence input:** Current CLI runners pass `expected_response` as Groundedness evidence (not retrieved documents or `context`). Put verified facts in `expected_response`.
- **Custom `.prompty` judge variables:** Built-in LLM evaluators work with `AZURE_AI_PROJECT_ENDPOINT` + `AZURE_AI_MODEL_NAME` (`--judge-backend azure`). Custom `.prompty` evaluators (`answer_completeness`) additionally require `AZURE_AI_OPENAI_ENDPOINT`, `AZURE_AI_API_VERSION`, and `AZURE_AI_MODEL_NAME`.
- **Completeness-gated statistics:** `nb_after_run` blocks `pass^3` and paired McNemar calculations whenever a run fails its `run_manifest.json` completeness check.
- **Fabric Git sync & workspace preservation:** On populated workspaces, export/deploy only the four allowlisted M6 items in [`fabric/`](../fabric/) rather than running an unscoped workspace Git sync. **Never delete Fabric workspaces** — pause idle capacities under bounded leases.

## 5. Platform Status (Checked 2026-12-03)

| Component / Surface | Version / Status | Checked Date | Notes & Constraints |
|---|---|---|---|
| **Work IQ Dev Tools (`@microsoft/wiqd`)** | Pre-release (`1.2.0-alpha.20261125.1`) | 2026-12-03 | Requires Node.js `>=24.15`. Pins `@microsoft/m365-copilot-eval@1.18.0`. Default judge is `--judge-backend github-copilot`; use `--judge-backend azure` for real tenants. `wiqd agent monitor` uses `--path` + `--env` (no `--agent-id`). |
| **M365 Copilot Evaluations CLI (`@microsoft/m365-copilot-eval`)** | v1 (`1.18.0` via `wiqd`; `1.19.0` npm `latest`) · v2 `preview` | 2026-12-03 | v1 (`schemaVersion` `"1.11.0"`) evaluates deployed declarative agents by Title ID (`T_...`). `SingleTurnEvaluation` enforces `additionalProperties: false`. Tool-call evaluators (`ToolCallSelection` / `ToolCallExecution`) require v2 preview (`2.0.0`). |
| **Microsoft Foundry (`--judge-backend azure`)** | GA (GPT-5 series) | 2026-12-03 | Runs built-in `Relevance`, `Coherence`, `Similarity`, `Groundedness` via `AZURE_AI_PROJECT_ENDPOINT` + `AZURE_AI_MODEL_NAME`. Custom `.prompty` evaluators also need Azure OpenAI connection variables. |
| **Microsoft Fabric Lakehouse, Notebooks & Semantic Models** | GA | 2026-12-03 | Semantic Link (`sempy.fabric.evaluate_dax`), Delta `replaceWhere`, RLS, and Prep data for AI (`CustomInstructions`, `VerifiedAnswers`). |
| **Microsoft Fabric Apps (`@microsoft/rayfin`)** | GA (Ignite 2026) | 2026-12-03 | Reads `eval_lh` via SQL analytics endpoint; stores `ReviewNote` in managed SQL DB (`services.data: true`). Keeps `services.functions: false` when functions package pins are unavailable. |
| **Fabric CLI (`ms-fabric-cli` / `fab`)** | Active | 2026-12-03 | `fab cp`, `fab job run`, `fab job run-sch`, and item export/import for allowlisted workspace deployment. |
| **Fabric Workspace Monitoring (`SemanticModelLogs`)** | GA | 2026-12-03 | Optional DAX engine trace (`kql/dax_by_test_account.kql`); consumes capacity CU; ~30–180s log ingestion lag. |
| **Skills for Fabric (`microsoft/skills-for-fabric`)** | `v0.3.23` | 2026-12-03 | Reference patterns for `semantic-model-authoring`, `spark-cli`, `git-integration-operations-cli`, `eventhouse-cli`, and `e2e-fabric-cost-estimation`. |

## 6. Verified in the Demo Tenant (M6-01 Verification Matrix)

Tracks the ten verification questions from [Plan M6](PLAN-M6-work-iq-demo.md) (Section 11), clearly separating verified package/platform facts from items that remain open until executed against a live Agent Builder agent in the demo tenant:

| # | Verification Item | Status (2026-12-03) | Finding |
|---|---|---|---|
| 1 | Managed CLI version (`wiqd ext show microsoft.eval --json`) and accepted `schemaVersion` | **Verified** | `wiqd@1.2.0-alpha.20261125.1` pins `@microsoft/m365-copilot-eval@1.18.0` (schema `1.10.0`); npm `latest` is `1.19.0` (schema `1.11.0`). `"schemaVersion": "1.11.0"` runs cleanly with zero `.bak` rewrites on both. |
| 2 | Item metadata echo (`extensions`, `tags`) and strict item schema | **Verified** | Both `1.18.0` and `1.19.0` enforce `additionalProperties: false` on `SingleTurnEvaluation` (rejecting top-level `testId` / `category`). `items[].extensions["com.contoso.eval"]` and `items[].tags` echo verbatim into results JSON. |
| 3 | Agent Builder Share link `T_...` Title ID with `--agent-id`, live figures and citations | **Open (M6-01 live run)** | Pending live execution against the deployed Agent Builder agent in the demo tenant (`samples/results.sample.json` holds scrubbed schema-conforming sample output). |
| 4 | `run_eval.ipynb` reusing OS broker sign-in made from PowerShell | **Open (M6-01 live run)** | Pending live multi-account confirmation in the demo tenant. |
| 5 | `--judge-backend azure` with GPT-5 series Foundry deployment | **Verified (config) · Open (live e2e)** | Built-in evaluators verified with `AZURE_AI_PROJECT_ENDPOINT` + `AZURE_AI_MODEL_NAME`; custom `.prompty` (`answer_completeness`) confirmed to require `AZURE_AI_OPENAI_ENDPOINT`, `AZURE_AI_API_VERSION`, `AZURE_AI_MODEL_NAME`. Full live agent + judge run pending M6-01. |
| 6 | Groundedness uses `expected_response` as evidence | **Verified (CLI behavior) · Open (live check)** | Confirmed in Work IQ Dev Tools / Evaluations CLI behavior; confirm live scores on verified `expected_response` facts during M6-01. |
| 7 | Workspace Monitoring shows test account UPN and ingestion latency | **Open (M6-01 live run)** | Pending live `--concurrency 1` capture with `kql/dax_by_test_account.kql` in the demo tenant. |
| 8 | Observed Copilot credits per prompt in Cost Management | **Open (M6-01 live run)** | Pending Cost Management billing observation after the first live demo-tenant run. |
| 9 | `--threshold` pass-rate denominator and item statuses | **Verified** | Counts **passed items / total items**; preserves raw item statuses (`pass`, `fail`, `partial`, `error`). |
| 10 | `samples/contoso/` seed totals & Stage 0 RLS roles (`FullAccess`/`AllRegions`, `EMEA`/`RegionScope`) | **Verified (seed) · Open ("View as" live)** | Seed CSV aggregates verified (`$12,840,000` full / `$3,780,000` EMEA FY2025 Gross Revenue); RLS roles are authored in Stage 0 and verified live with Power BI **Test as role** ("View as") in M6-01. |

## 7. Sources (Checked 2026-12-03)

- [Microsoft 365 Copilot Evaluations CLI overview](https://learn.microsoft.com/microsoft-365/copilot/extensibility/evaluations-cli-overview)
- [Evaluations CLI quickstart](https://learn.microsoft.com/plugins/evaluations-cli-quickstart)
- [Evaluations CLI reference](https://learn.microsoft.com/plugins/evaluations-cli-reference)
- [Evaluators reference](https://learn.microsoft.com/plugins/evaluations-cli-evaluators)
- [Custom evaluators](https://learn.microsoft.com/plugins/evaluations-cli-custom-evaluators)
- [Dataset schema and test design](https://learn.microsoft.com/plugins/evaluations-cli-create-tests)
- [Agent evaluation overview](https://learn.microsoft.com/plugins/evaluation-overview)
- [Work IQ Dev Tools](https://microsoft.github.io/wiqd/) · [Eval extension](https://microsoft.github.io/wiqd/extensions/provided/eval/) · [Eval commands](https://microsoft.github.io/wiqd/extensions/provided/eval/cli/) · [Work IQ commands](https://microsoft.github.io/wiqd/extensions/provided/workiq/cli/)
- [`@microsoft/m365-copilot-eval` on npm](https://www.npmjs.com/package/@microsoft/m365-copilot-eval)
- [Build governed data apps with Microsoft Fabric Apps (Generally Available)](https://community.fabric.microsoft.com/blog/fbc_fabricupdatesblogs/build-governed-data-apps-with-microsoft-fabric-apps-generally-available/5423011)
- [Microsoft Fabric CLI](https://microsoft.github.io/fabric-cli/) · [Fabric CLI jobs commands](https://microsoft.github.io/fabric-cli/commands/jobs/)
- [Skills for Fabric (`microsoft/skills-for-fabric`)](https://github.com/microsoft/skills-for-fabric)
