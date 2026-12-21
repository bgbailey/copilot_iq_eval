# Combined Telemetry: Agent Traces, DAX, and Evaluation Results in One Fabric View

This optional deep dive connects **Microsoft Agent 365 activity sync** (OpenTelemetry spans in Azure Monitor Application Insights) with **Microsoft Fabric Workspace Monitoring** (`SemanticModelLogs`) and your evaluation results in `eval_lh` — without copying Azure Monitor logs into a second store.

For every declarative agent answer, reviewers can inspect what the agent received and returned, which model and tools ran, which semantic model executed which DAX under which test user, how long each hop took, and how confident each link is.

See [docs/tested-with.md](../../docs/tested-with.md) for tested versions and live verification checks (`T1`–`T9`), and [docs/plans/combined-telemetry.md](../../docs/plans/combined-telemetry.md) for the full design and step-by-step deployment reference.

![Combined telemetry architecture](../../docs/architecture/combined-telemetry.png)

## Files in This Folder

- [`eval_telemetry.kql`](eval_telemetry.kql) — Twelve KQL functions for the `eval_telemetry` KQL database in your reviewer workspace (`TelemetryConfig`, `TestUsers`, `DaxLogs`, `AgentSpans`, `AgentRuns`, `DaxQueries`, `TraceDaxLinks`, `FullTrace`, `TelemetryLag`, `TurnTraceLinks`, `TurnSpans`, and `TurnDaxLinks`).
- [`day-one-checks.kql`](day-one-checks.kql) — Nine verification queries (`T1`–`T9`) to confirm emitted OpenTelemetry attributes, tool spans, caller identity, lag, cross-Eventhouse DAX access, and which method links DAX to each run in your demo tenant.

## What You Get

- **Zero-copy Azure Monitor mirroring:** **Mirrored Azure Monitor** exposes `OTelSpans` and `OTelResources` (and `OTelEvents` when your agent emits events) from Log Analytics inside Fabric as OneLake shortcuts on the `eval_telemetry` Eventhouse.
- **Single-place KQL correlation:** `eval_telemetry` queries `SemanticModelLogs` in the model workspace's monitoring Eventhouse via a cross-Eventhouse query (`cluster().database()`) and joins evaluation turn → agent run → tool call → DAX query.
- **Three scalar Lakehouse tables:** `nb_load_telemetry` (triggered after a delay by `pl_load_telemetry`) writes `trace_turns`, `trace_spans`, and commit-last `telemetry_health` into `eval_lh`.
- **Reviewer App visibility:** `deep-dives/reviewer-app/` adds a **Telemetry** tab and a per-answer **Trace** panel on **Results**, while leaving `gate.json` and the Power BI `EvalScorecard` untouched.

Copilot Chat turns are recorded as `not_applicable` unless check `T1` confirms Chat turns appear in synced spans.

## How Links Are Made

No single trace ID spans `runevals`, Agent 365, and Power BI `SemanticModelLogs`. Every link records its `match_method`, `confidence`, and `status`, and ambiguous candidates are refused rather than guessed.

![How an answer is linked to its DAX](../../docs/architecture/correlation-model.png)

### Evaluation Turn to Agent Run

Candidates must start inside `[turn_start_utc - 3s, turn_end_utc + 3s]` and must not belong to a different known user. The highest-ranked tier wins:

| Rank | `match_method` | Rule | `confidence` | Active |
|---|---|---|---|---|
| 1 | `conversation_id` | `a2a_conversation_id` equals `gen_ai.conversation.id` | `exact` | On by default (`UseConversationId = true`) because `T6` passed in the demo tenant; set it to `false` if `T6` fails in yours |
| 2 | `prompt_user_window` | Normalized golden question appears in `gen_ai.input.messages` for the same test user | `high` | Always |
| 3 | `prompt_window` | Normalized golden question appears when no user identity was reported | `high` | Always |
| 4 | `user_window` | Same test user when messages are redacted or truncated | `medium` | Always |
| 5 | `window_only` | Sequential single-turn fallback when neither user nor message text is reported | `low` | Always |

Two candidates at the winning tier, or one trace claimed by two turns, produce `ambiguous_overlap` with no link.

### Agent Run (or Turn) to DAX Query

`ExecutingUser` must match the turn's test user, and `[QueryStartUtc, QueryEndUtc]` must overlap the window:

| Rank | `match_method` | Window | `confidence` |
|---|---|---|---|
| 1 | `dax_text` | `execute_tool` span whose arguments or result contain the normalized DAX text (JSON escapes such as `\u0022` removed, the log's `[WaitTime: N ms]` suffix ignored) | `exact` |
| 2 | `tool_window` | `execute_tool` span padded by `± 2s` (both server clocks), using the span's estimated start (see [What the Live Tenant Showed](#what-the-live-tenant-showed)) | `high` |
| 3 | `agent_window` | `invoke_agent` span padded by `± 2s` when no tool window contains the query | `medium` |
| 4 | `turn_window` | Client turn window padded by `± 3s` when no trace linked (same rule as [Trace the Answer](../trace-the-answer/README.md)) | `medium` |

A query goes to the runs or turns with the **best evidence**: an exact `dax_text` match beats an overlapping time window. Equal best evidence in two runs or turns marks the query `ambiguous_overlap`, and it is never attributed.

### Parallel Sessions

Two sessions by the same user at the same time are separable, but not always for every query:

| What you ran | Evaluation turn → agent run | DAX → run |
|---|---|---|
| Sessions with **different questions** | Exact (`conversation_id`): every run has its own conversation, correlation, request, and session ID | The query that carries the answer is attributed by `dax_text`; tool-metadata queries (no text to match) are `ambiguous_overlap` while the windows overlap |
| Sessions with the **identical question** | Exact (`conversation_id`) | Both sessions ran the same DAX, so those queries are `ambiguous_overlap` and refused |
| **Different users** in parallel | Exact | Separated by `ExecutingUser`, so no ambiguity |
| **Non-agent** DAX by the same user (for example a report open in a browser) | Not part of any run | Attributed to a run if it falls inside a window and no text match contradicts it; it cannot be told apart. Use dedicated test accounts that do nothing else, as the guardrails below require |

`SemanticModelLogs` carries no request or conversation ID, so the DAX text is the only per-query fingerprint.

### Status Words and Duration Rules

- **Statuses:** `matched_unique`, `matched`, `ambiguous_overlap`, `none_observed`, `telemetry_pending` (no run yet inside `pending_minutes`), `telemetry_unconfigured`, and `not_applicable`.
- **Durations only:** Never subtract a server timestamp from a client timestamp. `model_ms`, `tool_ms`, and `dax_ms` use interval unions so parallel calls are not double-counted; `dax_cpu_ms` is summed separately because multi-core VertiPaq scans can exceed wall time.

## What the Live Tenant Showed

These behaviors were observed on real Agent 365 spans and are why the KQL looks the way it does. Re-run [`day-one-checks.kql`](day-one-checks.kql) in your tenant to confirm them.

| Observation | Consequence in the functions |
|---|---|
| Spans follow the GenAI conventions: one `invoke_agent` root per answer plus `chat` and `execute_tool` children, with `gen_ai.agent.name`, `user.id`, `user.email`, `gen_ai.conversation.id`, and the prompts, answers, tool arguments, and tool results (when **Include prompts and responses** is on). | `AgentSpans` flattens exactly these attributes. |
| `TraceId` is **empty** on every span. Children reference the root through `ParentSpanId`. | `AgentSpans` derives `TraceId` from the root span's ID when the source value is blank, so `AgentRuns`, `FullTrace`, and the turn links still group one run per answer. |
| `execute_tool` and `chat` spans are instants stamped when the call **completes** (`DurationMs = 0`). The Power BI DAX they trigger ran seconds earlier. | `AgentSpans` estimates each instant span's start from the previous span's stamp in the same run (runs are sequential), so tool windows contain the DAX they triggered and the model, tool, and DAX timings in the Telemetry tab are meaningful. The values are estimates; a reported duration always wins. A symmetric `± 2s` window around the raw tool stamp missed every query. |
| The agent's Power BI tool (`AskPowerBI`) is called with a **natural-language question**, but its **result embeds the DAX it ran** (`QueriesRan[].DaxQuery`), with JSON escapes such as `\u0022` and `\u0027`. The logged DAX can end with `[WaitTime: N ms]`. | The `dax_text` tier compares letters and digits only, after removing the `\u00xx` escapes and the `[WaitTime]` suffix. Without those two steps it matched 0 of 39 tool spans; with them it matched 35 of 39 (the other 4 ran no DAX). Tool-metadata queries (for example `COLUMNSTATISTICS`) carry no text and stay `tool_window`. |
| `SemanticModelLogs` DAX carries no request or conversation ID (`CorrelationId` and `OperationId` are unique per query; `ApplicationContext` holds only a dataset ID). | Linking DAX is by test user plus DAX text, then time window, as designed. |
| The `runevals` A2A conversation ID in the CLI log equals `gen_ai.conversation.id`. | `UseConversationId = true` gives exact evaluation turn → agent run links. |

## Condensed Setup

Full step-by-step instructions live in [Part B of the implementation plan](../../docs/plans/combined-telemetry.md#6-part-b-deploy-to-the-demo-tenant):

1. **Create OTLP Application Insights:** Create resource group `rg-contoso-agent-telemetry` in your Fabric capacity's region and create `appi-contoso-agent-telemetry` with **OTLP support** turned **On**, then copy the **Traces** endpoint, data collection rule (DCR) resource ID, and Log Analytics workspace ID.
2. **Grant Agent 365 write access:** Assign **Monitoring Metrics Publisher** on the DCR to the `Agent365Observability` service principal (sometimes displayed as `maven-prod`).
3. **Enable Agent 365 activity sync:** As a Global Administrator in the Microsoft 365 admin center (**Agents → Settings → Agent activity sync → Set up storage**), paste the Traces endpoint, select **Test connection** (`T0`), add the condition **Agent name is** and pick your Contoso declarative agent from the list (the sync stores the agent's catalog ID), tick **Include prompts and responses**, and save. In the demo tenant, **Set up storage** and the exporters API stayed unavailable until an Agent 365-capable license (Microsoft 365 E7) was assigned to the tenant's users.
4. **Emit smoke-test telemetry first:** Mirrored Azure Monitor has no historical backfill, and it lists a table only after data keeps flowing into it (usually within about 15 minutes). Run a sequential (`--concurrency 1`) Q12 smoke test for the agent target for each test user and confirm `OTelSpans` receives `invoke_agent` rows in Log Analytics before creating the mirror. If you already created the mirror, call **Refresh Catalog Metadata** (see step 7 of the plan) so it discovers the tables.
5. **Prepare Fabric:** Enable the **Mirrored catalog item** tenant setting, create a workspace identity on the reviewer workspace, and note the model workspace monitoring Eventhouse Query URI and database name.
6. **Create `eval_telemetry` and `azmon_agent_telemetry`:** Create the `eval_telemetry` Eventhouse in the reviewer workspace, create the **Mirrored Azure Monitor** item (`azmon_agent_telemetry`) authenticated with **Workspace identity** (recommended for same-tenant deployments) or OAuth, select `OTelSpans` and `OTelResources` (plus `OTelEvents` if your agent emits events), and add them as OneLake shortcuts / external Delta tables in `eval_telemetry` keeping their exact source names.
7. **Deploy functions and run `T1`–`T9`:** Copy `eval_telemetry.kql` to a local git-ignored `eval_telemetry.deploy.kql`, substitute real placeholders (`<agent-name>`, test user UPNs/object IDs, `<monitoring-query-uri>`, `<monitoring-database>`), execute each `.create-or-alter function` command in `eval_telemetry`, and run [`day-one-checks.kql`](day-one-checks.kql).
8. **Deploy loader and create tables:** Deploy `fabric/nb_load_telemetry.Notebook/` and `fabric/pl_load_telemetry.DataPipeline/`, run `nb_load_telemetry` with `setup_only = True` so `trace_turns`, `trace_spans`, and `telemetry_health` exist in `eval_lh`'s SQL analytics endpoint, run a live `--concurrency 1` agent evaluation, run `pl_load_telemetry`, and redeploy `deep-dives/reviewer-app/`.

## Reading the Telemetry Tab and Trace Panel

- **Telemetry tab:** Displays the committed `telemetry_health` status and source lag, six summary figures (linked traces, linked DAX, certified-model hits and decoy hits, median agent time, p95 client time, median tokens), stacked latency by question (`model_ms`, non-DAX `tool_ms`, `dax_ms`, `other_agent_ms`, `client_overhead_ms`), and correlation health counts.
- **Trace panel (on Results):** Expanding any agent answer displays the timing header, horizontal span bars (`agent`, `model`, `tool`, `dax`), DAX cards with model name, duration, VertiPaq CPU time, decoy badges, match method and confidence, plus what the agent received and returned alongside `prompt_matches_answer` and `response_matches_answer` checks.

## Guardrails, Cost, and Clean-Up

- **Synthetic test accounts only:** Activity sync captures full prompts and answers; scope the sync condition to the evaluation agent and follow [Production Monitoring](../production-monitoring/README.md) guardrails before observing real employees.
- **Workspace boundary:** Azure RBAC and Log Analytics table permissions do not travel into Fabric. Keep `eval_lh`, `azmon_agent_telemetry`, `eval_telemetry`, and the reviewer app strictly inside the reviewer-only workspace.
- **No identities in the UI or Git:** Keep UPNs, object IDs, and `*.deploy.kql` out of Git; the reviewer app surfaces access levels (`full_access`, `emea`) rather than personal UPNs.
- **Cost control:** Leave OneLake shortcut query acceleration **off** for demo volumes to avoid cache storage charges; pause the Fabric capacity when idle, shorten Log Analytics demo retention, and turn off or narrow the sync between demos. **Never delete Fabric workspaces, Lakehouses, semantic models, or Eventhouses.**
