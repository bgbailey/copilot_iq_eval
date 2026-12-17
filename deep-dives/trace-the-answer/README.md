# Trace the Answer End to End

When Copilot gives a wrong figure, cites a draft document, or feels slow, the final answer text alone rarely proves where the failure happened. This guide explains how to trace an answer from the workstation runner through Work IQ SharePoint retrieval, MCP tool calls, and Microsoft Fabric Workspace Monitoring (`SemanticModelLogs`) into `eval_spans`.

See [docs/tested-with.md](../../docs/tested-with.md) for tested CLI and platform versions.

> **Upgrade path — trace-backed turn-to-DAX links:** When Microsoft Agent 365 activity sync and Mirrored Azure Monitor are configured, turn-to-DAX links for the declarative agent can be backed by server-side OpenTelemetry agent and tool spans instead of relying only on client turn windows. See [Combined Telemetry](../combined-telemetry/README.md) for the zero-copy `eval_telemetry` Eventhouse, `nb_load_telemetry` loader, and Reviewer App **Telemetry** tab and **Trace** panel.

## Files in This Folder

- [dax_by_test_account.kql](dax_by_test_account.kql) — Ready-to-run KQL query for your Fabric Workspace Monitoring Eventhouse (`SemanticModelLogs`), including a deduplicated per-account trace and a commented per-turn windowed correlation example.
- [tool-call-overlay.example.json](tool-call-overlay.example.json) — Schema-valid v2 overlay showing how to add `ToolCallSelection`, `ToolCallExecution`, and `default_allowed_tools` exclusively inside `agent/advanced/` after discovering live tool identities with `runevals --list-tools <your-agent-id>`.

## End-to-End Trace Pipeline

No single telemetry stream sees the entire turn. Tracing joins four complementary sources into the five layers of `eval_spans` (`turn`, `workiq`, `mcp`, `fabric`, and `citation`):

1. **Copilot turn timings (`turn_timings.json`)** — Run `runevals` sequentially with `--concurrency 1` so each test account executes one prompt at a time. The workstation runner captures client-clock `started_utc`, `ended_utc`, `acquisition_ms`, `a2a_request_id`, and `a2a_conversation_id` into `turn_timings.json` without mutating the CLI output JSON. Never subtract `server_response_timestamp` from client timestamps, because clock skew can produce negative or distorted durations.
2. **Work IQ SharePoint retrieval (`items[].diagnostics.retrieval_executions[]`)** — Emitted into CLI output JSON only when `RetrievalQuery` or `RetrievalResult` resolves on an item. Captures query strings, result counts, `retrievalHits[].webUrl`, and text extracts. The CLI strips retrieval `latencyMs` before saving results, so `workiq` spans store `duration_ms` as null while still proving which SharePoint URLs were retrieved.
3. **MCP tool calls (`items[].diagnostics.tool_calls`)** — Emitted only when `ToolCallSelection` or `ToolCallExecution` resolves. Captures `selected_functions`, execution `response_status`, and MCP `inputs.arguments`.
4. **Fabric Workspace Monitoring (`SemanticModelLogs`)** — Queried after the run against the monitoring Eventhouse using `dax_by_test_account.kql` or `nb_after_run`. Records the exact semantic model (`ItemName` and `ItemId`), `ExecutingUser` for row-level security verification, generated DAX (`EventText`), engine wall time (`DurationMs`), and VertiPaq CPU time (`CpuTimeMs`).
5. **Response citations (`response_citation`)** — Parsed from `[N](https://...)` Markdown links in the saved answer text to confirm whether cited links point to certified artifacts or uncertified decoys.

## Observed Facts vs. Windowed Candidate Associations

Be explicit when presenting trace evidence to reviewers: some fields are directly observed facts, while the link between a Copilot turn and a Fabric DAX query is a windowed candidate association.

- **Directly observed facts:** The saved prompt and answer text, Markdown citation URLs, opt-in `retrievalHits[].webUrl`, opt-in MCP `inputs.arguments`, and Fabric `SemanticModelLogs` rows (`ItemName`, `ExecutingUser`, `EventText`, `DurationMs`, and `CpuTimeMs`) are observed directly from their source systems.
- **Windowed candidate associations:** Fabric `SemanticModelLogs` does not carry the Microsoft 365 Copilot `conversation-id` or `request-id`. Instead, `nb_after_run` and `dax_by_test_account.kql` deduplicate `QueryEnd` and `QueryBegin` events by `OperationId` (preferring `QueryEnd`), match by `ExecutingUser`, and associate DAX intervals `[QueryStartUtc, QueryEndUtc]` against sequential turn windows `[TurnStartUtc - skew, TurnEndUtc + skew]` (default `clock_skew_seconds = 3.0`).

Every item and `fabric` span carries an explicit `correlation_status` so reviewers never mistake a heuristic window match for a cryptographic trace ID:

| `correlation_status` | Meaning | Timing Attribution Behavior |
|---|---|---|
| `matched_unique` | Exactly one deduplicated DAX query for `ExecutingUser` overlapped a single non-overlapping turn window. | Clipped to `[TurnStartUtc, TurnEndUtc]` and recorded in `attributed_fabric_dax_ms`. |
| `matched_multi` | Two or more DAX queries fell cleanly inside a single turn window. | Clipped intervals are unioned so parallel or retry queries are never double-counted and never exceed `acquisition_ms`. |
| `ambiguous_overlap` | A DAX query overlapped more than one turn window for the same user. | Timing attribution is refused (`null`) rather than guessed. |
| `none_observed` | Workspace Monitoring was queried and turn windows were sequential, but zero DAX queries ran for that user during the turn. | `attributed_fabric_dax_ms = 0`. Expected for SharePoint-only policy prompts and refusals; investigate if a KPI prompt answered from memory. |
| `monitoring_unconfigured` | No monitoring Eventhouse query URI and database were provided to `nb_after_run`. | Timing attribution is `null`; answer and CLI citation checks still run normally. |

Two additional operational states can appear if prerequisites fail: `unsequenced_concurrency` when turns for the same account ran concurrently instead of with `--concurrency 1`, and `monitoring_error` when the Eventhouse query failed.

## Reading VertiPaq Cache Hits and Multi-Core CPU Time

Two normal Analysis Services and VertiPaq behaviors often confuse reviewers the first time they read `SemanticModelLogs`:

- **VertiPaq cache hits (`0 ms` or `15.6 ms`):** Warm formula-engine or storage-engine cache hits frequently log `DurationMs = 0` or `15.6` milliseconds because of standard Windows clock quantization ticks (roughly 15.625 ms). A `0 ms` or `15.6 ms` entry is not a missing query; it still proves that the certified `Contoso Sales` model ran under the test account's `ExecutingUser` identity.
- **Multi-core `CpuTimeMs` exceeding wall time:** VertiPaq parallelizes storage-engine scans across multiple CPU cores. A query that takes 25 ms of wall-clock `DurationMs` across four cores can report `CpuTimeMs = 100`. Always track `fabric_cpu_ms` separately from wall-clock elapsed duration (`attributed_fabric_dax_ms` vs. `non_dax_turn_elapsed_ms`), and never subtract `CpuTimeMs` from `acquisition_ms`.

## How to Use the KQL Query

1. Run your evaluation with `--concurrency 1` so `turn_timings.json` records non-overlapping windows per test account.
2. Wait 30 to 180 seconds for Fabric Workspace Monitoring Eventhouse ingestion to catch up.
3. Open [dax_by_test_account.kql](dax_by_test_account.kql) in your Workspace Monitoring Eventhouse query editor.
4. Set `testUser` (for example, `tester.emea@contoso.com`), `windowStart`, and `windowEnd` in Part 1 to inspect deduplicated DAX rows, verify `ExecutingUser`, and check `IsDecoyModel`.
5. Optionally uncomment Part 2 and paste sequential turn rows from `turn_timings.json` to inspect per-turn `correlation_status` (`matched_unique`, `matched_multi`, `ambiguous_overlap`, or `none_observed`).

## Adding Tool-Call Checks Only in `agent/advanced/`

Tool identifiers such as `plugin_id`, `toolset_id`, and `function_name` vary by tenant and deployed agent package. Hardcoding unverified tool names across core datasets causes brittle false failures when another team deploys the agent.

1. Keep core datasets portable without hardcoded tenant-specific tool-call assertions.
2. After deploying your declarative agent, discover its exact runtime tool identifiers first:

```powershell
runevals --list-tools <your-agent-id> --account tester.full@contoso.com
```

3. Copy [tool-call-overlay.example.json](tool-call-overlay.example.json) into `agent/advanced/` and replace `<your-agent-id>`, `<discovered-toolset-id>`, `<discovered-function-name>`, and `<discovered-allowed-tool-id>` with the exact values printed by `runevals --list-tools`.
4. Run `runevals` against that advanced overlay when you specifically need opt-in `items[].diagnostics.tool_calls` capture and strict MCP tool-selection grading.
