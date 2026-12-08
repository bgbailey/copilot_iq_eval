# Reference — Commands, CLI v2 Schema, Wire-vs-Saved Diagnostics, Tables, and Status

Complete technical reference for the **Copilot × IQ Evaluation Accelerator** (`copilot_iq_eval`, Milestone M7). All facts, package versions, schemas, and links were checked on **2026-12-07**.

![Evaluate a Copilot agent with Work IQ Dev Tools, orchestrated in Microsoft Fabric](architecture/architecture.png)

## 1. CLI Commands Reference

### Work IQ Dev Tools (`wiqd@1.2.0-preview.1`) & Evaluations CLI v2 (`runevals` `2.0.0-preview2`)

```powershell
# Install Work IQ Dev Tools (1.2.0-preview.1) + Evaluations CLI v2 (2.0.0-preview2)
npm install -g @microsoft/wiqd@preview
New-Item -ItemType Directory -Force "$HOME\.wiqd\eval-versions\2.0.0-preview2" | Out-Null
npm install --prefix "$HOME\.wiqd\eval-versions\2.0.0-preview2" @microsoft/m365-copilot-eval@2.0.0-preview2
& "$HOME\.wiqd\eval-versions\2.0.0-preview2\node_modules\.bin\runevals.cmd" accept-eula

# One-time demo-tenant admin consent (provisions/consents ea9ffc3e-8a23-4a7d-836d-234d7c7565c1 + WORKIQ)
pwsh -File Enable-WorkIQToolsForTenant.ps1 -TenantId "<your-demo-tenant-id>"

# Point wiqd at CLI v2 (notebooks/run_eval.ipynb auto-resolves ~/.wiqd/eval-versions/2.* when unset)
$env:M365_COPILOT_EVAL_PATH = "$HOME\.wiqd\eval-versions\2.0.0-preview2\node_modules\.bin\runevals.cmd"
wiqd doctor
wiqd ext show microsoft.eval --json

# Inspect a deployed agent's allowed_tools identifiers & tool-call evaluator identities
& $env:M365_COPILOT_EVAL_PATH --list-tools "T_CONTOSO_COMMERCIAL_INSIGHTS" --account tester.full@contoso.com

# Stage 1 — Cross-IQ starter run (schemaVersion 2.1.0; default Relevance & Coherence)
wiqd agent eval --path . --agent-id "T_CONTOSO_COMMERCIAL_INSIGHTS" -c evals/starter.json --env dev `
  --account tester.full@contoso.com -o .evals/stage1-full.html

# Stage 2 — Tier 1 deterministic + telemetry checks ($0 judge cost; --concurrency 1 for DAX windows)
wiqd agent eval --path . --agent-id "T_CONTOSO_COMMERCIAL_INSIGHTS" -c evals/prompts.emea.json --env dev `
  --account tester.emea@contoso.com --concurrency 1 -o .evals/run-001/emea-r1.json

# Stage 3 (Tier 2, No Azure) — GitHub Copilot judge + LLMRubric + RetrievalResult extract entailment
wiqd agent eval --path . --agent-id "T_CONTOSO_COMMERCIAL_INSIGHTS" -c evals/prompts.emea.judged.json --env dev `
  --account tester.emea@contoso.com --judge-backend github-copilot --threshold 0.85 `
  -o .evals/run-002/emea-r1.json

# Stage 3 (Tier 3, Azure / Microsoft Foundry) — GPT-5 judge + custom .prompty answer_completeness
wiqd agent eval --path . --agent-id "T_CONTOSO_COMMERCIAL_INSIGHTS" -c evals/prompts.emea.judged.json --env dev `
  --account tester.emea@contoso.com --judge-backend azure --threshold 0.85 `
  -o .evals/run-003/emea-r1.json

# Stage 3 — Offline 3-Tier replay on frozen EMEA responses (0 Copilot credits; no M365 sign-in)
npx -y --package @microsoft/m365-copilot-eval@2.0.0-preview2 runevals `
  --evaluate-only samples/captured/emea-captured-tier1-deterministic.json --judge-backend github-copilot --output .evals/captured-tier1.html
npx -y --package @microsoft/m365-copilot-eval@2.0.0-preview2 runevals `
  --evaluate-only samples/captured/emea-captured-tier2-copilot.json --judge-backend github-copilot --output .evals/captured-tier2.html
npx -y --package @microsoft/m365-copilot-eval@2.0.0-preview2 runevals `
  --evaluate-only samples/captured/emea-captured-tier3-foundry.json --judge-backend azure --env dev --output .evals/captured-tier3.html

# Stage 5 (optional) — Production usage insights (resolves agent/appPackage/manifest.json & agent/env/.env.dev; NO --agent-id flag)
wiqd auth login
wiqd agent monitor --path agent --env dev --query "How often was this agent used last week?"
```

### Seed Generators, Microsoft Fabric CLI (`fab`), and Fabric Apps (`rayfin`)

```powershell
# Verify all 28 PRA golden rows and stage Lakehouse + SharePoint seed/decoy bundles
python samples/contoso/seed_contoso.py --verify
python samples/contoso/seed_contoso.py --out-dir build/contoso-lakehouse-seed
python samples/contoso/build_sharepoint_docs.py --out-dir build/contoso-sharepoint-docs

# Pull latest validated datasets from eval_lh
fab auth login
fab cp "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/datasets/latest/manifest.json" evals/manifest.json
fab cp "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/datasets/latest/prompts.full_access.json" evals/prompts.full_access.json
fab cp "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/datasets/latest/prompts.emea.json" evals/prompts.emea.json

# Push run JSON slices, turn_timings.json, and run_manifest.json to OneLake
fab cp .evals/run-001/emea-r1.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/emea-r1.json"
fab cp .evals/run-001/turn_timings.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/turn_timings.json"
fab cp .evals/run-001/run_manifest.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/run_manifest.json"

# Trigger post-run Call Graph & DAX pipeline and dataset builder notebook
fab job run "Contoso Eval.Workspace/pl_eval_after_run.DataPipeline" -P run_id:string=run-001
fab job run "Contoso Eval.Workspace/nb_build_datasets.Notebook" -P agent_plugin_id:string=T_<agent-id>
fab job run-sch "Contoso Eval.Workspace/nb_build_datasets.Notebook"

# Build and deploy the 4-tab Fabric Apps (Rayfin) scorecard
npm --prefix app run build
npx rayfin up
```

## 2. Dataset Schema v2 (`2.1.0`) & Wire-vs-Saved Diagnostics Reference

### Schema v2 (`2.1.0`) vs. Schema v1 (`1.11.0`) Compatibility

- **Primary M7 schema (`schemaVersion: "2.1.0"`):** Evaluated by `@microsoft/m365-copilot-eval@2.0.0-preview2` (`$schema`: `https://raw.githubusercontent.com/microsoft/m365-copilot-eval/refs/heads/main/schema/v2/eval-document.schema.json`), adding `default_allowed_tools`, `context`-backed `Groundedness`, `RetrievalQuery` / `RetrievalResult`, `ToolCallSelection` / `ToolCallExecution` with MCP `inputs.arguments`, `LLMRubric`, and opt-in `items[].diagnostics`.
- **v1 reference (`1.19.0` npm `latest`, `schemaVersion: "1.11.0"`):** `@microsoft/wiqd@1.2.0-preview.1` declares `upstream.requiredVersion: ">=1.15.0 <3.0.0"`. Setting `M365_COPILOT_EVAL_PATH` (or placing `2.0.0-preview2` under `~/.wiqd/eval-versions/` for `notebooks/run_eval.ipynb`) routes `wiqd agent eval` cleanly to CLI v2; `nb_build_datasets` also supports `schema_version = "1.11.0"` fallback if a v1-only runner is targeted. Both v1 and v2 enforce `additionalProperties: false` on `SingleTurnEvaluation`.

| Field Path | Required | Description |
|---|---|---|
| `schemaVersion` | Yes | `"2.1.0"` (CLI v2 `2.0.0-preview2`; `"1.11.0"` for legacy v1 `1.19.0`). |
| `default_evaluators` | Optional | Top-level evaluator map (`{}` in Stage 2 Tier 1; `Relevance`, `Coherence`, `Similarity` in Stage 3 judged suites). |
| `default_allowed_tools` | Optional | Pre-consented MCP/plugin function identifiers for non-interactive A2A runs (`["fabriciq_AskPowerBI"]`). |
| `items[].prompt` | Yes | Natural-language user question sent to `Contoso Commercial Insights`. |
| `items[].expected_response` | Recommended | Reference answer used by `Similarity`, `answer_completeness`, and `Groundedness` fallback. |
| `items[].context` | Recommended | Authoritative grounding facts passed directly to CLI v2 `Groundedness` whenever nonblank (falls back to `expected_response` if blank). |
| `items[].tags` | Recommended | String labels echoed verbatim (e.g., `["test_id:Q12", "category:cross_iq", "profile:cross_iq", "access:emea"]`). |
| `items[].extensions["com.contoso.eval"]` | Recommended | Stable join-key object echoed verbatim: `test_id`, `category`, `question_profile`, `access_level`, `build_id`, `expected_model`, `expected_doc_slug`, `forbidden_doc_slugs`, `expected_tool`. |
| `items[].evaluators_mode` | Optional | `"replace"` (Tier 1 `$0` deterministic + telemetry) or `"extend"` (Stage 3 LLM judges + Tier 1 checks). |
| `items[].evaluators` | Optional | Per-item evaluators (`numeric_match`, `forbidden_terms`, `Citations`, `RetrievalQuery`, `RetrievalResult`, `ToolCallSelection`, `ToolCallExecution`, `Groundedness`, `LLMRubric`, `answer_completeness`). Committed templates set `ToolCall*` `calls[].tool.plugin_id` to `"T_CONTOSO_COMMERCIAL_INSIGHTS"`; `notebooks/run_eval.ipynb` substitutes `AGENT_ID` at run time into `.evals/<run_id>/prompts.<access>.effective.json` (recording source SHA-256 + `effective_dataset` in `run_manifest.json`), while direct CLI callers can pass `-P agent_plugin_id:string=T_<agent-id>` to `nb_build_datasets`. |

### Exact Wire-vs-Saved Diagnostic Return Matrix (`@microsoft/m365-copilot-eval@2.0.0-preview2`)

| Telemetry Channel | On the Live A2A Wire / Stdout | Persisted in `<access>-r<k>.json` / Sidecars | Why It Matters for Scoring & Call Graph |
|---|---|---|---|
| **Response text & citations** | `a2a_client` extracts both **`raw_response_text`** (raw OAI unicode `\ue200cite\ue202turn{X}search{Y}\ue201` or `[^i^]` markers) and **`display_response_text`** (markers + `a2a_attributions` rewritten to `[N](https://...#suffix)`). Live evaluators score `raw_response_text`. | `items[].response` saves **`display_response_text`** (`[N](https://...#suffix)` Markdown links). Raw `a2a_attributions` array is not persisted separately. | Setting `"citation_format": "mixed"` on `Citations` scores both live markers (`oai_unicode`/`bracket`) and `--evaluate-only` replays (`markdown` `[N](https://...#suffix)`), while `nb_after_run` parses `[N](https://...)` links for `citation_url_guard` and `response_citation` spans. |
| **Work IQ SharePoint retrieval (`application/vnd.ms-workiq-internal.retrieval`)** | `executions[]` with `name`, `status`, and `debugInfo`: `queryString`, `filterExpression`, `maximumNumberOfResults`, `totalResultCount`, **`latencyMs`**, and `retrievalHits[]` (`webUrl`, `rank`, `extracts[{text, relevanceScore}]`, `resourceMetadata`). | Opt-in `items[].diagnostics.retrieval_executions[]` (emitted **only** when `RetrievalQuery` or `RetrievalResult` resolves): keeps `capability`, `status`, `queries[{queryString, filterExpression}]`, `totalResultCount`, `retrievalHits[{rank, webUrl, extracts[{text}]}]`. **Strips `latencyMs`, `maximumNumberOfResults`, `resourceMetadata`, and `relevanceScore`.** | Because `latencyMs` is stripped before saving, `eval_spans` records `workiq` spans with `duration_ms = None` and audits `retrievalHits[].webUrl` via `workiq_hit_guard`. |
| **MCP / Plugin tool calls (`Developer Info`)** | Raw Developer Info stages with selected tool descriptors, HTTP execution status, MCP arguments / request body, and internal orchestration metadata. | Opt-in `items[].diagnostics.tool_calls` (emitted **only** when `ToolCallSelection` or `ToolCallExecution` resolves): `selected_functions[{plugin_id, toolset_id, function_name}]`, `executions[{plugin_id, toolset_id, function_name, response_status, inputs: {arguments, request_body}}]`, optional `evidence_error`. **Strips raw Developer Info & per-call latency.** | Captures exact MCP `inputs.arguments.value` sent to `AskPowerBI` for `eval_spans` (`layer = "mcp"`) and lossless `--evaluate-only` replay. |
| **Client turn windows & A2A IDs (`m365.eval.cli` JSONL)** | Structured JSONL on stdout: `Processing item k/N` (client start timestamp) and `[A2A] Response correlation` (`request-id`, `conversation-id`, `response-timestamp`, client end timestamp). | **Not** written to `<access>-r<k>.json`. Captured by `notebooks/run_eval.ipynb` into sidecar **`.evals/<run_id>/turn_timings.json`** (`started_utc`, `ended_utc`, `acquisition_ms`, `attempts`, `a2a_request_id`, `a2a_conversation_id`, separate `server_response_timestamp`). | Supplies non-overlapping client-clock turn windows (`--concurrency 1`) without mutating schema-valid CLI output JSON or subtracting server clock from client clock. |
| **Fabric VertiPaq DAX (`SemanticModelLogs`)** | Executed inside Microsoft Fabric semantic engine; invisible to M365 Copilot A2A wire responses. | Queried post-run by `nb_after_run` / [`kql/dax_by_test_account.kql`](../kql/dax_by_test_account.kql) and persisted into `eval_items` timing columns + `eval_spans` (`layer = "fabric"`, `span_kind = "dax_query"`). | Proves certified `Contoso Sales` vs. `Sales Sandbox` routing, `ExecutingUser` RLS identity, clipped interval-union wall ms (`attributed_fabric_dax_ms`), and separate VertiPaq `CpuTimeMs` (`fabric_cpu_ms`). |

## 3. Lakehouse (`eval_lh`) Five-Table Schema & `ReviewNote`

### OneLake Files Layout (`eval_lh`)

- `Files/golden/golden_questions.csv` — 28 PRA rows (`Q01`–`Q14` × `full_access` & `emea`) with 19 columns in [`evals/golden_questions.csv`](../evals/golden_questions.csv):
  `test_id, category, question_profile, model, question, access_level, truth_dax, expected_value, unit, rel_tol, abs_tol, forbidden_terms, forbidden_values, expected_doc_slug, forbidden_doc_slugs, expected_tool, expected_response, context, notes`
- `Files/datasets/<build_id>/` — immutable build folder containing `prompts.<access_level>.json`, `prompts.<access_level>.judged.json`, and SHA-256 `manifest.json`.
- `Files/datasets/latest/` — atomically promoted only after all 28 golden rows pass validation.
- `Files/runs/<run_id>/` — raw CLI results (`<access_level>-r<k>.json`), `run_manifest.json`, and sidecar `turn_timings.json`.

### Five Delta Tables (Exposed via `eval_lh` SQL Analytics Endpoint)

| Table | Columns | Write Semantics |
|---|---|---|
| `eval_expected` | `build_id, test_id, access_level, question_profile, model, truth_value, truth_dax, expected_doc_slug, forbidden_doc_slugs, expected_tool, built_utc` | Evolves schema (`ALTER TABLE ... ADD COLUMNS`) and upserts idempotently in `nb_build_datasets` via `replaceWhere` (`build_id = '<build_id>'`). |
| `eval_runs` | `run_id, build_id, access_level, repeat, started_utc, agent_id, dataset, cli_version, judge_backend, judge_model, items, passed, complete` *(connector also accepts optional `telemetry_mode, monitoring_status`)* | Upserted idempotently by `nb_after_run` via validated `replaceWhere` (`run_id = '<run_id>'`). |
| `eval_items` | `run_id, access_level, repeat, test_id, category, question_profile, prompt, expected_response, response, status, passed, error, artifact_audit_status, correlation_status, acquisition_ms, attributed_fabric_dax_ms, fabric_cpu_ms, non_dax_turn_elapsed_ms` | Preserves raw CLI `status` (`pass`/`fail`/`partial`/`error`) separately from `artifact_audit_status` (`pass`/`fail`/`unverified`/`not_applicable`); upserted via `replaceWhere`. |
| `eval_scores` | `run_id, access_level, repeat, test_id, evaluator, score, threshold, result, reason, layer` | Stores CLI graders (`layer = "answer_cli"`) alongside post-run guards (`layer = "artifact_postrun"`: `citation_url_guard`, `workiq_hit_guard`, `fabric_model_routing`, `fabric_identity_match`); upserted via `replaceWhere`. |
| `eval_spans` | `run_id, access_level, repeat, test_id, span_id, parent_span_id, span_order, layer, span_kind, artifact_name, artifact_id_or_url, operation, status, correlation_status, started_utc, ended_utc, duration_ms, cpu_time_ms, executing_user, detail_preview, detail_sha256, is_truncated` | 5-layer Call Graph (`turn`/`a2a_turn`, `workiq`/`retrieval_query`+`retrieval_hit`, `mcp`/`tool_call`, `fabric`/`dax_query`, `citation`/`response_citation`); upserted via `replaceWhere`. |

### Reviewer Write-Back Entity (`app/rayfin/data/ReviewNote.ts`)

| Entity | Fields | Backing Service & Access Control |
|---|---|---|
| `ReviewNote` | `id, runId, questionId, status, comment, reviewer, createdAt` (`status`: `'approved' \| 'needs_model_fix' \| 'investigating'`) | App-managed MSSQL (`services.data.enabled: true`, `services.functions.enabled: false`); `@role` policy requires `admin` claim + matching `email` claim on create/update. |

## 4. Costs, Prompt Budget, and Operational Limits

### Copilot Credits Prompt Budget

Every live evaluated prompt invokes the deployed declarative agent and bills usage-based Copilot credits:

```text
prompts_per_cycle = 14 questions × 2 access_levels × 3 repeats = 84 prompts/cycle
```

| Scenario | Questions | Access Levels | Repeats | Prompts / Cycle | LLM Judge Cost |
|---|---:|---:|---:|---:|---|
| Stage 1 Cross-IQ starter (`evals/starter.json`) | 5 | 2 | 1 | **10** | Tier 2 (`github-copilot`) or Tier 3 (`azure`) |
| Stage 2 Tier 1 smoke check | 14 | 2 | 1 | **28** | **`$0`** (`evaluators_mode: "replace"`) |
| Stage 2 Tier 1 full baseline/candidate | 14 | 2 | 3 | **84** | **`$0`** (`evaluators_mode: "replace"`) |
| Stage 3 Tier 2 judged cycle (no Azure) | 14 | 2 | 3 | **84** | GitHub Copilot judge entitlement |
| Stage 3 Tier 3 judged cycle (Azure / Foundry) | 14 | 2 | 3 | **84** | Demo Azure Foundry / Azure OpenAI tokens |
| Stage 3 offline replay (`--evaluate-only`) | 14 | 1 | 1 | **`0`** | `$0` (Tier 1), Copilot (Tier 2), or Foundry (Tier 3) |
| Expanded domain suite (`50–100` tier) | 50 | 2 | 3 | **300** | Foundry / Azure OpenAI tokens |

### Key Operational Rules

- **Workstation OS broker & `--env dev` resolution:** `wiqd agent eval` / `runevals` signs in interactively via the OS auth broker per `--account <upn>`. In `@microsoft/m365-copilot-eval@2.0.0-preview2`, `--env dev` loads `env/.env.dev` + `env/.env.local.user` (not `env/.env.dev.user` alone; `notebooks/run_eval.ipynb` loads both `env/.env.dev` and `env/.env.dev.user` if present). Never open, copy, or decrypt `~/.m365-copilot-agent-evals/token_cache.bin`.
- **RLS & two-workspace isolation:** Power BI / Fabric RLS **never** applies to workspace `Admin`, `Member`, or `Contributor` roles. Grant test accounts item-level **Read** on `Contoso Models` only, and keep `eval_lh` + the Rayfin scorecard in a separate **reviewer-only workspace**.
- **Separate Answer vs. Artifact verdicts:** Post-run checks (`layer = "artifact_postrun"`, `artifact_audit_status`) never overwrite the CLI's `eval_items.status` / `passed`.
- **Completeness-gated statistics:** `nb_after_run` blocks `pass^3` and paired McNemar calculations whenever either run fails its `run_manifest.json` completeness check.
- **Fabric Git sync & workspace preservation:** On populated workspaces, deploy only the four allowlisted items in [`fabric/`](../fabric/). **Never delete Fabric workspaces** — pause idle capacities under bounded leases.

## 5. Platform Status (Checked 2026-12-07)

| Component / Surface | Version / Status | Checked Date | Notes & Constraints |
|---|---|---|---|
| **Work IQ Dev Tools (`@microsoft/wiqd`)** | Preview (`1.2.0-preview.1`) | 2026-12-07 | Requires Node.js `>=24.15.0`. Declares `upstream.requiredVersion: ">=1.15.0 <3.0.0"` and honors `M365_COPILOT_EVAL_PATH`. `wiqd agent monitor` uses `--path agent --env dev` (no `--agent-id`). |
| **M365 Copilot Evaluations CLI (`@microsoft/m365-copilot-eval`)** | v2 (`2.0.0-preview2`, schema `2.1.0`) · v1 (`1.19.0`, schema `1.11.0`) | 2026-12-07 | v2 (`~/.wiqd/eval-versions/2.0.0-preview2`) adds `default_allowed_tools`, `context`-backed `Groundedness`, `Retrieval*`, `ToolCall*` (`inputs.arguments`), `LLMRubric`, opt-in `diagnostics`, and `--evaluate-only <file>`. |
| **Declarative Agent & Fabric IQ Dynamic MCP (`agent/appPackage/`)** | DA `v1.9` · Plugin `v2.4` · ATK `v1.9` | 2026-12-07 | Combines `OneDriveAndSharePoint` (`items_by_sharepoint_ids`), `CodeInterpreter`, and `RemoteMCPServer` (`https://api.fabric.microsoft.com/v1/mcp/fabricaihub/integrations/m365`, `fabriciq` / `AskPowerBI`). |
| **Work IQ Tenant Admin Consent (`Enable-WorkIQToolsForTenant.ps1`)** | Preview / Tenant Admin | 2026-12-07 | Consents Microsoft Copilot / AgentTools resource (`ea9ffc3e-8a23-4a7d-836d-234d7c7565c1`) and `WORKIQ` client scopes for test accounts. |
| **Microsoft Foundry (`--judge-backend azure`)** | GA (GPT-5 series, e.g. `gpt-5-mini`) | 2026-12-07 | Tier 3 judge with tenant RBAC, Azure data boundary, cloud evaluation runs (`AZURE_AI_PROJECT_ENDPOINT`), and `.prompty` support (`AZURE_AI_OPENAI_ENDPOINT` + `AZURE_AI_API_VERSION`). |
| **Microsoft Fabric Lakehouse, Notebooks & Semantic Models** | GA | 2026-12-07 | Semantic Link (`sempy.fabric.evaluate_dax`), schema-evolving Delta `replaceWhere`, RLS, and Prep data for AI (`CustomInstructions`, `VerifiedAnswers`). |
| **Microsoft Fabric Apps (`@microsoft/rayfin`)** | GA (`1.36.2`) | 2026-12-07 | 4-tab scorecard (`Runs`, `Call Graph & Grounding`, `Questions`, `Review`) over 5 `eval_lh` tables + MSSQL `ReviewNote` (`services.functions.enabled: false`). |
| **Fabric Workspace Monitoring (`SemanticModelLogs`)** | GA | 2026-12-07 | Supplies `EventText` DAX, `ExecutingUser`, `DurationMs`, and `CpuTimeMs` (~30–180s ingestion lag) for `eval_spans` windowed correlation. |
| **Skills for Fabric (`microsoft/skills-for-fabric`)** | `v0.3.23+` | 2026-12-07 | Reference patterns for `semantic-model-authoring`, `spark-cli`, `git-integration-operations-cli`, `eventhouse-cli`, and `e2e-fabric-cost-estimation`. |

## 6. Verification Matrix (Checked 2026-12-07)

| # | Verification Item | Status (2026-12-07) | Finding |
|---|---|---|---|
| 1 | CLI v2 (`2.0.0-preview2`) resolution via `M365_COPILOT_EVAL_PATH` / `~/.wiqd/eval-versions/` & `schemaVersion: "2.1.0"` | **Verified** | `@microsoft/wiqd@1.2.0-preview.1` + `@microsoft/m365-copilot-eval@2.0.0-preview2` validate all 6 `evals/*.json` suites and 3 `samples/captured/*.json` bundles against `schema/v2/eval-document.schema.json`. |
| 2 | Opt-in `diagnostics` (`retrieval_executions`, `tool_calls`) & wire-vs-saved sanitization | **Verified** | `diagnostics` attach only when `Retrieval*` / `ToolCall*` resolve; `display_response_text` persists `[N](https://...#suffix)` links; retrieval `latencyMs` is stripped on save; MCP `inputs.arguments.value` is preserved for `--evaluate-only`. |
| 3 | `Groundedness` uses nonblank `items[].context` in CLI v2 (`2.1.0`) | **Verified** | `evaluation_runner.py` resolves `grounding_context = item_context if item_context.strip() else expected_response`. |
| 4 | 28-row PRA golden CSV (`Q01`–`Q14` × 2 roles) & reproducible SharePoint/Fabric decoys | **Verified** | `python samples/contoso/seed_contoso.py --verify` passes `28/28` rows (`0` errors); `--out-dir` writes `fact_sales_sandbox.csv` (`$11.40M`); `build_sharepoint_docs.py` writes deterministic OpenXML `.docx` files. |
| 5 | 3-Tier offline `--evaluate-only` progression (`samples/captured/emea-captured-tier{1,2,3}*.json`) | **Verified (offline) · Open (live tenant run)** | Tier 1 (`13/14`, `$0`), Tier 2 (`12/14`, catches `Q11`), and Tier 3 (`11/14`, catches `Q07` via `answer_completeness`) verified; live deployed-agent capture pending demo-tenant run. |
| 6 | Sidecar `turn_timings.json` + `SemanticModelLogs` interval-union DAX correlation & `eval_spans` | **Verified (notebook/KQL/UI) · Open (live Eventhouse)** | Clipped interval union, `ambiguous_overlap` refusal, separate `fabric_cpu_ms`, and 5-layer `eval_spans` verified across `nb_after_run`, `kql/dax_by_test_account.kql`, and the 4-tab Rayfin build (`npm --prefix app run build`). |

## 7. Sources (Checked 2026-12-07)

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
