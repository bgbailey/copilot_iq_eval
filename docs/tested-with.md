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

## 6. Combined telemetry checks (`T1`–`T8`)

Run [`deep-dives/combined-telemetry/day-one-checks.kql`](../deep-dives/combined-telemetry/day-one-checks.kql) in the `eval_telemetry` KQL database after configuring Agent 365 activity sync and Mirrored Azure Monitor (see [Combined Telemetry](../deep-dives/combined-telemetry/README.md)).

> **Demo-tenant live deployment status (`2026-12-17`):** Azure OTLP stack (`rg-contoso-agent-telemetry`, Log Analytics workspace, Application Insights, OTLP DCE/DCR, and `Monitoring Metrics Publisher` RBAC for `Agent365Observability`), Fabric Workspace Identity connection, Mirrored Azure Monitor item (`azmon_agent_telemetry`), `eval_telemetry` Eventhouse, `nb_load_telemetry` + `pl_load_telemetry` (`trace_turns`, `trace_spans`, `telemetry_health` in `eval_lh`), and the upgraded 3-tab Rayfin reviewer app are all deployed and verified live. Only **Step 3 (`Agent activity sync`)** is blocked in our demo tenant (`HTTP 403` on the Agent 365 observability exporters API with **Set up storage** disabled) pending a **Microsoft Agent 365** or **Microsoft 365 E7** license.

| ID | Check | Status | Notes |
|---|---|---|---|
| `T1` | Declarative agent runs arrive in `OTelSpans` (and whether Copilot Chat turns appear) | Blocked — awaiting Agent 365 / E7 license | `Agent activity sync` appears under `Agents → Settings` for Global Admin, but exporter setup requires an Agent 365 / Microsoft 365 E7 license in the demo tenant. |
| `T2` | `gen_ai.input.messages` and `gen_ai.output.messages` completeness vs. redaction/truncation | To verify (after `T0`/`T1`) | Confirms whether prompt-based turn linking tiers fire once OTLP spans arrive. |
| `T3` | `execute_tool` spans emitted for Fabric semantic-model calls and argument contents | To verify (after `T0`/`T1`) | Confirms whether `dax_text` and `tool_window` tiers fire once OTLP spans arrive. |
| `T4` | Caller identity emitted (`user.id` Entra object ID, `user.email` UPN, or both) | To verify (after `T0`/`T1`) | Confirms `TestUsers()` mapping for `prompt_user_window` and `user_window`. |
| `T5` | Whether Copilot-originated `SemanticModelLogs` rows carry a shared request or conversation ID | **Verified live (`2026-12-17`)** | Queried live `DaxQueries()` from `eval_telemetry` across certified and sandbox monitoring Eventhouses (`OperationId`/`CorrelationId` logged, no Copilot conversation ID); confirms tiered window linking is required. |
| `T6` | Whether `runevals` `a2a_conversation_id` equals `gen_ai.conversation.id` | To verify (after `T0`/`T1`) | Keep `UseConversationId = false` unless exact match passes. |
| `T7` | End-to-end ingestion lag (`TelemetryLag()`) for `OTelSpans` and `SemanticModelLogs` | To verify (after `T0`/`T1`) | Tunes `delay_minutes` and `pending_minutes`. |
| `T8` | Mirrored `OTelSpans` schema (`Attributes` column) and cross-Eventhouse `DaxLogs()` read access | **Partial (`2026-12-17`)** | Cross-Eventhouse `DaxLogs()` verified live (`HTTP 200`) from `eval_telemetry` to Workspace Monitoring; `OTelSpans` shortcut registration awaits first ingested spans after `T0`. |

## 7. Hosted Power BI authoring MCP checks (`A1`–`A6`, `2026-12-21`)

Verified live for [Act 6 of the Microsoft IQ demo](../deep-dives/microsoft-iq-demo/README.md#builder-client-act-6) with the hosted server `powerbi-authoring-hosted` v0.6.0 (preview) and GitHub Copilot CLI 1.0.126-4, signed in as a workspace Admin.

| ID | Check | Status | Notes |
|---|---|---|---|
| `A1` | Hosted server accepts the demo admin's Entra token; lists its tools | **Verified live** | 19 tools (database, model, table, column, measure, relationship, partition, connection, calculation group, calendar, function, named expression, query group, user hierarchy, perspective, culture, object translation, security role and DAX query operations). |
| `A2` | Connect to a Fabric semantic model by ID; list measures; run DAX | **Verified live** | `ConnectFabric`, `measure_operations List` and `dax_query_operations Execute` all succeeded against the certified models. |
| `A3` | Add, validate and delete measures on a certified model | **Verified live** | Two measures added, validated with DAX, then deleted. The model definition matched the pre-change export except for the `PBI_ProTooling` annotation. |
| `A4` | Copilot CLI drives the change end to end through [`authoring_mcp_bridge.py`](../deep-dives/microsoft-iq-demo/authoring_mcp_bridge.py) | **Verified live** | One prompt, about one minute: connect, list, create two measures, validate. A follow-up turn changed a measure definition. The first launch after a cold start timed out connecting (60 s); the next launches connected. |
| `A5` | The agent uses a new measure | **Partial** | Used within minutes when the measure is named in the question. For unnamed questions it ignored the new measures for about 25 minutes in one run and used them about 12 minutes after creation in another. |
| `A6` | Row-level security from the authoring session | **Partial** | `dax_query_operations` with `impersonation.roles = ["RegionScope"]` works (zero rows for a user not in the mapping table). Impersonating a user by UPN failed with a permissions error. |
| `A7` | Cowork reads the certified model through its default Fabric IQ plugin | **Verified live** | Needs a spending policy that selects Cowork. One read-only task on the `Sales Analytics - Evaluation Demo` report finished in 27 seconds and matched the model (FY2027 Q1 gross revenue $3,749,556 vs $3,502,127, +7.1%, by region). Only the admin user was exercised; row-level security for the East-scoped user in Cowork is not verified. |
| `A8` | Cowork chains Fabric IQ, Work IQ and Web IQ in one task, then creates a deck | **Verified live** | Same task, four turns: regional revenue (27 s); actual vs plan with the Operating Plan and both playbook versions read from SharePoint (40 s; Central +7.75%, International -9.29%, total +0.39%); public context with web citations and a source-quality ranking, re-querying the model (20 s; Bikes by region confirmed with read-only DAX); a four-slide PowerPoint saved to OneDrive in about four minutes, with a source on every slide and every figure matching the verified values. Not sent or shared. |
| `A9` | The [20-minute version](../deep-dives/microsoft-iq-demo/README.md#20-minute-version) prompts run as written | **Verified live** | In one fresh Chat thread: the Fabric prompt with the "fresh live query" sentence (exact values, 7.1% rounded), the plan and policy prompt (table matches; Central and International escalate; conditional date labelled unverified) and the CFO fallback (five labelled parts, two actions). Without the Fabric prompt's extra sentence Chat answered from a saved deck. The Service Operations prompt with the measure absent: Chat said the measure was missing, gave the Sev1 counts (17 in total) and applied OPS-REL-101 to name West. In Cowork, the four prep prompts ran in 26 s, 59 s, 38 s and about seven minutes; the web query shown was generic. |
| `A10` | A Cowork-built deck in OneDrive can displace the model as Chat's source | **Verified live** | After `FY2027 Q1 Regional Finance Desk Review.pptx` was saved, the plain "Using the certified Sales Analytics model..." prompt was answered from the deck ("rather than a fresh live query"). Asking for a fresh live query returned the model's exact figures. A Cowork run told to avoid existing decks also skipped it. Copilot reopens in the last-used mode, so the presenter must click Chat first. |
| `A11` | A newly added measure is visible to Copilot straight away | **No, not straight away** | Two measures were added to `Service Operations` and persisted (a TMDL definition fetch shows both; DAX returns West 8 `Review required`). Fourteen minutes later Chat, the Contoso Commercial Insights agent and Cowork's Fabric IQ plugin all reported the measure as missing. Chat answered with a policy-derived status labelled as not model-reported; the agent and Cowork listed counts only. Re-tested about four and a half hours after deployment, Chat queried the measure and returned its statuses (West `Review required`, the other three `Within threshold`). Earlier runs picked a new measure up after 5 to 25 minutes, so add measures the day before and re-test before showing them. On 2026-12-22 the agent answered the plain question "Which regions need a reliability review for Sev1 incidents in FY2027 Q1?" from the measure (West only), without being told its name. |
| `A12` | Chat adds public context to a model-backed finding and keeps internal figures out of web searches | **Verified live** (`2026-12-22`) | Appended to the Fabric and plan thread, the web prompt in the [20-minute version](../deep-dives/microsoft-iq-demo/README.md#20-minute-version) re-queried the model (International Bikes $176,712.13 vs $196,710.06, -10.17%), cited three public sources whose figures matched when opened, weighted them below the model data and ran two generic searches, shown under "Reasoned for ... > Searches". One sentence divided the year-over-year change by the plan gap; presenters should not quote it. Web results vary by day. |
| `A13` | A Fabric data app built from a Cowork brief reads the certified model as the signed-in user and records updates | **Verified live** (`2026-12-22`) | The pre-run Cowork task wrote the brief in 22 s without building anything. The [escalation tracker](../deep-dives/microsoft-iq-demo/escalation-tracker/README.md) (Rayfin SDK and CLI 1.36.2, `fabric-semanticmodel` connector, delegated auth) deployed with `rayfin up` using a Power BI audience token in `RAYFIN_TOKEN`, so no interactive sign-in. In the app: regional figures and the International category and bike-line drill-down matched the model, and a saved Central update showed the signed-in author, accepted by the `claims.email` create policy. The embedded browser panel blocks the sign-in pop-up; Edge works. A viewer restricted by row-level security was not tested. |
| `A14` | A business user can build an app in Cowork that reads the semantic model live | **Verified live** (`2026-12-22`), after an admin change | With the default connector policy, Cowork built nothing live: it reported that data policy blocks the Power BI query action (the curated rule allows the connector but not **Run a query against a dataset**). After an administrator took over the rule and allowed only that action, the same task switched to a live read; the preview showed a **Live** badge, the read time, $3,749,555.57 against the $3,735,000 plan and the same regional flags as the model. Cowork took about 8 minutes for the first attempt, 3 for a snapshot build and 9 to switch to live, including the Power BI connection prompt. The app was not published; a single clean-prompt build after the change was not timed. |

Findings: authoring writes appear in `SemanticModelLogs` as `CommandBegin`/`CommandEnd` with `ApplicationName = MCP-PBIModeling-Public`, which separates them from Copilot's own queries. In Copilot Chat, discount and return rates were computed ad hoc from raw columns without any new measure. Cowork's Fabric IQ plugin is read-only, and there is no Cowork connector for the authoring MCP.
