# How It Works

`cfeval` evaluates analytical and workplace answers across Microsoft 365 Copilot Chat, Fabric IQ, and Work IQ by separating **target execution**, **independent telemetry collection**, and **deterministic multi-layer scoring**. Rather than trusting prose fluency or surface citations alone, the harness checks whether the returned value matches ground truth, whether citations point to certified artifacts, and—when Fabric Workspace Monitoring is enabled—whether the semantic model engine actually ran clean DAX against the expected model.

![Copilot × Fabric IQ evaluation architecture](../architecture/simplified-architecture.png)

*(See [Architecture Assets](../architecture/README.md) for PNG exports and editable `.drawio` sources with embedded official Microsoft icons.)*

## End-to-End Pipeline

Every `cfeval run` executes five decoupled stages defined by small Python `Protocol` interfaces in `src/cfeval/interfaces.py`:

1. **Golden Suite & Calibration (`GoldenQuestion`)**: Loads versioned YAML (`schemas/golden.schema.json`, v2) or legacy v1 CSV cases containing the prompt, analytical intent, numeric or structured expectations, tolerances (`rel_tol`, `abs_tol`, `display_tol`), certified artifacts/models, decoys, and optional `reference_dax`.
2. **Target Execution (`Target` protocol)**: Sends each prompt in an isolated conversation turn (`copilot-chat`, GA `fabric-iq-mcp` / `mcp-agent`, `fabric-data-agent`, `transcript-import` / `import`, or offline `mock`) and captures `Answer` text, Graph/MCP citations, tool calls, and UTC request/response timestamps.
3. **Evidence Collection (`EvidenceSource` protocol)**: Queries Fabric Workspace Monitoring (`SemanticModelLogs`) after an ingestion buffer, joining `QueryEnd` DAX queries, `DatabaseName` / `SemanticModelId`, `DurationMs`, `CpuTimeMs`, and `StatusCode` to each turn via `CorrelationId` or bounded user/time windows.
4. **Five-Layer Scoring (`Scorer` protocol)**:
   * **Layer 1 — Deterministic Value Gate (`value`)**: Unit-aware scalar extraction (`exact_match`, `display_rounded`, tolerance) plus structured graders for `ranked_list`, `set`, `table`, `record`, `direction`, `clarification`, and `abstention`.
   * **Layer 2 — Citation & Artifact Gate (`artifact`)**: Verifies expected report/document attributions and flags decoy citations.
   * **Layer 3 — Engine DAX & Model Gate (`model` / `dax`)**: Confirms engine DAX ran on `expected_model`, avoided decoy semantic models, and finished with `DaxErrorCount == 0`.
   * **Layer 4 — Reliability & Paired Statistics**: Computes `pass@1`, observed all-attempt pass rate (`c == n`), `pass^k`, Wilson 95% confidence intervals, and completeness-checked exact paired McNemar $p$-values across baseline vs. candidate runs.
   * **Layer 5 — Calibrated Judge (`judge`, optional)**: Runs an LLM-as-judge (`foundry` / Azure OpenAI) calibrated against human-labelled turns (`Cohen's kappa >= 0.70`) for narrative completeness and `why_consistency`. Judge scores are advisory and never turn a failed deterministic gate into `PASS`.
5. **Artifacts, Gate, & Telemetry Store**: Writes deterministic local JSONL/Markdown bundles (`runs/<run_id>/`) across seven normalized tables (`EvalRun`, `EvalQuestion`, `EvalAsk`, `FabricIqQuery`, `EvalScore`, `EvalResult`, `EvalEvent`), evaluates CI release thresholds (`cfeval gate`), and publishes idempotently (`RowId`) to a Fabric Eventhouse + OneLake shortcuts (`cfeval sync-sql`) powering the HTML report and **GA Microsoft Fabric Apps (`@microsoft/rayfin`)** full-BaaS scorecard.

## Fabric IQ Workload & Semantic Model AI-Readiness

The **Fabric IQ** workload spans six items—**Power BI Semantic Model** (GA; Semantic Views preview), **Data Agent** (default Advanced NL2SQL, 1,000-row preview, M365 Copilot Agent Builder integration, native Application Insights / Microsoft Foundry Observability traces), **Ontology** (Preview; V2 item-scoped MCP `ask_ontology`), **Operations Agent**, **Graph**, and **Planning**.

For **Power BI Semantic Models**, AI-readiness improvements directly influence how both M365 Copilot Chat and GA Fabric IQ MCP agents discover measures and generate DAX:

* **`CustomInstructions`**: Document fiscal calendar definitions, default revenue conventions, and preferred measures in **Prep data for AI**.
* **`VerifiedAnswers`**: Pre-map high-value recurring business questions inside Power BI Copilot (noting that M365 Copilot Chat routing via Fabric IQ can still bypass verified answers, `R4`).
* **Author-defined `Topics`**: Group domain concepts and business vocabulary directly on the semantic model so calling agents disambiguate intent reliably.
* **Measure descriptions, synonyms, certified endorsement, & decoy quarantine**: Hide raw fact columns/surrogate keys, endorse authoritative models, and exclude sandbox models from Copilot search (`R10`).

## Unified Source-Type Evidence and Gate Matrix

Different Microsoft 365 and Fabric grounding surfaces expose different telemetry channels. `cfeval` adapts active gate assertions to the evidence actually observable for each source type and reports the resulting `RoutingEvidence` tier explicitly instead of assuming engine proof where none exists:

| Source Type | Target / Surface | `RoutingEvidence` Tier | Evidence Available | Active Gate Assertions | What Remains Unproven / `INCONCLUSIVE` |
|---|---|---|---|---|---|
| **Power BI semantic model with monitoring** | `copilot-chat` (`fabric-iq`) + Workspace Monitoring KQL | `engine+citations` (or `engine-only` if Copilot omits visible link) | Answer text, Graph report/model citations, and `SemanticModelLogs` `QueryEnd` rows (`QueryText` DAX, `SemanticModelId`, `DurationMs`, `CpuTimeMs`, `StatusCode`, `CorrelationConfidence`). | `value`, `artifact`, `model` (engine routing + decoy model avoidance + zero DAX engine errors), `abstention`. | Under concurrent queries by the same identity without a propagated `CorrelationId`, `CorrelationConfidence` drops to `medium`/`low`. |
| **Power BI semantic model without monitoring** | `copilot-chat` (`fabric-iq`) or `transcript-import` without KQL logs | `citations-only` (or `unverified` if no attributions) | Answer text and Graph response citations (`webUrl`, display title, artifact GUID parsed from Power BI links). | `value`, `artifact` (citation match + cited-decoy check), `abstention`. | Engine DAX text, un-cited background model touches, and `CpuTimeMs` are unavailable; strict `model`/`dax` gates resolve to `INCONCLUSIVE` rather than `PASS`. |
| **Fabric IQ MCP server (GA)** | `fabric-iq-mcp` / `mcp-agent` (`https://fabriciq.svc.cloud.microsoft/v1/mcp/fabriciq`, `X-Variants: Fabric.Routing.FabricIQ.V2`) | `tool_call` (upgradeable to `engine+citations` when paired with Workspace Monitoring) | Answer text and structured invocations across the 6 GA MCP tools (`DiscoverArtifacts`, `ResolveFabricItem`, `GetReportMetadata`, `GetSemanticModelSchema`, `ValueSearch`, `ExecuteQuery`, `maxRows` default `250` / embedded CSV), plus optional `SemanticModelLogs` DAX traces. **No NL answering endpoint**: the calling agent orchestrates discovery, reads `CustomInstructions`/`VerifiedAnswers`/`Topics`, and generates DAX. | `value`, `artifact` / tool-target check, `model` (MCP target item ID + decoy avoidance; engine DAX check when monitoring attached), `abstention`. | Without Workspace Monitoring attached, server-internal VertiPaq sub-queries and `CpuTimeMs` outside the MCP response payload are not observed. |
| **Work IQ documents/sites/messages** | `copilot-chat` (`work-iq`), `@microsoft/m365-copilot-eval` (`1.19.0`) import, or emerging Work IQ Chat REST (`workiq.svc.cloud.microsoft/rest/beta/conversations`, `WorkIQAgent.Ask`) | `citations-only` | Answer text and Microsoft Graph grounding attributions across SharePoint sites, OneDrive files (`.docx`/`.pptx`/`.xlsx`), Teams meeting recaps/chats, and Exchange messages. | `value` (scalars, lists, tables, facts, abstentions), `artifact` (`expected_artifact` / `artifact_aliases` + stale-draft `decoys`). | Semantic model `model` and `dax` engine gates do not apply to unstructured workplace artifacts (`DaxCaptured = false` by design). |

## Related Concepts & Architectural Decisions

* [Evidence Tiers and Verdicts](./evidence-and-verdicts.md) — exact rules for `RoutingEvidence`, `CorrelationConfidence`, and `PASS` / `FAIL` / `INCONCLUSIVE` / `ERROR`.
* [Metrics and Statistical Tests](./metrics.md) — formulas for `pass@1`, observed all-attempt pass rate, `pass^k`, Wilson 95% intervals, completeness-checked McNemar $p$-values, and `MatchKind`.
* [Known Limitations](./limitations.md) — API preview constraints, KQL ingestion lag, and correlation caveats.
* [Telemetry Schema Reference](../reference/telemetry-schema.md) — machine-generated specification for all seven `SCHEMA_VERSION = 2` tables.
* Architecture Decision Records: [ADR 0001](../decisions/0001-two-backends-not-two-harnesses.md) · [ADR 0002](../decisions/0002-deterministic-first-scoring.md) · [ADR 0003](../decisions/0003-target-neutral-evidence-tiers.md) · [ADR 0004](../decisions/0004-eventhouse-telemetry-store.md)
