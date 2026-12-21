# Combined telemetry: agent traces, DAX and evaluation results in one Fabric view

Implementation and deployment plan for GitHub Copilot · repository `copilot_iq_eval` · prepared 15 December 2026

> **How to use this file.** Save it in the repository as `docs/plans/combined-telemetry.md` and put the two diagrams beside the existing ones in `docs/architecture/`. Then give it to GitHub Copilot: Part A (section 5) changes the repository, and Part B (section 6) deploys the result to the demo tenant. Read `AGENTS.md` first; its rules win over anything in this file.

![Combined telemetry architecture](../architecture/combined-telemetry.png)

## 1. What we are adding and why

Today the accelerator scores what Copilot answered, and the Trace the Answer deep dive links each turn to DAX by matching `ExecutingUser` and the client turn window. That link is a windowed candidate association, because `SemanticModelLogs` carries no Copilot conversation or request ID.

This change adds the missing middle of the story for the declarative agent:

- **Microsoft Agent 365 activity sync (preview)** streams every agent run as OpenTelemetry spans to Application Insights in the demo Azure subscription. One run is one trace: the prompt the agent received (`gen_ai.input.messages`), the answer it returned (`gen_ai.output.messages`), each model call with tokens, each tool call with its arguments and result, and errors.
- **Mirrored Azure Monitor (preview)** exposes those Log Analytics tables in Fabric without copying them. We add `OTelSpans`, `OTelEvents` and `OTelResources` as OneLake shortcuts to a new `eval_telemetry` KQL database in the reviewer workspace.
- **KQL functions in `eval_telemetry`** read `SemanticModelLogs` from the workspace monitoring Eventhouse with a cross-Eventhouse query and join evaluation turn → agent run → tool call → DAX query. Every link records how it was made and how confident it is.
- **A new notebook, `nb_load_telemetry`,** runs those functions for each evaluation run and writes three scalar tables to `eval_lh`.
- **The reviewer app** gains a Telemetry tab and a Trace panel: latency breakdown, trace coverage, certified-model evidence, tokens and correlation health, next to pass or fail.

For every agent answer a reviewer can then see what the agent received and returned, which tools it called, which semantic model ran which DAX as which test user, how long each hop took, and how sure we are about each link.

### Scope

| In scope | Out of scope |
|---|---|
| Declarative agent target (`agent/basic/` and `agent/advanced/`) | Real users' production telemetry (see the production monitoring guardrails) |
| Synthetic Contoso test users in the demo tenant | Changes to the release gate or `gate.json` |
| A third tab and a Trace panel in `deep-dives/reviewer-app/` | Changes to the Power BI `EvalScorecard` |
| One KQL file, one notebook, one pipeline | New packages, test frameworks, workflows or linters |

The Copilot Chat target is marked `not_applicable` unless check T1 shows Copilot Chat turns in the synced spans. Chat keeps the windowed DAX correlation from Trace the Answer.

## 2. Architecture

The diagram above shows the target. The numbered flow:

| Step | From → to | What moves | Typical delay | Status (15 Dec 2026) |
|---|---|---|---|---|
| 1 | `runevals` → declarative agent | Golden question, as a test user, with `--concurrency 1` | Seconds | Evaluations CLI is a preview package |
| 2 | Agent → Power BI semantic model | DAX runs under the test user's identity; workspace monitoring logs it in `SemanticModelLogs` | 30 to 180 seconds to appear | Workspace monitoring: preview |
| 3 | Agent 365 → Application Insights | OTLP spans with prompt, answer, model and tool calls | A few minutes | Agent activity sync: preview |
| 4 | Log Analytics → Mirrored Azure Monitor → `eval_telemetry` | OneLake shortcuts to the same Delta Parquet storage, zero copy | Matches Azure Monitor latency | Mirror Azure Monitor: preview |
| 5 | `nb_load_telemetry` → `eval_telemetry` → `eval_lh` | KQL joins for one run; results as scalar Delta tables | Run 20 minutes after the evaluation run | Generally available Fabric items |
| 6 | `eval_lh` → reviewer app | `fabric-sqlanalytics` connector, existing `evals` binding | Minutes | Fabric apps: generally available |

How the three records are linked is shown on the second diagram and described in section 4.

![How an answer is linked to its DAX](../architecture/correlation-model.png)

## 3. Design decisions

Keep these unless a day-one check (section 7) says otherwise.

| ID | Decision | Why |
|---|---|---|
| D-T1 | Read Azure Monitor data in place through Mirrored Azure Monitor and OneLake shortcuts. | No export pipeline and no second copy; the DCR "send to a Fabric destination" feature retires on 1 September 2026. |
| D-T2 | Do every join in one place, the `eval_telemetry` KQL database. | Mirrored tables arrive as shortcuts; `SemanticModelLogs` is read with `cluster().database()`; nothing is copied to join. |
| D-T3 | The notebook passes each run's turns to the KQL functions as an inline `datatable`. | Same pattern as Part 2 of `dax_by_test_account.kql`; no lakehouse shortcut and no ordering problem on the first run. |
| D-T4 | The reviewer app reads only `eval_lh`. | It keeps its single `evals` connector; Fabric apps connectors cover lakehouses, warehouses, SQL databases and semantic models, so results land in `eval_lh`. |
| D-T5 | Tiered correlation that never guesses. | Every link stores `match_method`, `confidence` and a status; ambiguous candidates are refused, not picked. |
| D-T6 | Reuse the Trace the Answer status words. | `matched_unique`, `matched_multi`, `ambiguous_overlap`, `none_observed`, plus `telemetry_pending`, `telemetry_unconfigured` and `not_applicable`. |
| D-T7 | Compare clocks only as durations. | The existing rule stands: never subtract a server timestamp from a client timestamp. |
| D-T8 | Stay lightweight. | One KQL file, one notebook, one pipeline and changes inside the existing reviewer app. |
| D-T9 | Keep identities out of the app. | UPNs and object IDs stay in the reviewer-only workspace; the app shows access levels. |

## 4. Correlation model

### 4.1 Keys each source carries

| Record | Where it comes from | Keys used |
|---|---|---|
| Evaluation turn | `runevals` output and `turn_timings.json` in `eval_lh` `Files/runs/<run_id>/` | Test user UPN, client start and end, golden question text, `a2a_conversation_id`, `a2a_request_id` |
| Agent run | `OTelSpans` through the Mirrored Azure Monitor shortcut | `TraceId` (one run; derived from the root span's ID when the source value is blank), `gen_ai.conversation.id`, `user.id` (Entra object ID), `user.email` (UPN, optional), `gen_ai.input.messages`, span start and duration |
| Tool call | `execute_tool` spans in the same trace | Span window, `gen_ai.tool.name`, `gen_ai.tool.type`, `gen_ai.tool.call.arguments`, `gen_ai.tool.call.result` |
| DAX query | `SemanticModelLogs` in the workspace monitoring Eventhouse | `ExecutingUser`, `Timestamp` (query end) minus `DurationMs`, `EventText`, `ItemName`, `CorrelationId`, `ApplicationContext` |

The Agent 365 attribute reference names `gen_ai.conversation.id` the primary join key for a run and makes `user.id` mandatory on `invoke_agent`. Which attributes Microsoft 365 Copilot declarative agents actually emit is what checks T1 to T6 confirm.

### 4.2 Turn to agent run

A candidate run must start inside the turn window, `[turn start − 3 s, turn end + 3 s]`, and must not belong to a different known user. The best tier wins.

| Rank | `match_method` | Rule | `confidence` | Switched on |
|---|---|---|---|---|
| 1 | `conversation_id` | `a2a_conversation_id` equals `gen_ai.conversation.id` | exact | On by default (`UseConversationId = true`) because check T6 passed in the demo tenant; set it to `false` if T6 fails in yours |
| 2 | `prompt_user_window` | The normalized golden question appears in the run's input messages, same test user | high | Always |
| 3 | `prompt_window` | Question appears; the platform reported no user | high | Always |
| 4 | `user_window` | Same test user, question not visible (redacted or truncated) | medium | Always |
| 5 | `window_only` | No user and no question; relies on one turn in flight at a time | low | Always |

Two candidates at the best tier, or one run claimed by two turns, gives `ambiguous_overlap` and no link.

### 4.3 Agent run (or turn) to DAX

`ExecutingUser` must be the turn's test user, and the query interval `[Timestamp − DurationMs, Timestamp]` must overlap the window.

| Rank | `match_method` | Window | `confidence` | Notes |
|---|---|---|---|---|
| 1 | `dax_text` | A tool span whose arguments or result contain the same DAX (compared as lowercase letters and digits, with JSON escapes such as `\u0022` removed and the log's `[WaitTime: N ms]` suffix ignored) | exact | The Power BI tool result embeds the DAX it ran (check T3) |
| 2 | `tool_window` | `execute_tool` span ± 2 s, where the span's start is estimated from the previous span's stamp (tool spans are instants stamped at completion) | high | Both clocks are server-side |
| 3 | `agent_window` | `invoke_agent` span ± 2 s | medium | No tool window contains the query |
| 4 | `turn_window` | Client turn window ± 3 s | medium | No linked trace; the same rule as Trace the Answer |

A query that fits more than one turn is `ambiguous_overlap` and is not attributed.

### 4.4 Status words

| Status | Applies to | Meaning |
|---|---|---|
| `matched_unique` | Turn → run | Exactly one run at the best tier, claimed by no other turn |
| `matched` / `ambiguous_overlap` | DAX query | Attributed to one turn, or refused because it fits several |
| `none_observed` | Turn → run | Telemetry was checked after the pending window and no run fits |
| `telemetry_pending` | Turn → run | No run yet and the turn ended less than `pending_minutes` ago |
| `telemetry_unconfigured` | Run | Shortcuts, functions or access are missing; the message says which |
| `not_applicable` | Turn | Copilot Chat target, or a `synthetic_fixture` capture |

### 4.5 Latency, from durations only

All values are milliseconds. Unions merge overlapping intervals, so parallel spans are counted once.

| Measure | Definition |
|---|---|
| `client_ms` | Turn duration on the workstation clock (`acquisition_ms`) |
| `agent_ms` | `invoke_agent` span duration |
| `model_ms` | Union of `chat` span intervals |
| `tool_ms` | Union of `execute_tool` span intervals |
| `dax_ms` | Union of linked DAX intervals; `dax_cpu_ms` is the sum of `CpuTimeMs`, kept separate |
| `other_agent_ms` | `agent_ms` minus the union of model and tool time, never below zero |
| `client_overhead_ms` | `client_ms` minus `agent_ms`, never below zero (network, client and service hops) |

`CpuTimeMs` can exceed `DurationMs` on multi-core scans, and warm cache hits often log 0 ms or 15.6 ms; the Trace the Answer guide explains both.

## 5. Part A: repository changes (for GitHub Copilot)

Work on a branch named `feat/combined-telemetry`. Follow `AGENTS.md`: synthetic Contoso data only, placeholders such as `<workspace-id>` instead of real IDs, plain-English docs, no new packages, test frameworks, workflows, linters or Makefiles.

### 5.1 File map

| Path | Action | Purpose |
|---|---|---|
| `deep-dives/combined-telemetry/README.md` | Add | The deep dive: what you get, both diagrams, setup (section 6 of this plan, condensed), how links are made, reading the Telemetry tab, guardrails, clean-up |
| `deep-dives/combined-telemetry/eval_telemetry.kql` | Add | All KQL functions (section 5.2), with placeholders |
| `deep-dives/combined-telemetry/day-one-checks.kql` | Add | Checks T1 to T8 (section 7) |
| `fabric/nb_load_telemetry.Notebook/` | Add | Loader notebook (section 5.3), same Git format as the other notebooks |
| `fabric/pl_load_telemetry.DataPipeline/` | Add | Wait, then run the notebook (section 5.5) |
| `fabric/README.md` | Edit | Add the notebook, the pipeline and the three tables; note that `eval_telemetry` and the mirrored item are created in the portal |
| `notebooks/run_eval.ipynb` | Edit | Optional `RUN_TELEMETRY_LOADER` flag that starts `pl_load_telemetry` after publishing (section 5.6) |
| `deep-dives/reviewer-app/` | Edit | Telemetry tab, Trace panel, three new entities, synthetic sample rows (section 5.7) |
| `deep-dives/README.md` | Edit | Add a Combined Telemetry row to the module table |
| `deep-dives/trace-the-answer/README.md` | Edit | One paragraph: with agent telemetry configured, turn-to-DAX links can be trace-backed; link to the new module |
| `deep-dives/production-monitoring/README.md` | Edit | One paragraph: how to query the same telemetry in Fabric next to DAX logs; link to the new module |
| `docs/architecture/combined-telemetry.png`, `docs/architecture/correlation-model.png` | Add | The two diagrams supplied with this plan |
| `docs/tested-with.md` | Edit | Add a "Combined telemetry checks (T0–T9)" table; rows move from "To verify" to a verified status only after live verification |
| `docs/reference.md` | Edit | Mention the three new tables beside the optional trace schemas |
| `CHANGELOG.md` | Edit | An Unreleased "Added" entry |
| `.gitignore` | Edit | Add `*.deploy.kql` so a copy with real values is never committed |

### 5.2 `eval_telemetry.kql`

Add this file as written. It is a reference implementation: after checks T1 to T8, adjust attribute names or tiers if the demo tenant reports them differently, but keep the function names and output columns, because the notebook depends on them.

| Function | Folder | Purpose |
|---|---|---|
| `TelemetryConfig()` | config | Agent name, tier switches, paddings, decoy model name |
| `TestUsers()` | config | Test users' UPN, Entra object ID and access level |
| `DaxLogs()` | sources | `SemanticModelLogs` through a cross-Eventhouse query |
| `AgentSpans(lookback)` | sources | Spans of the eval agent with attributes flattened |
| `AgentRuns(lookback)` | telemetry | One row per run: start, duration, user, tokens, model and tool counts, messages |
| `DaxQueries(lookback)` | telemetry | Deduplicated queries with start, end, user, model, decoy flag |
| `TraceDaxLinks(lookback)` | telemetry | Runs linked to DAX without evaluation turns, for exploring any agent traffic |
| `FullTrace(trace_id)` | telemetry | One run as a timeline of spans and DAX, for the KQL queryset demo |
| `TelemetryLag()` | telemetry | Minutes since the newest row in each source |
| `TurnTraceLinks(Turns)` | eval | Turn → run links with method, confidence and status |
| `TurnSpans(Turns)` | eval | Span rows of each linked run, for the waterfall |
| `TurnDaxLinks(Turns)` | eval | DAX queries per turn with method, confidence and status |

```kusto
// eval_telemetry.kql
// Combined telemetry functions for the eval_telemetry KQL database (Fabric reviewer workspace).
// Prerequisites: OneLake shortcuts named exactly OTelSpans, OTelEvents and OTelResources,
// added from the Mirrored Azure Monitor item.
// Before running: replace every <placeholder>, keep the replaced copy out of Git
// (for example eval_telemetry.deploy.kql, which .gitignore excludes), and run each
// .create-or-alter command in a KQL queryset connected to eval_telemetry.
// Function names and output columns are a contract: nb_load_telemetry depends on them.

// ---------------------------------------------------------------- config
.create-or-alter function with (folder = "config", docstring = "Combined telemetry settings")
TelemetryConfig() {
    print
        AgentName = "<agent-name>",      // gen_ai.agent.name of the Contoso declarative agent (check T1)
        UseConversationId = true,        // check T6 passed in the MCAPS DEV demo tenant (runevals a2a_conversation_id = gen_ai.conversation.id); set to false if T6 fails in yours
        ClockSkew = 3s,                  // client turn window padding, same default as Trace the Answer
        ServerPad = 2s,                  // span window padding for SemanticModelLogs (both server clocks)
        DecoyModel = "Sales Sandbox"     // the uncertified trap model
}

.create-or-alter function with (folder = "config", docstring = "Test users: UPN, Entra object ID and access level")
TestUsers() {
    datatable(UserUpn: string, UserObjectId: string, AccessLevel: string) [
        "<full-access-test-upn>", "<full-access-test-object-id>", "full_access",
        "<emea-test-upn>", "<emea-test-object-id>", "emea"
    ]
    | extend UserUpn = tolower(UserUpn), UserObjectId = tolower(UserObjectId)
}

// ---------------------------------------------------------------- sources
.create-or-alter function with (folder = "sources", docstring = "SemanticModelLogs in the workspace monitoring Eventhouse (cross-Eventhouse query)")
DaxLogs() {
    cluster("<monitoring-query-uri>").database("<monitoring-database>").SemanticModelLogs
}

.create-or-alter function with (folder = "sources", docstring = "Agent 365 spans for the eval agent, attributes flattened")
AgentSpans(lookback: timespan = 1d) {
    let agent = toscalar(TelemetryConfig() | project AgentName);
    external_table("OTelSpans")
    | where TimeGenerated > ago(lookback)
    | extend A = todynamic(Attributes), R = todynamic(column_ifexists("ResourceAttributes", dynamic(null)))
    | extend AgentName = coalesce(tostring(A["gen_ai.agent.name"]), tostring(R["service.name"]), tostring(column_ifexists("ServiceName", "")))
    | where AgentName =~ agent
    | extend
        Operation = tolower(coalesce(tostring(A["gen_ai.operation.name"]), tostring(split(Name, " ")[0]))),
        StartUtc = TimeGenerated,
        SpanDurationMs = todouble(column_ifexists("DurationMs", real(null))),
        SpanEndUtc = todatetime(column_ifexists("EndTime", datetime(null)))
    | extend EndUtc = coalesce(SpanEndUtc, StartUtc + totimespan(SpanDurationMs * 1ms))
    | extend DurationMs = coalesce(SpanDurationMs, todouble(datetime_diff("millisecond", EndUtc, StartUtc)))
    // Agent 365 spans arrive with an empty TraceId. Children carry the root span's ID as ParentSpanId,
    // so the root span ID is the run key whenever TraceId is blank.
    | extend
        RawSpanId = tostring(column_ifexists("SpanId", "")),
        RawParentId = tostring(column_ifexists("ParentSpanId", "")),
        RawTraceId = tostring(column_ifexists("TraceId", ""))
    | extend TraceKey = iff(isnotempty(RawTraceId), RawTraceId, iff(isempty(RawParentId), RawSpanId, RawParentId))
    // Chat and tool spans are instants stamped when the call completes (duration 0). Runs are sequential, so each
    // one is estimated to have started when the previous span in the same run was stamped. Reported durations win.
    | sort by TraceKey asc, StartUtc asc, RawSpanId asc
    | extend PrevTraceKey = prev(TraceKey), PrevStampUtc = prev(StartUtc)
    | extend IsInstant = Operation in ("chat", "execute_tool") and EndUtc <= StartUtc and PrevTraceKey == TraceKey and isnotnull(PrevStampUtc)
    | extend StartUtc = iff(IsInstant, PrevStampUtc, StartUtc)
    | extend DurationMs = iff(IsInstant, todouble(datetime_diff("millisecond", EndUtc, StartUtc)), DurationMs)
    | project
        TraceId = TraceKey, SpanId = RawSpanId, ParentSpanId = RawParentId, SpanName = Name, Operation, StartUtc, EndUtc, DurationMs, AgentName,
        ConversationId = tostring(A["gen_ai.conversation.id"]),
        SessionId = tostring(A["microsoft.session.id"]),
        CorrelationId = tostring(A["correlation.id"]),
        ChannelName = tostring(A["microsoft.channel.name"]),
        UserObjectId = tolower(tostring(A["user.id"])),
        UserUpn = tolower(tostring(A["user.email"])),
        Model = tostring(A["gen_ai.request.model"]),
        InputTokens = tolong(A["gen_ai.usage.input_tokens"]),
        OutputTokens = tolong(A["gen_ai.usage.output_tokens"]),
        ToolName = tostring(A["gen_ai.tool.name"]),
        ToolType = tostring(A["gen_ai.tool.type"]),
        ToolCallId = tostring(A["gen_ai.tool.call.id"]),
        ToolArgs = tostring(A["gen_ai.tool.call.arguments"]),
        ToolResult = tostring(A["gen_ai.tool.call.result"]),
        InputMessages = tostring(A["gen_ai.input.messages"]),
        OutputMessages = tostring(A["gen_ai.output.messages"]),
        Thought = tostring(A["microsoft.a365.agent.thought.process"]),
        SpanStatus = tostring(column_ifexists("StatusCode", "")),
        ErrorType = tostring(A["error.type"])
}

// ---------------------------------------------------------------- telemetry views
.create-or-alter function with (folder = "telemetry", docstring = "One row per agent run (one trace = one user message in, one reply out)")
AgentRuns(lookback: timespan = 1d) {
    AgentSpans(lookback)
    | summarize
        AgentName = take_any(AgentName),
        RunStartUtc = min(StartUtc), RunEndUtc = max(EndUtc),
        InvokeStartUtc = minif(StartUtc, Operation == "invoke_agent"),
        InvokeEndUtc = maxif(EndUtc, Operation == "invoke_agent"),
        ConversationId = take_anyif(ConversationId, isnotempty(ConversationId)),
        SessionId = take_anyif(SessionId, isnotempty(SessionId)),
        CorrelationId = take_anyif(CorrelationId, isnotempty(CorrelationId)),
        UserObjectId = take_anyif(UserObjectId, isnotempty(UserObjectId)),
        UserUpn = take_anyif(UserUpn, isnotempty(UserUpn)),
        Models = make_set_if(Model, isnotempty(Model)),
        ChatInputTokens = sumif(InputTokens, Operation == "chat"),
        ChatOutputTokens = sumif(OutputTokens, Operation == "chat"),
        RunInputTokens = maxif(InputTokens, Operation == "invoke_agent"),
        RunOutputTokens = maxif(OutputTokens, Operation == "invoke_agent"),
        ModelCalls = countif(Operation == "chat"),
        ToolCalls = countif(Operation == "execute_tool"),
        Errors = countif(SpanStatus =~ "Error" or isnotempty(ErrorType)),
        InvokeInput = take_anyif(InputMessages, Operation == "invoke_agent" and isnotempty(InputMessages)),
        AnyInput = take_anyif(InputMessages, isnotempty(InputMessages)),
        InvokeOutput = take_anyif(OutputMessages, Operation in ("invoke_agent", "output_messages") and isnotempty(OutputMessages)),
        AnyOutput = take_anyif(OutputMessages, isnotempty(OutputMessages))
      by TraceId
    | extend
        AgentStartUtc = coalesce(InvokeStartUtc, RunStartUtc),
        AgentEndUtc = coalesce(InvokeEndUtc, RunEndUtc),
        InputTokens = iff(ChatInputTokens > 0, ChatInputTokens, RunInputTokens),
        OutputTokens = iff(ChatOutputTokens > 0, ChatOutputTokens, RunOutputTokens),
        InputMessages = coalesce(InvokeInput, AnyInput),
        OutputMessages = coalesce(InvokeOutput, AnyOutput)
    | extend
        AgentDurationMs = todouble(datetime_diff("millisecond", AgentEndUtc, AgentStartUtc)),
        InputNorm = trim(@"\s+", replace_regex(tolower(InputMessages), @"[^a-z0-9]+", " "))
    | project-away InvokeStartUtc, InvokeEndUtc, ChatInputTokens, ChatOutputTokens, RunInputTokens, RunOutputTokens, InvokeInput, AnyInput, InvokeOutput, AnyOutput
    | join kind=leftouter (TestUsers() | project UserObjectId, MappedUpn = UserUpn, AccessLevel) on UserObjectId
    | extend UserUpn = coalesce(UserUpn, MappedUpn)
    | project-away UserObjectId1, MappedUpn
}

.create-or-alter function with (folder = "telemetry", docstring = "Deduplicated DAX queries (QueryEnd preferred), same rules as Trace the Answer")
DaxQueries(lookback: timespan = 1d) {
    let decoy = toscalar(TelemetryConfig() | project DecoyModel);
    DaxLogs()
    | where Timestamp > ago(lookback)
    | where OperationName in ("QueryEnd", "QueryBegin") and isnotempty(EventText)
    | extend
        OperationId = tostring(column_ifexists("OperationId", "")),
        DurationMs = todouble(column_ifexists("DurationMs", 0)),
        CpuTimeMs = todouble(column_ifexists("CpuTimeMs", 0)),
        OpPriority = iff(OperationName == "QueryEnd", 2, 1)
    | extend DedupKey = iff(isnotempty(OperationId), OperationId, strcat(tostring(Timestamp), "|", tostring(ItemId), "|", hash_sha256(EventText)))
    | summarize arg_max(OpPriority, *) by DedupKey
    | project
        DedupKey, OperationId,
        QueryStartUtc = Timestamp - totimespan(DurationMs * 1ms), QueryEndUtc = Timestamp,
        UserUpn = tolower(tostring(ExecutingUser)),
        ModelId = tostring(ItemId), ModelName = tostring(ItemName),
        IsDecoyModel = tostring(ItemName) =~ decoy,
        DurationMs, CpuTimeMs,
        QueryStatus = tostring(column_ifexists("StatusCode", "")),
        ApplicationName = tostring(column_ifexists("ApplicationName", "")),
        ApplicationContext = tostring(column_ifexists("ApplicationContext", "")),
        CorrelationId = tostring(column_ifexists("CorrelationId", "")),
        DaxText = EventText,
        // Compare DAX as letters and digits only; the logged text can end with "[WaitTime: N ms]", which the agent's copy lacks.
        DaxKey = replace_regex(tolower(replace_regex(EventText, @"\s*\[WaitTime:[^\]]*\]\s*$", "")), @"[^a-z0-9]+", "")
}

.create-or-alter function with (folder = "telemetry", docstring = "Agent runs linked to DAX by user and span window, without evaluation turns")
TraceDaxLinks(lookback: timespan = 1d) {
    let pad = toscalar(TelemetryConfig() | project ServerPad);
    let Runs = AgentRuns(lookback) | where isnotempty(UserUpn) | project TraceId, RunUpn = UserUpn;
    // The Power BI tool result embeds the DAX it ran, with JSON escapes such as \u0022; strip those before comparing.
    let Windows = AgentSpans(lookback)
        | where Operation in ("invoke_agent", "execute_tool")
        | join kind=inner Runs on TraceId
        | project TraceId, SpanId, WindowKind = Operation, ToolName, UserUpn = RunUpn,
                  ToolKey = iff(Operation == "execute_tool",
                      replace_regex(tolower(replace_strings(replace_regex(strcat(ToolArgs, " ", ToolResult), @"\\+u00[0-9a-fA-F]{2}", ""),
                          dynamic(["\\n", "\\r", "\\t", "\\\""]), dynamic([" ", " ", " ", "\""]))), @"[^a-z0-9]+", ""), ""),
                  WStart = StartUtc - pad, WEnd = EndUtc + pad;
    let C = Windows
        | join kind=inner (DaxQueries(lookback)) on UserUpn
        | where QueryStartUtc <= WEnd and QueryEndUtc >= WStart
        | extend DaxTextMatch = WindowKind == "execute_tool" and strlen(DaxKey) >= 20 and ToolKey contains DaxKey
        | extend
            Rank = case(DaxTextMatch, 1, WindowKind == "execute_tool", 2, 3),
            Method = case(DaxTextMatch, "dax_text", WindowKind == "execute_tool", "tool_window", "agent_window"),
            Confidence = case(DaxTextMatch, "exact", WindowKind == "execute_tool", "high", "medium")
        | summarize arg_min(Rank, *) by TraceId, DedupKey;
    // A query belongs to the runs with the best evidence: an exact text match beats an overlapping time window,
    // so parallel sessions of one user stay separable. Equal best evidence in two runs is ambiguous_overlap.
    let L = C
        | join kind=inner (C | summarize BestRank = min(Rank) by DedupKey) on DedupKey
        | where Rank == BestRank
        | project-away DedupKey1, BestRank;
    L
    | join kind=leftouter (L | summarize TracesPerQuery = dcount(TraceId) by DedupKey) on DedupKey
    | extend DaxStatus = iff(TracesPerQuery > 1, "ambiguous_overlap", "matched")
    | project TraceId, SpanId, ToolName, DedupKey, Method, Confidence, DaxStatus, QueryStartUtc, QueryEndUtc,
              DurationMs, CpuTimeMs, ModelName, IsDecoyModel, UserUpn, DaxText
}

.create-or-alter function with (folder = "telemetry", docstring = "One agent run as a timeline: spans plus linked DAX")
FullTrace(trace_id: string, lookback: timespan = 7d) {
    let spans = AgentSpans(lookback)
        | where TraceId == trace_id
        | project StartUtc, EndUtc, DurationMs,
                  Layer = case(Operation == "invoke_agent", "agent", Operation == "chat", "model", Operation == "execute_tool", "tool", Operation),
                  Name = coalesce(ToolName, Model, SpanName),
                  Detail = substring(coalesce(ToolArgs, InputMessages), 0, 2000),
                  Status = SpanStatus;
    let dax = TraceDaxLinks(lookback)
        | where TraceId == trace_id
        | project StartUtc = QueryStartUtc, EndUtc = QueryEndUtc, DurationMs, Layer = "dax", Name = ModelName,
                  Detail = substring(DaxText, 0, 2000), Status = strcat(Method, " · ", Confidence);
    let t0 = toscalar(spans | summarize min(StartUtc));
    union spans, dax
    | extend OffsetMs = todouble(datetime_diff("millisecond", StartUtc, t0))
    | order by StartUtc asc
}

.create-or-alter function with (folder = "telemetry", docstring = "Minutes since the newest row in each source")
TelemetryLag() {
    let otel = toscalar(external_table("OTelSpans") | where TimeGenerated > ago(1d) | summarize max(TimeGenerated));
    let dax = toscalar(DaxLogs() | where Timestamp > ago(1d) | summarize max(Timestamp));
    print OtelLatestUtc = otel, DaxLatestUtc = dax, NowUtc = now(),
          OtelLagMinutes = datetime_diff("minute", now(), otel),
          DaxLagMinutes = datetime_diff("minute", now(), dax)
}

// ---------------------------------------------------------------- evaluation joins
// Turns is passed in by nb_load_telemetry as an inline datatable, one row per evaluation turn:
// (answer_id, account_upn, turn_start_utc, turn_end_utc, question_norm, conversation_id)

.create-or-alter function with (folder = "eval", docstring = "Link each evaluation turn to at most one agent run")
TurnTraceLinks(Turns: (answer_id: string, account_upn: string, turn_start_utc: datetime, turn_end_utc: datetime, question_norm: string, conversation_id: string)) {
    let cfg = TelemetryConfig();
    let skew = toscalar(cfg | project ClockSkew);
    let useConv = toscalar(cfg | project UseConversationId);
    let t0 = toscalar(Turns | summarize min(turn_start_utc)) - 1h;
    let t1 = toscalar(Turns | summarize max(turn_end_utc)) + 1h;
    let T = Turns
        | extend account_upn = tolower(account_upn)
        | join kind=leftouter (TestUsers() | project account_upn = UserUpn, account_oid = UserObjectId) on account_upn
        | project-away account_upn1;
    let Runs = AgentRuns(now() - t0) | where AgentStartUtc between (t0 .. t1);
    let Scored = T
        | extend _k = 1
        | join kind=inner (Runs | extend _k = 1) on _k
        | where AgentStartUtc between ((turn_start_utc - skew) .. (turn_end_utc + skew))
        | extend
            UserKnown = isnotempty(UserUpn) or isnotempty(UserObjectId),
            UserMatch = (isnotempty(UserUpn) and UserUpn == account_upn) or (isnotempty(UserObjectId) and UserObjectId == account_oid),
            ConvMatch = useConv and isnotempty(conversation_id) and conversation_id == ConversationId,
            PromptMatch = strlen(question_norm) >= 12 and InputNorm contains question_norm
        | where not(UserKnown) or UserMatch
        | extend
            Rank = case(ConvMatch, 1, PromptMatch and UserMatch, 2, PromptMatch, 3, UserMatch, 4, 5),
            Method = case(ConvMatch, "conversation_id", PromptMatch and UserMatch, "prompt_user_window", PromptMatch, "prompt_window", UserMatch, "user_window", "window_only"),
            Confidence = case(ConvMatch, "exact", PromptMatch, "high", UserMatch, "medium", "low");
    let Best = Scored | summarize BestRank = min(Rank) by answer_id;
    let Picked = Scored
        | join kind=inner Best on answer_id
        | where Rank == BestRank
        | summarize Candidates = dcount(TraceId), TraceId = take_any(TraceId), Method = take_any(Method), Confidence = take_any(Confidence) by answer_id;
    let Shared = Picked | where Candidates == 1 | summarize TurnsPerTrace = dcount(answer_id) by TraceId;
    T
    | join kind=leftouter Picked on answer_id
    | join kind=leftouter Shared on TraceId
    | extend TraceStatus = case(isempty(TraceId), "none_observed",
                                coalesce(Candidates, tolong(0)) > 1 or coalesce(TurnsPerTrace, tolong(0)) > 1, "ambiguous_overlap",
                                "matched_unique")
    | project
        answer_id,
        TraceId = iff(TraceStatus == "matched_unique", TraceId, ""),
        TraceStatus,
        TraceMatchMethod = iff(TraceStatus == "matched_unique", Method, ""),
        TraceConfidence = iff(TraceStatus == "matched_unique", Confidence, ""),
        TraceCandidates = coalesce(Candidates, tolong(0))
}

.create-or-alter function with (folder = "eval", docstring = "Spans of each linked agent run, for the waterfall")
TurnSpans(Turns: (answer_id: string, account_upn: string, turn_start_utc: datetime, turn_end_utc: datetime, question_norm: string, conversation_id: string)) {
    let t0 = toscalar(Turns | summarize min(turn_start_utc)) - 1h;
    let t1 = toscalar(Turns | summarize max(turn_end_utc)) + 1h;
    TurnTraceLinks(Turns)
    | where TraceStatus == "matched_unique"
    | project answer_id, TraceId
    | join kind=inner (AgentSpans(now() - t0) | where StartUtc between (t0 .. t1)) on TraceId
    | project answer_id, TraceId, SpanId, ParentSpanId, Operation, SpanName, StartUtc, EndUtc, DurationMs,
              Model, InputTokens, OutputTokens, ToolName, ToolType,
              ToolArgs = substring(ToolArgs, 0, 4000), ToolResult = substring(ToolResult, 0, 4000),
              InputMessages = substring(InputMessages, 0, 30000), OutputMessages = substring(OutputMessages, 0, 30000),
              SpanStatus, ErrorType
}

.create-or-alter function with (folder = "eval", docstring = "DAX queries for each evaluation turn, best evidence first")
TurnDaxLinks(Turns: (answer_id: string, account_upn: string, turn_start_utc: datetime, turn_end_utc: datetime, question_norm: string, conversation_id: string)) {
    let cfg = TelemetryConfig();
    let skew = toscalar(cfg | project ClockSkew);
    let pad = toscalar(cfg | project ServerPad);
    let t0 = toscalar(Turns | summarize min(turn_start_utc)) - 1h;
    let t1 = toscalar(Turns | summarize max(turn_end_utc)) + 1h;
    let T = Turns | extend account_upn = tolower(account_upn);
    let Links = TurnTraceLinks(Turns) | where TraceStatus == "matched_unique" | project answer_id, TraceId;
    let Spans = AgentSpans(now() - t0)
        | where StartUtc between (t0 .. t1) and Operation in ("invoke_agent", "execute_tool");
    let ServerWindows = Links
        | join kind=inner (T | project answer_id, account_upn) on answer_id
        | join kind=inner Spans on TraceId
        | project answer_id, TraceId, account_upn, WindowKind = Operation, SpanId, ToolName,
                  ToolKey = replace_regex(tolower(replace_strings(replace_regex(strcat(ToolArgs, " ", ToolResult), @"\\+u00[0-9a-fA-F]{2}", ""),
                            dynamic(["\\n", "\\r", "\\t", "\\\""]), dynamic([" ", " ", " ", "\""]))), @"[^a-z0-9]+", ""),
                  WStart = StartUtc - pad, WEnd = EndUtc + pad;
    let ClientWindows = T
        | join kind=leftanti Links on answer_id
        | project answer_id, TraceId = "", account_upn, WindowKind = "turn", SpanId = "", ToolName = "", ToolKey = "",
                  WStart = turn_start_utc - skew, WEnd = turn_end_utc + skew;
    let Dax = DaxQueries(now() - t0) | where QueryEndUtc between (t0 .. t1) | extend account_upn = UserUpn;
    let C = union ServerWindows, ClientWindows
        | join kind=inner Dax on account_upn
        | where QueryStartUtc <= WEnd and QueryEndUtc >= WStart
        | extend DaxTextMatch = WindowKind == "execute_tool" and strlen(DaxKey) >= 20 and ToolKey contains DaxKey
        | extend
            Rank = case(DaxTextMatch, 1, WindowKind == "execute_tool", 2, WindowKind == "invoke_agent", 3, 4),
            Method = case(DaxTextMatch, "dax_text", WindowKind == "execute_tool", "tool_window", WindowKind == "invoke_agent", "agent_window", "turn_window"),
            Confidence = case(DaxTextMatch, "exact", WindowKind == "execute_tool", "high", "medium")
        | summarize arg_min(Rank, *) by answer_id, DedupKey;
    // A query belongs to the turns with the best evidence: an exact text match beats an overlapping time window,
    // so parallel sessions of one user stay separable. Equal best evidence in two turns is ambiguous_overlap.
    let Candidates = C
        | join kind=inner (C | summarize BestRank = min(Rank) by DedupKey) on DedupKey
        | where Rank == BestRank
        | project-away DedupKey1, BestRank;
    Candidates
    | join kind=leftouter (Candidates | summarize TurnsPerQuery = dcount(answer_id) by DedupKey) on DedupKey
    | extend DaxStatus = iff(coalesce(TurnsPerQuery, tolong(0)) > 1, "ambiguous_overlap", "matched")
    | project answer_id, TraceId, SpanId, ToolName, DedupKey, OperationId, Method, Confidence, DaxStatus,
              QueryStartUtc, QueryEndUtc, DurationMs, CpuTimeMs, ModelId, ModelName, IsDecoyModel,
              QueryStatus, ApplicationName, ApplicationContext, CorrelationId, DaxText = substring(DaxText, 0, 4000)
}
```

### 5.3 `nb_load_telemetry` notebook

A PySpark notebook in the reviewer workspace, default lakehouse `eval_lh`, written in the same style as `nb_after_run` (reuse its `turn_timings.json` parser and its KQL read helper rather than writing new ones).

**Parameters cell**

| Parameter | Default | Meaning |
|---|---|---|
| `run_id` | `""` | The run to load |
| `target_filter` | `"agent"` | Targets to load; `chat` rows are written as `not_applicable` |
| `telemetry_query_uri` | `"<eval-telemetry-query-uri>"` | Query URI of the `eval_telemetry` Eventhouse |
| `telemetry_database` | `"eval_telemetry"` | KQL database name |
| `pending_minutes` | `45` | Turns younger than this with no run are `telemetry_pending` |
| `setup_only` | `False` | Create the three empty tables and stop |

**Cells, in order**

1. **Create tables if missing.** Create `trace_turns`, `trace_spans` and `telemetry_health` with the schemas in section 5.4. They must exist before the reviewer app is deployed, because the SQL analytics connector binds to existing tables. If `setup_only` is true, stop here.
2. **Read the run.** Read `Files/runs/<run_id>/turn_timings.json` and the committed `answers` rows for `run_id` and `target_filter`. Use the account UPN recorded for each slice, the same way `nb_after_run` does. Skip turns whose `capture_mode` is not `live_a2a` and write them as `not_applicable`.
3. **Build the turns `datatable`.** One row per turn: `answer_id`, `account_upn`, `turn_start_utc`, `turn_end_utc`, `question_norm` (the golden question lowercased, with every run of non-letters and non-digits replaced by one space, then trimmed, exactly as the KQL normalizes input messages), and `conversation_id` (`a2a_conversation_id`). Validate every value against a strict pattern before it goes into the query text, and fail the run if any value does not match:

   ```python
   import re
   PATTERNS = {
       "answer_id": r"^[A-Za-z0-9:._-]{1,200}$",
       "account_upn": r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$",
       "question_norm": r"^[a-z0-9 ]{0,2000}$",
       "conversation_id": r"^[A-Za-z0-9:._-]{0,200}$",
   }

   def norm(text):
       return re.sub(r"[^a-z0-9]+", " ", (text or "").lower()).strip()

   def turns_datatable(rows):
       for r in rows:
           for key, rx in PATTERNS.items():
               if not re.match(rx, r[key] or ""):
                   raise ValueError(f"Unsafe {key} for {r['answer_id']}")
       body = ",\n".join(
           f'"{r["answer_id"]}", "{r["account_upn"]}", datetime({r["turn_start_utc"]}), '
           f'datetime({r["turn_end_utc"]}), "{r["question_norm"]}", "{r["conversation_id"] or ""}"'
           for r in rows)
       return ("let T = datatable(answer_id:string, account_upn:string, turn_start_utc:datetime, "
               "turn_end_utc:datetime, question_norm:string, conversation_id:string)[\n" + body + "\n];")
   ```

   Datetimes are ISO 8601 in UTC with a trailing `Z`.

4. **Query `eval_telemetry`.** Run `TurnTraceLinks(T)`, `TurnSpans(T)`, `TurnDaxLinks(T)` and `TelemetryLag()` with the Kusto Spark connector and a token for the query URI:

   ```python
   def kql(query):
       token = notebookutils.credentials.getToken(telemetry_query_uri)
       return (spark.read.format("com.microsoft.kusto.spark.synapse.datasource")
               .option("accessToken", token)
               .option("kustoCluster", telemetry_query_uri)
               .option("kustoDatabase", telemetry_database)
               .option("kustoQuery", query)
               .load())

   links = kql(datatable_text + "\nTurnTraceLinks(T)")
   ```

   If a query fails because a shortcut, function or permission is missing, write every turn as `telemetry_unconfigured`, put the error's first line in `telemetry_health.message`, and finish without raising.

5. **Shape the results in Python.**
   - Extract readable text from the message JSON with a tolerant parser: accept a list of messages with `parts[].content` (type `text`) or a plain `content` string; the prompt is the last `user` message and the answer is every `assistant` text joined. Keep at most 4,000 characters and set `messages_truncated` when cut.
   - Set `prompt_matches_answer` when the normalized agent prompt contains the normalized golden question, and `response_matches_answer` when the normalized agent answer and the `runevals` response are at least 90 per cent similar (`difflib.SequenceMatcher`).
   - Compute the latency measures in section 4.5 with an interval union; clip DAX intervals to the agent window ± 2 s.
   - Set `trace_status = "telemetry_pending"` where KQL returned `none_observed` and the turn ended less than `pending_minutes` ago.
   - Set `certified_model_hit` when a linked query ran on the model named for that question in the `expected` table, and `decoy_model_hit` when any linked query ran on the decoy.
6. **Write.** Write `trace_turns` and `trace_spans` with `replaceWhere` scoped to `run_id` and the loaded targets. Write the `telemetry_health` row last, with `committed_utc`, the same commit-last rule `nb_load_results` uses.
7. **Print a summary**: turns, linked runs by method, DAX coverage, pending count and lag.

Rerunning the notebook for the same run is safe and is how late telemetry is picked up.

### 5.4 Table schemas (`eval_lh`)

Scalar columns only, as for the core tables. Text columns are cut to 4,000 characters because the SQL analytics endpoint exposes strings as `varchar(8000)`. Booleans are `boolean`, times are `timestamp`, durations and counts are `double` or `long`.

**`trace_turns`**, one row per answer:

| Column | Type | Notes |
|---|---|---|
| `answer_id` | string | Same key as `answers` |
| `run_slice_id`, `run_id`, `target`, `access_level`, `repeat`, `test_id`, `capture_mode` | string / int | Copied from `answers` |
| `trace_id`, `trace_status`, `trace_match_method`, `trace_confidence` | string | From `TurnTraceLinks` and step 5 |
| `trace_candidates` | long | Candidates at the best tier |
| `agent_name`, `models_csv`, `conversation_id` | string | From the linked run |
| `input_tokens`, `output_tokens`, `model_calls`, `tool_calls`, `agent_errors` | long | From the linked run |
| `agent_start_utc`, `agent_end_utc` | timestamp | Server clock |
| `client_ms`, `agent_ms`, `model_ms`, `tool_ms`, `dax_ms`, `dax_cpu_ms`, `other_agent_ms`, `client_overhead_ms` | double | Section 4.5 |
| `dax_queries` | long | Attributed queries |
| `dax_status`, `dax_match_method`, `dax_confidence` | string | Best link for the turn |
| `semantic_models_csv` | string | Models the linked queries ran on |
| `certified_model_hit`, `decoy_model_hit` | boolean | Route evidence |
| `otel_prompt_text`, `otel_response_text` | string | What the agent received and returned (cut to 4,000) |
| `prompt_matches_answer`, `response_matches_answer`, `messages_truncated` | boolean | Step 5 |
| `loaded_utc` | timestamp | When this row was written |

**`trace_spans`**, waterfall rows:

| Column | Type | Notes |
|---|---|---|
| `span_row_id` | string | `answer_id` plus span ID or DAX key |
| `answer_id`, `run_id`, `target`, `trace_id` | string | Keys |
| `layer` | string | `agent`, `model`, `tool` or `dax` |
| `name` | string | Tool name, model name or semantic model name |
| `start_utc`, `end_utc` | timestamp | Server clock |
| `offset_ms`, `duration_ms` | double | Offset from the agent run's start |
| `parent_id`, `status`, `match_method`, `confidence` | string | DAX rows carry the link evidence |
| `detail` | string | Tool arguments, DAX text, or model and tokens (cut to 4,000) |
| `cpu_ms` | double | DAX rows only |
| `input_tokens`, `output_tokens` | long | Model rows only |
| `is_decoy` | boolean | DAX rows only |
| `loaded_utc` | timestamp | When written |

**`telemetry_health`**, one row per run and target:

| Column | Type | Notes |
|---|---|---|
| `health_id` | string | `run_id:target` |
| `run_id`, `target`, `capture_mode` | string | Keys |
| `turns`, `traces_linked`, `traces_ambiguous`, `traces_pending`, `traces_none` | long | Turn → run outcome counts |
| `method_conversation_id`, `method_prompt_user_window`, `method_prompt_window`, `method_user_window`, `method_window_only` | long | Links by method |
| `dax_linked_turns`, `dax_queries`, `dax_ambiguous`, `decoy_hits` | long | DAX outcome counts |
| `otel_latest_utc`, `dax_latest_utc` | timestamp | From `TelemetryLag()` |
| `otel_lag_min`, `dax_lag_min` | double | From `TelemetryLag()` |
| `status` | string | `complete`, `partial`, `pending`, `unconfigured` or `not_applicable` |
| `message` | string | Plain-words reason when not complete |
| `committed_utc` | timestamp | Written last; the app reads committed rows only |

### 5.5 `pl_load_telemetry` pipeline

Copy the structure of `pl_load_results`. Parameters: `run_id` (string), `target_filter` (string, default `agent`), `delay_minutes` (int, default 20). Activities: a Wait of `delay_minutes` × 60 seconds, then a Notebook activity that runs `nb_load_telemetry` with the parameters. Placeholders: `<workspace-id>` and `<nb-load-telemetry-id>`.

### 5.6 `notebooks/run_eval.ipynb`

Add `RUN_TELEMETRY_LOADER = False` beside `PUBLISH_TO_FABRIC`. When both are true, after the bundle is published and the core loader has run, start the telemetry pipeline without waiting for it:

```powershell
fab job start "Contoso Eval.Workspace/pl_load_telemetry.DataPipeline" -P run_id:string=<run_id>
```

Telemetry needs `--concurrency 1` and `turn_timings.json`, which the Trace the Answer path already captures. Print a reminder when either is missing.

### 5.7 Reviewer app (`deep-dives/reviewer-app/`)

Follow the Rayfin agent guidance that the Rayfin CLI manages in the project, and keep the app's current look. The `ReviewNote` entity, its policy and `rayfin.yml` stay as they are: the new tables come through the existing `evals` connector.

1. **Connector entities.** In `rayfin/connectors/evals/schema.ts`, add `trace_turns`, `trace_spans` and `telemetry_health` to `connectorConfig.entities` with the exact column lists in section 5.4, and add matching types in `entities.ts` and in `EvalsSchema`.
2. **Types.** In `src/lib/types.ts`, add `TraceStatus`, `MatchConfidence`, `TraceTurnRow`, `TraceSpanRow` and `TelemetryHealthRow`, and extend `ReviewerDataset` with `traceTurns`, `traceSpans`, `telemetryHealth` and `telemetryUnavailable`.
3. **Data client.** In `src/lib/dataClient.ts`, load the three tables. Show telemetry only for runs with a committed `telemetry_health` row. If the tables do not exist yet, set `telemetryUnavailable` and show a notice in the Telemetry tab, not the app-wide error banner. Keep the rule of no silent synthetic fallback in live mode.
4. **Telemetry tab** (`src/components/TelemetryTab.tsx`), sharing the run, front door and user filters with Results:
   - A status line from `telemetry_health`: complete, partial or pending, with source lag in minutes.
   - Six figures: answers with a linked trace, answers with linked DAX, answers whose DAX ran on the certified model (and decoy hits), median agent time, 95th percentile client time, median tokens per answer.
   - Latency by question: one row per `test_id` with a stacked bar of model time, tool time excluding DAX (`tool_ms` minus `dax_ms`, never below zero), DAX time, other agent time and client overhead (medians over repeats and users), the pass rate beside it, and the trace status.
   - Correlation health: links by method and confidence, ambiguous, none observed and pending counts, and a short "How links are made" note that mirrors section 4.
5. **Trace panel** (`src/components/TraceWaterfall.tsx`, used in `AnswerDetailPanel.tsx`): for one answer, a header with client, agent, model, tools and DAX times; CSS bars for agent, model, tool and DAX rows from `trace_spans`, offset from the agent start; each DAX row shows the semantic model, duration, CPU time, a decoy warning when it applies, and its match method and confidence; below, "What the agent received" and "What the agent returned", with ticks for `prompt_matches_answer` and `response_matches_answer`. Use text labels as well as colour.
6. **Sample mode.** Add synthetic `trace_turns`, `trace_spans` and `telemetry_health` rows for the existing sample answers, including Q12 for both access levels, one `ambiguous_overlap`, one `telemetry_pending` and one decoy hit. Label them `capture_mode = "synthetic_fixture"`.
7. **README.** Update the tab list and the data contract, and keep "Committed runs only" true for telemetry.

Check with `npm --prefix deep-dives/reviewer-app run build`.

### 5.8 Definition of done for Part A

- `python scripts/validate_repo.py` passes.
- `npm --prefix deep-dives/reviewer-app run build` passes, and sample mode shows the Telemetry tab and a Q12 trace.
- No real tenant, subscription, workspace or item IDs, UPNs, object IDs, tokens or customer names appear in tracked files.
- Every new doc page shows the relevant diagram.
- `docs/tested-with.md` lists T1 to T8 as "To verify".
- The pull request lists the day-one checks that remain open.

## 6. Part B: deploy to the demo tenant

Run these steps in order; each ends with a check. Steps that create or change Azure, Microsoft 365 or Fabric resources need an operator's confirmation when GitHub Copilot runs them. Never write the values you collect (IDs, endpoints, UPNs) into tracked files.

### 6.1 Before you start

| Need | Detail |
|---|---|
| Core path and Trace the Answer working | `eval_lh`, `pl_load_results`, workspace monitoring on the model workspace, `turn_timings.json` captured with `--concurrency 1`, reviewer app deployed |
| One Entra tenant | Microsoft 365, Fabric and the demo Azure subscription in the same tenant is the simple path. A subscription in another tenant needs a service-principal connection for the mirror; check T0 confirms the Agent 365 export can reach it. |
| Roles | Global Administrator (agent activity sync); Owner or User Access Administrator on the resource group (role assignment on the data collection rule and the mirror connection); Fabric administrator (tenant setting); Admin on the reviewer workspace |
| Licensing | Agent activity sync is free for agents built on Microsoft platforms; third-party agents need Agent 365 or Microsoft 365 E7 licensing (Microsoft Learn, 17 Nov 2026) |
| Workstation | Azure CLI, Fabric CLI, Node.js and `runevals` (versions in `docs/tested-with.md`), and GitHub Copilot CLI with the skills-for-fabric skills `azmon-mirroredcatalogs-operations-cli` and `eventhouse-cli` (single skills install with `apm install microsoft/skills-for-fabric --skill <name>`) |

### Step 1. Create Application Insights with OTLP support

1. Create a resource group in the demo Azure subscription, in the Fabric capacity's region:

   ```powershell
   az group create --name rg-contoso-agent-telemetry --location <region>
   ```

2. In the Azure portal, create Application Insights `appi-contoso-agent-telemetry` in that group and set **OTLP support** to **On** on the Basics tab. This also creates a Log Analytics workspace, an Azure Monitor workspace and a data collection rule.
3. On the resource's Overview page, under OTLP connection info, copy the **Traces** endpoint and the data collection rule resource ID. Note the Log Analytics workspace ID (a GUID on the workspace's Overview page).

**Check:** OTLP connection info shows a traces endpoint.

### Step 2. Let Agent 365 write to the data collection rule

1. Find the service principal (it can appear as "maven-prod"):

   ```powershell
   az ad sp list --display-name Agent365Observability --query "[].{name:displayName, id:id}" -o table
   ```

2. Assign **Monitoring Metrics Publisher** on the data collection rule:

   ```powershell
   az role assignment create --assignee-object-id <agent365-sp-object-id> --assignee-principal-type ServicePrincipal --role "Monitoring Metrics Publisher" --scope <dcr-resource-id>
   ```

3. Allow about 10 minutes for the assignment to take effect.

**Check:** `az role assignment list --scope <dcr-resource-id> -o table` lists the assignment.

### Step 3. Turn on agent activity sync

In the Microsoft 365 admin center, as a Global Administrator: **Agents** → **Settings** → **Agent activity sync** → **Set up storage**.

1. Paste the Traces endpoint and select **Test connection**.
2. Add the condition **Agent name is**: type the Contoso agent's name, press Enter, and choose the agent's row in the list (the sync stores the agent's catalog ID), so only the evaluation agent syncs.
3. Tick **Include prompts and responses**. Checks T2 to T4 need the prompts, answers, and tool arguments.
4. Save. A tenant can hold up to 10 syncs.

If **Set up storage** is disabled or the page cannot load exporters, the tenant needs an Agent 365-capable license (for example Microsoft 365 E7) assigned to its users. In the demo tenant the exporters API returned HTTP 403 until one was assigned, then HTTP 200.

**Check (T0):** Test connection succeeds.

### Step 4. Generate telemetry before creating the mirror

The mirror has no backfill and only lists tables that have recent data, so create some first.

1. Run the code-only Q12 smoke test from `quickstart/2-run.md` for the agent target, for both test users, with `--concurrency 1`.
2. After a few minutes, in Application Insights → Logs:

   ```kusto
   OTelSpans
   | where TimeGenerated > ago(30m)
   | summarize Spans = count() by Operation = tostring(Attributes["gen_ai.operation.name"])
   ```

**Check:** `invoke_agent` rows appear. If nothing arrives within 15 minutes, stop and see section 10.

### Step 5. Fabric settings

1. A Fabric administrator enables **Mirrored catalog item** (OneLake catalog → Govern → Configurations → Tenant settings → Mirrored catalog item).
2. In the reviewer workspace, create a workspace identity (Workspace settings → Workspace identity).
3. In the model workspace's monitoring item, note the monitoring Eventhouse **Query URI** and the monitoring database name. If the identity that runs `nb_load_telemetry` is not a Contributor on the model workspace, share the monitoring KQL database with it (Read).

**Check:** the Mirrored Azure Monitor card appears under **+ New item** in the reviewer workspace.

### Step 6. Create the `eval_telemetry` Eventhouse

Create an Eventhouse named `eval_telemetry` in the reviewer workspace; its default KQL database has the same name. Use the portal or the `eventhouse-cli` skill. Copy the Eventhouse **Query URI** from System overview.

**Check:** the `eval_telemetry` KQL database opens in a KQL queryset.

### Step 7. Create the Mirrored Azure Monitor item

1. In the reviewer workspace: **+ New item** → **Mirrored Azure Monitor**.
2. New connection: **Azure Monitor**, authentication **Workspace identity** (grant the identity the connection role on the Log Analytics workspace first), or OAuth for a quick demo. The connection's authentication cannot be changed later.
3. Enter the Log Analytics workspace ID, select `OTelSpans` and `OTelResources` (and `OTelEvents` if your agent emits events), then review and create. Name it `azmon_agent_telemetry`.
4. Tables appear about 15 minutes after creation **when data already flows**. If the item was created before the first spans arrived, or the tables do not appear, call **Refresh Catalog Metadata** (`POST /v1/workspaces/{workspaceId}/mirroredCatalogs/{mirroredCatalogId}/refreshCatalogMetadata`) and read `GET .../mirroringStatus` and `GET .../tablesMirroringStatus`. In the demo tenant an item created before any data existed kept its creation-time `lastSyncDateTime` and listed no tables for 55 minutes of continuous traffic; one refresh call made `OTelSpans`, `OTelResources`, and `Usage` appear within a minute.

The `azmon-mirroredcatalogs-operations-cli` skill can drive steps 7 and 8; creating an OAuth connection stays a portal step.

**Check:** `tablesMirroringStatus` lists the tables as `Running`, and OneLake shows `Tables/dbo/<table>` folders for them. `OTelEvents` exists only when events are emitted; the functions do not use it.

### Step 8. Add the tables to `eval_telemetry` as shortcuts

1. From the mirrored item, add the mirrored data to an existing Eventhouse: choose `eval_telemetry` and the tables. Keep the exact source table names. Scripted equivalent: `.create-or-alter external table OTelSpans kind=delta (h@'abfss://<workspace-id>@onelake.dfs.fabric.microsoft.com/<mirrored-item-id>/Tables/dbo/OTelSpans;impersonate')`, repeated for each table, with query acceleration left off.
2. In a KQL queryset on `eval_telemetry`:

   ```kusto
   .show external tables
   external_table("OTelSpans") | take 1
   ```

   Do not start with a count; `take 1` is enough to prove access.

**Check:** the external tables exist, and `take 1` returns a row.

### Step 9. Deploy the KQL functions and run the day-one checks

1. Copy `deep-dives/combined-telemetry/eval_telemetry.kql` to `eval_telemetry.deploy.kql` (ignored by Git) and replace the placeholders. Get the object IDs with `az ad user show --id <test-user-upn> --query id -o tsv`; take the agent name from check T1.
2. Run each `.create-or-alter function` command in a KQL queryset on `eval_telemetry`, or ask the `eventhouse-cli` skill to run the file.
3. Run `day-one-checks.kql` and record the outcomes in `docs/tested-with.md`. `UseConversationId` ships as `true` because T6 passed in the demo tenant; set it to `false` if T6 fails in yours.

**Check:** `AgentRuns(2h) | take 5` returns your smoke-test runs with a user.

### Step 10. Deploy the notebook and pipeline, and create the tables

1. Deploy `nb_load_telemetry` and `pl_load_telemetry` to the reviewer workspace the same way as the other `fabric/` items, binding `<workspace-id>`, `<eval-lh-id>` and `<nb-load-telemetry-id>`.
2. Create the empty tables:

   ```powershell
   fab job run "Contoso Eval.Workspace/nb_load_telemetry.Notebook" -P setup_only:bool=true
   ```

**Check:** `trace_turns`, `trace_spans` and `telemetry_health` appear in the `eval_lh` SQL analytics endpoint.

### Step 11. Load telemetry for a run

1. Run `notebooks/run_eval.ipynb` for the agent target with `PUBLISH_TO_FABRIC = True` and `--concurrency 1`, and let the core loader finish.
2. Twenty minutes later (or set `RUN_TELEMETRY_LOADER = True`):

   ```powershell
   fab job run "Contoso Eval.Workspace/pl_load_telemetry.DataPipeline" -P run_id:string=<run_id>
   ```

3. Read the run's `telemetry_health` row. If the status is `pending` or `partial`, run the pipeline again later.

**Check:** `complete` or `partial`, with Q12 agent turns `matched_unique`.

### Step 12. Redeploy the reviewer app

From `deep-dives/reviewer-app/`:

```powershell
npm run build
npx rayfin up
```

**Check:** the Telemetry tab shows the six figures for the run, and the Q12 agent answer's Trace panel shows the agent run, the Fabric tool call and DAX on Contoso Sales for the EMEA test user.

### Clean-up and cost control

- Pause the Fabric capacity when idle. Never delete workspaces, lakehouses, semantic models or Eventhouses.
- Narrow or switch off the agent activity sync between demos.
- Keep Log Analytics retention short for demo data. Purging needs both the Log Analytics purge API and the Lake data purge API.
- Application Insights ingestion for a few hundred test turns is small; Fabric bills only the capacity used to query the mirrored data.

## 7. Day-one checks (T0 to T9)

| ID | Question | How | Pass looks like | If it fails |
|---|---|---|---|---|
| T0 | Can Agent 365 reach the endpoint? | Test connection (step 3) | Success | Recheck the role assignment; for another tenant, confirm the export is supported before continuing |
| T1 | Do declarative-agent runs arrive, and do Copilot Chat turns? | `day-one-checks.kql` T1 | `invoke_agent` rows for the Contoso agent (`Runs` counts root spans; a blank `TraceId` is normal); no Chat rows expected | No agent rows: stop; the deep dive falls back to Trace the Answer. Chat rows: allow `chat` in `target_filter` |
| T2 | Are prompts and answers complete? | T2 | The golden question is visible; the answer matches `runevals` | Redacted or truncated: prompt tiers stop matching and links fall to `user_window`; note it in the README |
| T3 | Is there a tool span for the Fabric call, with useful arguments? | T3 | `execute_tool` spans; the arguments or result hold the question or the DAX | No tool span: DAX links use `agent_window`; no DAX in arguments or result: `dax_text` never fires |
| T4 | Which user identity is reported? | T4 | `user.id` (object ID) and ideally `user.email` | Neither: links fall to `window_only`; keep one turn in flight at a time |
| T5 | Do Copilot-originated DAX queries carry a request or conversation ID? | T5 | An ID that also appears in a span attribute | None found (expected today): keep window tiers |
| T6 | Does `a2a_conversation_id` equal `gen_ai.conversation.id`? | T6 | Matching rows | Set `UseConversationId = false` |
| T7 | How long does each hop take? | T7, right after a turn | Minutes for both sources | Raise `delay_minutes` and `pending_minutes` |
| T8 | Is the mirrored schema as expected, and is the cross-Eventhouse query allowed? | T8 | `Attributes` present; `DaxLogs()` returns a row | Adjust `AgentSpans()` to the schema; share the monitoring database with the loader's identity |
| T9 | Which method links each DAX query to an agent run? | T9 | `dax_text` rows for the answer-bearing queries, `tool_window` rows for tool-metadata queries | Only `tool_window` rows: the tool result does not carry the DAX, or the escapes changed; only `turn_window` rows: no run linked, check T1 to T4 first |

## 8. Acceptance walkthrough

Manual probes, run once in the demo tenant. Record the outcomes in the pull request.

1. `FullTrace("<trace-id-of-a-q12-run>")` in a KQL queryset shows agent, model, tool and DAX rows in time order.
2. `nb_load_telemetry` for the smoke run finishes with `complete` or `partial`.
3. Every Q12 agent turn is `matched_unique`, with method `prompt_user_window` or better.
4. The EMEA turn's DAX ran on Contoso Sales as the EMEA test user; `decoy_model_hit` is false.
5. A question that routes to the Sales Sandbox trap, if the agent falls for it, shows a decoy warning in the Trace panel.
6. The Chat target shows `not_applicable` (unless T1 showed Chat turns).
7. Rerunning the pipeline for the same run leaves the row counts unchanged.
8. Sample mode, with no tenant, still shows the Telemetry tab, labelled as a synthetic fixture.

## 9. Security, privacy and cost

- **Real prompts and answers.** The sync carries full prompts and responses. Keep the condition scoped to the evaluation agent and use synthetic test users only. Before pointing it at real users, follow the production monitoring guardrails: approval, minimization, retention.
- **Access does not travel.** Azure RBAC and Log Analytics table- and row-level access do not carry into Fabric. The reviewer-only workspace is the boundary: test users get no access to it, and the mirrored item is shared only with reviewers.
- **Identities stay in Fabric.** UPNs and object IDs are used inside KQL and the notebook; the tables keep access levels, and the app never shows identities.
- **Nothing sensitive in Git.** The deploy copy of the KQL (`*.deploy.kql`), endpoints and IDs stay out of the repository.
- **Retention.** Agent 365 keeps activity for 30 days; the synced copy follows the Log Analytics workspace's retention; workspace monitoring keeps 30 days by default.
- **Cost.** Agent activity sync is free for agents built on Microsoft platforms. Application Insights and Log Analytics charge their normal ingestion and retention. Fabric adds no second ingestion charge for mirrored data and bills the capacity used to query it. Query acceleration on the shortcuts is optional and bills cache storage; leave it off for demo volumes.

## 10. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| No `OTelSpans` rows in Application Insights | Role assignment not effective yet, wrong endpoint, or the sync condition names another agent | Wait 10 minutes after the assignment; re-run Test connection; check the agent name in the condition |
| Mirrored item lists no tables | No recent data when the item was created | Run the Q12 smoke test, wait, then reconfigure the item's tables |
| Shortcut created but queries fail | Shortcut renamed, or not registered as an external table | Recreate it with the exact source name; check `.show external tables` |
| `DaxLogs()` fails | No access to the monitoring database, or a wrong Query URI or database name | Share the monitoring KQL database (Read) with the identity; fix the placeholders |
| Every turn is `none_observed` | Agent name in `TelemetryConfig()` differs from `gen_ai.agent.name` | Copy the exact name from check T1 |
| Many `ambiguous_overlap` | Turns ran concurrently for one user | Run `runevals` with `--concurrency 1` and one slice at a time |
| Many `telemetry_pending` | Loader ran too soon | Rerun later; raise `delay_minutes` |
| Telemetry tab says tables are missing | Step 10 skipped, or the app was deployed before the tables existed | Run the notebook with `setup_only = True`, then `npx rayfin up` again |

## 11. Prompts for GitHub Copilot

**Implement (coding agent, or Copilot in the IDE):**

> Implement `docs/plans/combined-telemetry.md`, Part A only, on a branch named `feat/combined-telemetry`. Follow `AGENTS.md`. Keep the function, table and column names exactly as the plan specifies. Do not deploy anything. Do not add tests, workflows, packages, linters or Makefiles. Use placeholders, never real IDs or UPNs. When done, run `python scripts/validate_repo.py` and `npm --prefix deep-dives/reviewer-app run build`, update `CHANGELOG.md`, and open a pull request that lists the day-one checks still to verify.

**Deploy (GitHub Copilot CLI with skills-for-fabric installed):**

> Using `docs/plans/combined-telemetry.md` Part B, deploy the combined telemetry deep dive to my demo tenant one step at a time. Before each step that creates or changes an Azure, Microsoft 365 or Fabric resource, show me what you will do and wait for my confirmation. Use `azmon-mirroredcatalogs-operations-cli` for the Mirrored Azure Monitor item and its Eventhouse shortcuts, and `eventhouse-cli` for the `eval_telemetry` database and its functions. Never write tenant IDs, GUIDs, endpoints or UPNs into tracked files. After step 9, run the day-one checks and summarize the results for `docs/tested-with.md`.

## 12. References

- [Sync agent activity to Azure Monitor (preview)](https://learn.microsoft.com/en-us/microsoft-agent-365/admin/sync-agent-activity-azure-monitor)
- [Agent 365 observability attribute reference](https://learn.microsoft.com/en-us/microsoft-agent-365/developer/observability-attribute-reference)
- [Agent 365 observability concepts](https://learn.microsoft.com/en-us/microsoft-agent-365/developer/observability-concepts)
- [Ingest OTLP data into Azure Monitor](https://learn.microsoft.com/en-us/azure/azure-monitor/containers/opentelemetry-protocol-ingestion)
- [Mirror Azure Monitor in Microsoft Fabric](https://learn.microsoft.com/en-us/fabric/mirroring/catalog-mirroring/azure-monitor)
- [Tutorial: configure the Mirror Azure Monitor solution](https://learn.microsoft.com/en-us/fabric/mirroring/catalog-mirroring/azure-monitor-tutorial)
- [Mirror Azure Monitor data in Microsoft Fabric (Azure Monitor view)](https://learn.microsoft.com/en-us/azure/azure-monitor/fundamentals/monitor-cross-domain-fabric)
- [Workspace monitoring overview](https://learn.microsoft.com/en-us/fabric/fundamentals/workspace-monitoring-overview)
- [Cross-Eventhouse and cross-database queries](https://learn.microsoft.com/en-us/kusto/query/cross-cluster-or-database-queries?view=microsoft-fabric)
- [OneLake shortcuts in a KQL database](https://learn.microsoft.com/en-us/fabric/real-time-intelligence/onelake-shortcuts)
- [Query acceleration for OneLake shortcuts](https://learn.microsoft.com/en-us/fabric/real-time-intelligence/query-acceleration-overview)
- [What is Fabric Apps?](https://learn.microsoft.com/en-us/fabric/apps/overview)
- [Develop Fabric apps with AI coding agents](https://learn.microsoft.com/en-us/fabric/apps/ai-agent-development-for-apps)
- [skills-for-fabric](https://github.com/microsoft/skills-for-fabric), including [`azmon-mirroredcatalogs-operations-cli`](https://github.com/microsoft/skills-for-fabric/blob/main/plugins/fabric-skills/skills/azmon-mirroredcatalogs-operations-cli/SKILL.md)

## Appendix: `day-one-checks.kql`

```kusto
// day-one-checks.kql — run in the eval_telemetry KQL database after a Q12 agent smoke run.
// Record each outcome in docs/tested-with.md (Combined telemetry checks T1-T9).

// T1 - Does the Contoso declarative agent appear, with which operations and channel?
//      Also look for Copilot Chat turns (expected: none).
//      Runs counts root spans, because Agent 365 spans arrive with an empty TraceId (TracesWithId shows how many have one).
external_table("OTelSpans")
| where TimeGenerated > ago(2h)
| extend A = todynamic(Attributes), R = todynamic(column_ifexists("ResourceAttributes", dynamic(null)))
| summarize Spans = count(), Runs = countif(isempty(ParentSpanId)), TracesWithId = countif(isnotempty(TraceId))
    by Agent = coalesce(tostring(A["gen_ai.agent.name"]), tostring(R["service.name"])),
       Operation = tostring(A["gen_ai.operation.name"]),
       Channel = tostring(A["microsoft.channel.name"])
| order by Spans desc

// T2 - Are prompts and answers complete, truncated or redacted?
AgentSpans(2h)
| where Operation == "invoke_agent"
| project StartUtc, TraceId, InputChars = strlen(InputMessages), OutputChars = strlen(OutputMessages),
          InputPreview = substring(InputMessages, 0, 600), OutputPreview = substring(OutputMessages, 0, 600)
| order by StartUtc desc
| take 20

// T3 - Is there a tool span for the Fabric call, and what do its arguments hold?
AgentSpans(2h)
| where Operation == "execute_tool"
| summarize Calls = count(), Example = take_any(substring(ToolArgs, 0, 600)) by ToolName, ToolType

// T4 - Which caller identity is reported (object ID, UPN, both)?
AgentRuns(2h)
| summarize Runs = count() by UserObjectId, UserUpn, AccessLevel

// T5 - Do Copilot-originated DAX queries carry a request or conversation ID?
DaxQueries(2h)
| join kind=inner (TestUsers() | project UserUpn) on UserUpn
| project QueryEndUtc, ModelName, ApplicationName, ApplicationContext, CorrelationId, OperationId
| take 20
// If an ID looks promising, search the spans for it:
// AgentSpans(2h) | where * has "<id-from-semanticmodellogs>"

// T6 - Does the runevals conversation ID equal gen_ai.conversation.id?
// Paste three a2a_conversation_id values from .evals/<run_id>/turn_timings.json:
let ids = dynamic(["<a2a-conversation-id-1>", "<a2a-conversation-id-2>", "<a2a-conversation-id-3>"]);
AgentRuns(2h)
| where ConversationId in (ids) or SessionId in (ids) or CorrelationId in (ids)
| project AgentStartUtc, TraceId, ConversationId, SessionId, CorrelationId

// T7 - How far behind is each source? Run it within a minute of a test turn.
TelemetryLag()

// T8 - Schema of the mirrored table, and cross-Eventhouse access to SemanticModelLogs
external_table("OTelSpans") | getschema
DaxLogs() | take 1

// T9 - Which method links each DAX query to an agent run? Expect dax_text (exact) for the queries the agent's Power BI
//      tool ran, because its result embeds the DAX, and tool_window (high) for tool-metadata queries with no text.
TraceDaxLinks(2h)
| summarize Queries = count() by Method, Confidence, DaxStatus
```
