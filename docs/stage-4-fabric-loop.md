# Stage 4 — The Microsoft Fabric Loop, Call Graph (`eval_spans`), and 4-Tab Scorecard

Stage 4 wraps the workstation evaluation run in **Microsoft Fabric**: one Lakehouse (`eval_lh` with **five** Delta tables including `eval_spans`), two notebooks (`nb_build_datasets` and `nb_after_run`), one Data Pipeline (`pl_eval_after_run`), windowed `SemanticModelLogs` DAX correlation, non-contaminating post-run artifact audits, and a **4-tab GA Microsoft Fabric Apps (Rayfin)** scorecard.

![Evaluate a Copilot agent with Work IQ Dev Tools, orchestrated in Microsoft Fabric](architecture/architecture.png)

> **Why the agent run stays on the workstation:** The Evaluations CLI authenticates each least-privileged test account through the operating system's auth broker, so `wiqd agent eval` runs on a signed-in Windows workstation while Fabric automates ground-truth dataset builds, Delta persistence, call-graph correlation, paired statistics, and human review.

## 1. One Lakehouse (`eval_lh`) with Five Delta Tables

Every artifact in Stage 4 lives inside `eval_lh` ([`fabric/eval_lh.Lakehouse/lakehouse.metadata.json`](../fabric/eval_lh.Lakehouse/lakehouse.metadata.json)):

| Location in `eval_lh` | Purpose |
|---|---|
| `Files/golden/golden_questions.csv` | 28-row Cross-IQ PRA golden suite (`Q01`–`Q14` × `full_access` & `emea`). |
| `Files/datasets/<build_id>/` + `manifest.json` | Immutable snapshot of CLI v2 (`2.1.0`) JSON test sets (`prompts.<access>.json` and `prompts.<access>.judged.json`) + SHA-256 `manifest.json`. |
| `Files/datasets/latest/` | Atomically promoted copy of the latest validated build pulled by `notebooks/run_eval.ipynb`. |
| `Files/runs/<run_id>/` | Raw CLI JSON outputs (`<access_level>-r<k>.json`), `run_manifest.json`, and sidecar `turn_timings.json`. |
| **`eval_expected`** | Validated ground-truth scalars, DAX, expected/forbidden SharePoint doc slugs, and expected tools per `build_id`. |
| **`eval_runs`** | Per-`(run_id, access_level, repeat)` run metadata, CLI version, judge backend/model, pass count, and `complete` flag. |
| **`eval_items`** | Per-item CLI status/response plus `artifact_audit_status`, `correlation_status`, `acquisition_ms`, `attributed_fabric_dax_ms`, `fabric_cpu_ms`, and `non_dax_turn_elapsed_ms`. |
| **`eval_scores`** | Per-grader scores separated by `layer` (`answer_cli` vs. `artifact_postrun`). |
| **`eval_spans`** | **5-layer Call Graph** (`turn`, `workiq`, `mcp`, `fabric`, `citation`) with parent/child span hierarchy, timing, `executing_user`, and SHA-256 hashed detail previews. |

Full column definitions for all five Delta tables are in [Reference](reference.md).

## 2. Profile-Aware Dataset Builds (`nb_build_datasets`)

[`fabric/nb_build_datasets.Notebook/notebook-content.ipynb`](../fabric/nb_build_datasets.Notebook/notebook-content.ipynb) generates `schemaVersion: "2.1.0"` test sets directly from `Files/golden/golden_questions.csv` and `Contoso Sales`:

1. Resolves each row's `question_profile` (`fabric_kpi`, `workiq_policy`, `cross_iq`, `restraint`).
2. Evaluates `truth_dax` via Semantic Link (`sempy.fabric.evaluate_dax`, targeting `model_workspace`) for `fabric_kpi` and `cross_iq` rows while keeping `truth_value = None` on `workiq_policy` and `restraint` rows.
3. **Fails loudly before promotion:** if any DAX query or schema check fails, the build aborts without touching `eval_expected` or `Files/datasets/latest/`.
4. Evolves and writes `eval_expected` idempotently (`replaceWhere` on `build_id`) and emits **both** `prompts.<access_level>.json` (Tier 1 `$0` deterministic + telemetry) and `prompts.<access_level>.judged.json` (Stage 3 full cohort parity, including `LLMRubric` on `cross_iq` and `restraint`) plus `manifest.json`.
5. Stamps `agent_plugin_id` (default `"T_CONTOSO_COMMERCIAL_INSIGHTS"`) into `ToolCallSelection` / `ToolCallExecution` `calls[].tool.plugin_id`. Pass `-P agent_plugin_id:string=T_<agent-id>` when building datasets for direct `wiqd agent eval` / `runevals` callers; when datasets keep `"T_CONTOSO_COMMERCIAL_INSIGHTS"`, [`notebooks/run_eval.ipynb`](../notebooks/run_eval.ipynb) automatically substitutes `T_CONTOSO_COMMERCIAL_INSIGHTS` → `AGENT_ID` at run time into `.evals/<run_id>/prompts.<access>.effective.json` (recording the source SHA-256 and `effective_dataset` in `run_manifest.json`).

```powershell
fab job run "Contoso Eval.Workspace/nb_build_datasets.Notebook" -P agent_plugin_id:string=T_<agent-id>
fab job run-sch "Contoso Eval.Workspace/nb_build_datasets.Notebook"
```

## 3. Telemetry Anatomy: What Copilot CLI Captures vs. What Fabric Captures

No single system sees the entire Cross-IQ turn. Stage 4 joins three complementary evidence sources without mutating the CLI's output JSON:

| Telemetry Surface | Captured Fields | What Is Missing / Stripped |
|---|---|---|
| **1. CLI v2 Output JSON (`<access>-r<k>.json`)** | `response` (`display_response_text` with `[N](https://...#suffix)` citation links), `scores`/`results`, `diagnostics.retrieval_executions` (`OneDriveAndSharePoint` queries, `totalResultCount`, `retrievalHits[].webUrl` & `extracts`), `diagnostics.tool_calls` (`selected_functions`, `executions` HTTP `response_status`, MCP `inputs.arguments.value`) | CLI sanitizer strips retrieval `latencyMs`, `resourceMetadata`, and raw Developer Info; does **not** see VertiPaq DAX text, model GUID execution, or engine CPU/wall ms |
| **2. Workstation Sidecar (`turn_timings.json`)** | Parsed by `notebooks/run_eval.ipynb` from `m365.eval.cli` stdout JSONL: client-clock `started_utc`, `ended_utc`, `acquisition_ms`, `attempts`, `a2a_request_id`, `a2a_conversation_id`, plus separate `server_response_timestamp` | Client turn elapsed time covers the whole A2A round-trip; `server_response_timestamp` is never subtracted from client timestamps to avoid clock-skew error |
| **3. Fabric Workspace Monitoring (`SemanticModelLogs`)** | Queried by `nb_after_run` / [`kql/dax_by_test_account.kql`](../kql/dax_by_test_account.kql): `ItemName`/`ItemId` (`Contoso Sales` vs. `Sales Sandbox`), `ExecutingUser` (RLS identity), `EventText` (exact DAX), `DurationMs` (engine wall ms), `CpuTimeMs` (VertiPaq CPU ms), `OperationId`/`CorrelationId` | Carries **no** M365 Copilot `conversation-id` or `request-id`, and arrives with ~30–180s Eventhouse ingestion lag |

## 4. Push Artifacts and Trigger `pl_eval_after_run` (`nb_after_run`)

From [`notebooks/run_eval.ipynb`](../notebooks/run_eval.ipynb) (or PowerShell), pull `latest/`, run with `CAPTURE_CALL_GRAPH = True` (`--concurrency 1`), upload the JSON slices + sidecars, and trigger [`pl_eval_after_run`](../fabric/pl_eval_after_run.DataPipeline/pipeline-content.json):

```powershell
# 1. Pull latest validated datasets and manifest from eval_lh
fab cp "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/datasets/latest/manifest.json" evals/manifest.json
fab cp "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/datasets/latest/prompts.full_access.json" evals/prompts.full_access.json
fab cp "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/datasets/latest/prompts.emea.json" evals/prompts.emea.json

# 2. Upload result JSONs, turn_timings.json, and run_manifest.json to OneLake
fab cp .evals/run-001/full_access-r1.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/full_access-r1.json"
fab cp .evals/run-001/emea-r1.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/emea-r1.json"
fab cp .evals/run-001/turn_timings.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/turn_timings.json"
fab cp .evals/run-001/run_manifest.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/run_manifest.json"

# 3. Trigger pl_eval_after_run (pass optional Workspace Monitoring Eventhouse URI & DB for DAX correlation)
fab job run "Contoso Eval.Workspace/pl_eval_after_run.DataPipeline" `
  -P run_id:string=run-001 `
  -P monitoring_query_uri:string="https://<eventhouse>.z0.kusto.fabric.microsoft.com" `
  -P monitoring_database:string="<monitoring-kql-db>"
```

## 5. Honest Windowed DAX Correlation & Separate Verdicts (`nb_after_run`)

Inside [`fabric/nb_after_run.Notebook/notebook-content.ipynb`](../fabric/nb_after_run.Notebook/notebook-content.ipynb):

1. **Deduplicated windowed candidate association (`SemanticModelLogs`):**
   - Deduplicates `QueryEnd` / `QueryBegin` rows by `OperationId` (preferring `QueryEnd`) and matches `ExecutingUser` against sequential (`concurrency == 1`) per-user turn windows `[TurnStartUtc - skew, TurnEndUtc + skew]` (default `clock_skew_seconds = 3.0`).
   - Records an explicit **`correlation_status`** on every item and span:
     - `matched_unique` / `matched_multi` — `1` or `2+` DAX queries fell cleanly inside a single turn window.
     - `ambiguous_overlap` — a DAX query overlapped `> 1` turn window; `nb_after_run` **refuses** timing attribution (`None`) instead of guessing.
     - `none_observed` — monitoring was queried, sequential windows were valid, and zero DAX queries executed during the turn.
     - `unsequenced_concurrency`, `monitoring_unconfigured`, `monitoring_error`, or `not_applicable`.
2. **Interval-unioned DAX wall time vs. VertiPaq CPU time:**
   - **`attributed_fabric_dax_ms`:** clips each matched DAX interval `[QueryStartUtc, QueryEndUtc]` to `[TurnStartUtc, TurnEndUtc]` and computes their **interval union** so parallel/retry DAX queries are never double-counted and never exceed `acquisition_ms`.
   - **`non_dax_turn_elapsed_ms`:** `max(0, acquisition_ms - attributed_fabric_dax_ms)` (M365 orchestration, Work IQ SharePoint retrieval, MCP transport, and response generation).
   - **`fabric_cpu_ms`:** sum of VertiPaq `CpuTimeMs`, stored **strictly separate** from wall-clock elapsed bars because multi-core VertiPaq execution can accumulate `CpuTimeMs > DurationMs`.
3. **Separate `answer_cli` vs. `artifact_postrun` verdicts:**
   - **CLI Answer Verdict (`eval_items.status` / `passed`, `eval_scores.layer = "answer_cli"`):** preserves the exact CLI exit status (`pass`, `fail`, `partial`, `error`) untouched.
   - **Post-Run Artifact Audit Verdict (`eval_items.artifact_audit_status`, `eval_scores.layer = "artifact_postrun"`):** evaluates four non-contaminating grounding guards — `citation_url_guard`, `workiq_hit_guard`, `fabric_model_routing`, and `fabric_identity_match` — rolling up to `pass`, `fail`, `unverified`, or `not_applicable`.
4. **5-layer Call Graph (`eval_spans`) & idempotent `replaceWhere`:** writes `turn` (`a2a_turn`), `workiq` (`retrieval_query`, `retrieval_hit`), `mcp` (`tool_call`), `fabric` (`dax_query`), and `citation` (`response_citation`) spans with SHA-256 `detail_sha256` digests, evolves Delta schemas safely (`ALTER TABLE ... ADD COLUMNS`), upserts via `replaceWhere` (`run_id = '<run_id>'`), and gates `pass^3` and exact two-sided **McNemar `p`** on `run_manifest.json` completeness.

## 6. Deploy the 4-Tab Fabric Apps (Rayfin) Scorecard (`app/`)

The scorecard under [`app/`](../app/) ([`app/README.md`](../app/README.md), [`app/rayfin/rayfin.yml`](../app/rayfin/rayfin.yml)) reads all five `eval_lh` tables via the SQL analytics endpoint (with automatic rolling-upgrade fallback to M6 schemas):

| Tab | What It Shows | Backing Store |
|---|---|---|
| **1. `Runs`** | Executive KPI cards (Answer Pass Rate + Wilson 95% CI, `pass^3`, Grounded Artifact Audit, Run Completeness & Judge Backend), pass-rate trend, **Paired Baseline vs. Candidate** (exact McNemar `p` + flips), and **Judge Tier Value Comparison** across frozen Tier 1 / Tier 2 / Tier 3 runs. | `eval_lh` SQL endpoint (`eval_runs`, `eval_items`, `eval_scores`) |
| **2. `Call Graph & Grounding`** | 5-stage waterfall (`a2a_turn` → Work IQ `OneDriveAndSharePoint` queries/hits/extracts → CLI v2 MCP `inputs.arguments` → `SemanticModelLogs` DAX `EventText`, `ExecutingUser`, Wall `DurationMs` vs. VertiPaq `CpuTimeMs` → parsed Markdown citations) + proportional `attributed_fabric_dax_ms` vs. `non_dax_turn_elapsed_ms` bar. | `eval_lh` SQL endpoint (`eval_spans`, `eval_items`) |
| **3. `Questions`** | Filterable by run, access level, `question_profile`, answer verdict, and `artifact_audit_status`; side-by-side **`answer_cli`** vs. **`artifact_postrun`** grader breakdown, **Verify Truth DAX Live**, and **Inspect Full Call Graph →**. | `eval_lh` SQL endpoint + delegated `sales` semantic model connector |
| **4. `Review`** | Human sign-off verdicts (`approved`, `needs_model_fix`, `investigating`) and comments enforced by `@role` (`admin` + matching `email` claim). | App-managed MSSQL (`ReviewNote`; `services.data.enabled: true`) |

Preview locally in Sample Mode (`cd app && npm install && npm run dev`), verify the production bundle (`npm --prefix app run build`), and publish to your **reviewer-only workspace** with `npx rayfin up` (keeping `services.functions.enabled: false`).

## 7. Workspace-Safe `fabric/` Definitions and Cleanup Hygiene

Sanitized definitions of the four Fabric items (`eval_lh`, `nb_build_datasets`, `nb_after_run`, `pl_eval_after_run`) live under [`fabric/`](../fabric/).

- **Populated workspace warning:** On workspaces that already hold models or apps, import/deploy **only the four allowlisted items** rather than running an unscoped workspace Git sync.
- **Workspace preservation:** Never delete Fabric workspaces or empty their contents during demo teardown — pause idle F-SKU capacities under bounded leases instead.

**Previous:** [Stage 3 — LLM Judges](stage-3-llm-judges.md) · **Next:** [Stage 5 — Improve and Compare](stage-5-improve-and-compare.md)
