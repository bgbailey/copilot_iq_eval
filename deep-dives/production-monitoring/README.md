# Production Monitoring: Purview Audit and Agent 365 Telemetry

Offline evaluations with `runevals` catch regressions before you ship. After release, real users ask unexpected questions, share new documents, and surface new latency or tool failures. Combining Microsoft Purview Audit (`CopilotInteraction`, GA) with Microsoft Agent 365 activity sync to Azure Monitor (OpenTelemetry, Preview) closes the loop from production observations back into your offline golden suite.

See [docs/tested-with.md](../../docs/tested-with.md) for tested platform references.

## 1. Microsoft Purview Audit (`CopilotInteraction`, GA)

Microsoft Purview Audit captures user interactions with Microsoft 365 Copilot inside the Microsoft 365 unified audit log (included with Audit Standard when Microsoft 365 Copilot is licensed and active).

- **Operation and record type:** Filter audit searches for `Operation: CopilotInteraction` (`RecordType: 261`) or review the **AI activities** view in Microsoft Purview Data Security Posture Management (DSPM) Activity Explorer.
- **Signals captured:** Interaction timestamp (`CreationDate`), user (`UserID`), host application (`AppHost`), thread and message identifiers (`ThreadID`, `MessageIDs`), `Contexts`, referenced Microsoft 365 resources (`AccessedResources`), and sensitivity labels applied to accessed files.
- **Fabric Data Agent audit logging (Preview):** When enabled in Purview DSPM and Fabric tenant settings (`Allow Microsoft Purview to secure AI interactions`), Purview also logs user prompts and Data Agent responses under `Copilot Interaction` filtered by `Fabric-Data Agent`.
- **What Purview Audit does not capture:** Purview Audit logs user-facing interactions and accessed Microsoft 365 resources; it does not log internal model orchestration traces or Fabric VertiPaq DAX text. Pair Purview Audit with Fabric Workspace Monitoring (`SemanticModelLogs`) when debugging data-layer query behavior.

## 2. Microsoft Agent 365 Activity Sync to Azure Monitor (OpenTelemetry, Preview)

Microsoft Agent 365 collects runtime agent activity in OpenTelemetry (OTel) format and can continuously stream a copy of those traces over OTLP/HTTP into an Azure Monitor Application Insights resource that you own (typically arriving within a few minutes).

- **Scoped sync rules:** Configure sync conditions to stream all agents or only specific agents into a dedicated Application Insights resource.
- **Key OpenTelemetry trace fields:**

| Signal | OpenTelemetry Field | How You Use It |
|---|---|---|
| Agent identity | `gen_ai.agent.name` (or `service.name`) | Separate traffic across agents and environments. |
| End-to-end run | `TraceId` | Group model calls and tool executions for one user turn. |
| Conversation | `gen_ai.conversation.id` | Spot multi-turn retries where users had to re-ask a question. |
| Calling user | `user.id`, `user.email` | Verify authorized cohorts when reported by the agent platform. |
| Model and tokens | `gen_ai.request.model`, `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens` | Track token growth and latency regressions after instruction edits. |
| Tool calls | `execute_tool` spans, `gen_ai.tool.name` | Measure tool invocation rate, duration, and error spikes. |
| Errors | `StatusCode`, `StatusMessage`, `error.type` | Alert on failing MCP connectors, timeouts, or auth errors. |

- **Dashboards and alerting:** Build KQL alerts in Azure Monitor Application Insights (or connect Azure Managed Grafana to Application Insights) to alert on rising `error.type` rates, elevated tool latency, or sudden drops in expected tool calls.
- **Query the same telemetry in Fabric next to DAX logs:** You can expose `OTelSpans`, `OTelEvents`, and `OTelResources` inside Microsoft Fabric without copying data by adding a **Mirrored Azure Monitor** item and OneLake shortcuts in an Eventhouse, then joining agent spans directly against `SemanticModelLogs`. See [Combined Telemetry](../combined-telemetry/README.md) for the KQL functions, loader pipeline, and Reviewer App views.

## 3. Governance Guardrails (Required Before Production Use)

Production telemetry contains real employee and business context. Enforce four non-negotiable guardrails before connecting production signals back to your evaluation workflow:

- **Approved, least-privileged access:** Require formal security and compliance sign-off before granting engineers read access to Purview Audit searches or the Application Insights resource receiving Agent 365 traces (which can include `user.id` and `user.email`).
- **PII redaction and data minimization:** Strip or redact employee names, email addresses, customer identifiers, account numbers, and sensitive document titles during analysis. Never copy raw audit exports into Git repositories, local notebooks, or shared Lakehouses.
- **Retention alignment:** Set Application Insights and Purview audit retention policies to match your organization's legal and privacy retention schedule rather than keeping telemetry indefinitely.
- **Never export raw customer transcripts directly into golden questions:** Treat production logs strictly as pattern discovery. When you spot a recurring failure theme — such as ambiguous fiscal-quarter wording, wrong model routing, or a repeated policy misunderstanding — **rewrite it from scratch as a clean synthetic Contoso (or anonymized synthetic domain) test case** with verified ground-truth `truth_dax` and `expected_response`, then add that synthetic row to your golden suite and run `runevals` before shipping the fix.
