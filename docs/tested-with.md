# Tested with

All exact tool versions, schema pins, platform findings, and verification statuses live here so the rest of the documentation stays concise and easy to refresh each month.

**Last verified:** `2026-12-09`

## 1. Tested versions

| Component | Tested version | Notes |
|---|---|---|
| M365 Copilot Evaluations CLI (`@microsoft/m365-copilot-eval`) | `2.0.0-preview2` (`@preview`) | Sole evaluation runner (`runevals`) for both Declarative Agent and Copilot Chat targets. `2.0.0-preview2` is the CLI version; `2.1.0` is the dataset `schemaVersion` (`schema/v2/eval-document.schema.json`), not the CLI version. |
| Node.js | `26.13.0` (minimum `24.12.0`) | Runtime for `runevals` and the optional reviewer app build; check Microsoft's CLI v2 upgrade guide for the latest minimum. |
| Python | `3.12` | Used for Contoso seed generators, custom evaluators, zero-tenant Q12 replay (`scripts/show_q12.py`), contract tests (`tests/`), and the workstation runner notebook. |
| Microsoft Fabric Apps (`@microsoft/rayfin`) | `1.36.2` | Used only by the optional 3-tab reviewer app under `deep-dives/reviewer-app/`. |
| Skills for Fabric (`microsoft/skills-for-fabric`) | `v0.3.25` (`8f482d7`) | Maintainer reference patterns for semantic models, Spark, Lakehouse, Eventhouse (`eventhouse-cli`), and Mirrored Azure Monitor (`azmon-mirroredcatalogs-operations-cli`); customers do not need maintainer tooling. |
| Microsoft Foundry judge | `gpt-5-mini` (`2025-08-07`) | Used with `--judge-backend azure` for built-in judges and Prompty rubrics. |

## 2. Install and verify `runevals`

Windows (PowerShell 7), macOS, or Linux:

```powershell
npm install -g @microsoft/m365-copilot-eval@preview
runevals accept-eula
runevals --version
```

Installing either npm tag replaces the global `runevals` executable. Confirm `runevals --version` reports major version `2` (or run `pwsh -File scripts/preflight.ps1` on Windows).

## 3. CLI v2 verification matrix (`V1`–`V5`, verified live `2026-12-09`)

| ID | Behavior checked | Status | Finding and repo design |
|---|---|---|---|
| `V1` | Chat `diagnostics.tool_calls` and retrieval output for built-in Fabric IQ | **Verified live (`2026-12-09`)** | Across 60 live `live_a2a` turns (30 Chat + 30 Agent on `2.0.0-preview2` / `cliVersion: 2.0.0rc2`), `diagnostics` emitted empty `retrieval_executions: []` and zero `tool_calls`, while inline Markdown citations to certified Power BI semantic models and SharePoint files were returned cleanly in `response` (`38/60` Power BI citations, `19/60` SharePoint citations). Keep `ToolCall*` off for Chat; rely on `citation_url_guard` + `required_terms` canary checks alongside `Retrieval*` where preview telemetry is absent. |
| `V2` | `runevals` v2 non-TTY JSONL turn logs | **Verified live (`2026-12-09`)** | Emitted `60/60` `[A2A] Response correlation` JSONL lines with `request-id`, `conversation-id`, `response-timestamp`, and `duration-ms`, cleanly parsed into `turn_timings.json` (`correlation_status = "captured"` on all 4 slices). |
| `V3` | `runevals` v2 `--threshold` flag | **Verified absent (`2026-12-08`)** | `runevals --help` has no `--threshold` option. The 4-decision release gate (quality, completeness, safety veto, evidence sufficiency) is computed into `gate.json` by `notebooks/run_eval.ipynb` and loaded into Fabric. |
| `V4` | `--account` switching and interactive sign-in | **Verified live (`2026-12-09`)** | Pre-signing in each non-admin test user (`full_access` and scoped Viewer) from an interactive foreground console (needed for Windows Account Manager `CONSOLE_WINDOW_HANDLE`) cached both accounts; subsequent `--account <upn>` switching across Chat and Declarative Agent ran silently with zero re-prompts. |
| `V5` | Exact `runevals --version` and accepted `schemaVersion` | **Verified live (`2026-12-09`)** | `runevals --version` reports `2.0.0-preview2` (output `metadata.cliVersion: "2.0.0rc2"`) and accepts `schemaVersion: "2.1.0"` (`schema/v2/eval-document.schema.json`). |

## 4. Additional verified platform findings (`2026-12-08`)

1. **`Groundedness` evidence source (`2.0.0-preview2`):** `Groundedness` evaluates against `items[].context` whenever nonblank, falling back to `items[].expected_response` when `context` is empty. Supplying authoritative facts in `context` tests reference faithfulness, not live retrieval.
2. **`custom-evaluators/` folder name is hardcoded:** `runevals` discovers custom code evaluators and `.prompty` rubrics specifically under `custom-evaluators/`. Do not rename the directory.
3. **`RetrievalResult.expected_items` (`ExtractJudge`) on GPT-5 (`2.0.0-preview2`):** `ExtractJudge` still passes legacy `max_tokens` to GPT-5 judge deployments. On GPT-5 judges, use count-only `RetrievalResult` (`min_expected_count: 1`) paired with `Groundedness` (`context`), `LLMRubric`, and `required_terms` / `forbidden_terms`.
4. **Microsoft Foundry vs. direct Azure OpenAI judging:** Microsoft Foundry cloud evaluation scores only the four built-in metrics (`Relevance`, `Coherence`, `Groundedness`, `Similarity`). `LLMRubric` and custom Prompty evaluators (`answer_completeness`) need a direct Azure OpenAI connection or the GitHub Copilot judge (`--judge-backend github-copilot`).

## 5. Live demo-tenant verification status (`2026-12-09`)

> **Offline CI green vs. live tenant verification:** All offline CI checks (`scripts/validate_repo.py`, `samples/contoso/seed_contoso.py --verify`, `tests/test_eval_contract.py`, `scripts/show_q12.py`, and `EvalScorecard.pbip` validation) pass without credentials. In our demo tenant on `2026-12-09`, an authorized 60-prompt live A2A baseline (`15 questions × 2 non-admin Viewer roles × 2 targets × 1 repeat`, `capture_mode = "live_a2a"`, code-only checks) completed `60/60` turns and loaded into `eval_lh` + `EvalScorecard` (`Chat 60.0%` vs. `Declarative Agent 70.0%`, `+10.0 pp` verified 1-to-1 lift, `Source Audit Coverage 93.2%`, and `Run Release Status = Blocked — Permission Leak` after Chat disclosed out-of-scope figures to the regionally restricted Viewer on two Cross-IQ questions while the scoped Agent had `0` scope violations). Remaining release gates (full 3-repeat `180`-prompt run, tenant web-grounding setting verification, and an independent reviewer clean-checkout single-change before/after rerun) are tracked by owner in [Release checklist](release-checklist.md).

| Capability | Status | Evidence / notes |
|---|---|---|
| Offline contract regressions, schema v2.1.0, seed integrity, and Q12 replay | **Verified in CI** | Executable `tests/test_eval_contract.py`, `scripts/validate_repo.py`, `seed_contoso.py --verify`, and `scripts/show_q12.py` pass without credentials. |
| Contoso star schema, DAX truth builds (`nb_build_datasets`), and SharePoint canary playbook publishing | **Verified live** | Verified in our demo tenant via SemPy DAX execution and SharePoint upload. |
| Fabric Lakehouse 3-table core (`runs`, `answers`, `checks`) & 5-table deep-dive loads | **Verified live** | Verified in `eval_lh` with `committed_utc` gating, idempotent upserts, and both `live_a2a` (`60` answers) and `synthetic_fixture` (`30` answers) cohorts kept strictly separate. |
| Direct Lake Power BI report (`EvalScorecard`) & 2-tab Rayfin reviewer app deployment | **Verified live** | Verified live in the reviewer-only Fabric workspace with live DAX readback on both `live_a2a` and `synthetic_fixture` runs. |
| Microsoft Foundry `gpt-5-mini` built-in judges & custom `.prompty` rubric (`--evaluate-only`) | **Verified live** | Verified against demo Azure Foundry project with Entra auth (`az login`). |
| Live end-to-end M365 A2A Copilot Chat & Declarative Agent capture (`capture_mode = "live_a2a"`) | **Verified live (1-repeat 60-prompt baseline)** | Executed `60/60` complete live turns (`full_access` + regionally scoped Viewer × `chat` + `agent`, code-only) after tenant-admin WorkIQ Client App consent; `V1`–`V5` verified. Committed fixture files under `samples/` remain transparently labeled `capture_mode = "synthetic_fixture"` (no raw tenant logs or real IDs committed). Full 3-repeat `180`-prompt run and independent reviewer clean-checkout rerun remain open per [Release checklist](release-checklist.md). |

## 6. Combined telemetry checks (`T0`–`T9`)

Run [`deep-dives/combined-telemetry/day-one-checks.kql`](../deep-dives/combined-telemetry/day-one-checks.kql) in the `eval_telemetry` KQL database after configuring Agent 365 activity sync and Mirrored Azure Monitor (see [Combined Telemetry](../deep-dives/combined-telemetry/README.md)).

> **Demo-tenant live deployment status (`2026-12-21`):** The Azure OTLP stack, Fabric Workspace Identity connection, Mirrored Azure Monitor item, `eval_telemetry` Eventhouse, `nb_load_telemetry` + `pl_load_telemetry`, and the 3-tab Rayfin reviewer app are deployed. **Agent activity sync** is configured and exporting agent spans to Azure Monitor after a Microsoft 365 E7 license was assigned to the tenant's users (before that, the Agent 365 observability exporters API returned `HTTP 403` and **Set up storage** was disabled). Spans for the Contoso declarative agent were verified live in Log Analytics for three users, including both RLS-scoped test users. All 12 `eval_telemetry` functions are deployed, and checks `T0`–`T9` below are verified live against real spans and the live `SemanticModelLogs`.

| ID | Check | Status | Notes |
|---|---|---|---|
| `T0` | Agent activity sync **Test connection** to the OTLP endpoint | **Verified live (`2026-12-21`)** | "Connection successful"; the Application Insights OTLP data collection rule accepted the Agent 365 write. |
| `T1` | Declarative agent runs arrive in `OTelSpans` (and whether Copilot Chat turns appear) | **Verified live (`2026-12-21`)** | One `invoke_agent` root plus `chat` and `execute_tool` children per answer, agent type `DeclarativeAgent`, channel `M365Copilot`. Copilot Chat turns do not appear under an agent-scoped sync condition (not tested unscoped). |
| `T2` | `gen_ai.input.messages` and `gen_ai.output.messages` completeness vs. redaction/truncation | **Verified live (`2026-12-21`)** | Complete: prompts equal the `runevals` prompts and answers equal the `runevals` answers except for citation reference tokens. Requires **Include prompts and responses** in the sync. |
| `T3` | `execute_tool` spans emitted for Fabric semantic-model calls and argument contents | **Verified live (`2026-12-21`)** | Tool spans carry name, arguments, and result (for example `powerbimcp_DiscoverArtifacts`, `powerbimcp_AskPowerBI`, `Microsoft.Copilot.PowerBI`, `BingWebSearch`). `AskPowerBI` is called with a natural-language question, but its **result embeds the DAX it ran** (`QueriesRan[].DaxQuery`, JSON-escaped), which is what the exact `dax_text` tier matches. |
| `T4` | Caller identity emitted (`user.id` Entra object ID, `user.email` UPN, or both) | **Verified live (`2026-12-21`)** | Both are emitted on every span. |
| `T5` | Whether Copilot-originated `SemanticModelLogs` rows carry a shared request or conversation ID | **Verified live (`2026-12-17`, re-confirmed `2026-12-21`)** | `CorrelationId` and `OperationId` are unique per query and `ApplicationContext` holds only a dataset ID; tiered window linking is required. |
| `T6` | Whether `runevals` `a2a_conversation_id` equals `gen_ai.conversation.id` | **Verified live (`2026-12-21`)** | Equal for both test users, so `UseConversationId = true`. |
| `T7` | End-to-end ingestion lag (`TelemetryLag()`) for `OTelSpans` and `SemanticModelLogs` | **Verified live (`2026-12-21`)** | Mirrored `OTelSpans` trailed Log Analytics by about 4 minutes and `SemanticModelLogs` by about 2 minutes while turns were running. The loader's default `delay_minutes = 20` leaves comfortable margin. |
| `T8` | Mirrored `OTelSpans` schema (`Attributes` column) and cross-Eventhouse `DaxLogs()` read access | **Verified live (`2026-12-21`)** | The mirrored table exposes every column `AgentSpans` reads (`TimeGenerated`, `Name`, `SpanId`, `ParentSpanId`, `TraceId`, `EndTime`, `DurationMs`, `StatusCode`, `Attributes`, `ResourceAttributes`); `_ResourceId`, `_SubscriptionId`, and `Type` are omitted as documented. `DaxLogs()` unions both monitoring Eventhouses (certified and sandbox) with `HTTP 200`. |
| `T9` | Which method links each DAX query to an agent run | **Verified live (`2026-12-21`)** | Of 91 DAX queries linked across three users, 36 matched by exact `dax_text` and 55 (tool-metadata queries with no text) by `tool_window` (`high`); none were ambiguous in sequential runs. Before the fix described below, `dax_text` matched 0 of 39 `AskPowerBI` spans. |

**Findings from live spans (`2026-12-21`):**

- A Mirrored Azure Monitor item created before any data existed kept its creation-time `lastSyncDateTime` and listed no tables for 55 minutes of continuous traffic. One **Refresh Catalog Metadata** call made `OTelSpans`, `OTelResources`, and `Usage` appear within a minute; `OTelEvents` stays absent because the agent emits no events.
- `TraceId` is empty on every Agent 365 span (children reference the root through `ParentSpanId`), so `AgentSpans` derives the run key from the root span's ID.
- `chat` and `execute_tool` spans are instants stamped at completion (duration `0`). A symmetric `± 2s` window around the raw tool stamp matched none of the 25 DAX queries from three runs; estimating each span's start from the previous span's stamp matched all 25, and the estimated model plus tool time equals the run's total time. Model and tool timings are therefore estimates; reported durations always win.
- The agent calls a Web search tool (`BingWebSearch`) in some runs, so keep `web_grounding_status` as `unverified` unless you verify the tenant setting.
- The exact `dax_text` tier matched **0 of 39** `AskPowerBI` spans as first written, for two reasons: the tool result escapes quotes and apostrophes as `\u0022` / `\u0027`, and `SemanticModelLogs` text can end with `[WaitTime: N ms]`. Fixing both matched 35 of 39 (the other 4 ran no DAX).
- **Parallel sessions (`2026-12-21`):** three `runevals` sessions ran at the same moment as one test user (two with the identical question, one with a different question). All three evaluation turns linked to their own agent run by exact `conversation_id`. For DAX, the different-question session's answer query was attributed by `dax_text` (`matched`); the two identical-question sessions issued the same DAX, so those queries were `ambiguous_overlap` and refused; tool-metadata queries were `ambiguous_overlap` for all three. Nothing was attributed to the wrong run.
