# Optional Deep Dives

Finish the 15-minute Core Path first so you have a working evaluation loop, a golden question suite, and your first pass/fail scorecard. Reach for the optional modules below only when you need deeper diagnostics, statistical rigor, custom judging, component testing, production telemetry, tenant onboarding, or a lightweight reviewer sign-off app.

All tested package and CLI versions are tracked in [docs/tested-with.md](../docs/tested-with.md). Every example in this folder uses synthetic Contoso (`@contoso.com`) data and `runevals` from the Microsoft 365 Copilot Evaluations CLI (`@microsoft/m365-copilot-eval@preview`).

## Choose a Deep Dive

| Module | What It Covers | When to Reach for It |
|---|---|---|
| [Trace the Answer](trace-the-answer/README.md) | End-to-end tracing from client turn timings (`turn_timings.json`) through SharePoint retrieval, MCP tool calls, and Fabric Workspace Monitoring (`SemanticModelLogs`) into `eval_spans`, plus a KQL starter query and an advanced tool-call overlay. | When a wrong answer or slow turn needs proof of which SharePoint document, MCP tool, semantic model, and `ExecutingUser` identity ran. |
| [Combined Telemetry](combined-telemetry/README.md) | Zero-copy Agent 365 OpenTelemetry mirroring (`Mirrored Azure Monitor` → `eval_telemetry` Eventhouse) joined to `SemanticModelLogs` DAX via KQL, loaded by `nb_load_telemetry` / `pl_load_telemetry` into `trace_turns`, `trace_spans`, and `telemetry_health`. | When you want per-answer agent reasoning/model/tool/DAX waterfalls, token usage, latency breakdown, and certified-model evidence inside Fabric without copying Azure Monitor logs. |
| [Statistics](statistics/README.md) | Repeat reliability (`pass^k`), Wilson 95% confidence intervals, and paired before/after testing at the question or cluster level. | Before claiming an agent change improved accuracy or before setting sample sizes and repeat counts. |
| [Judges](judges/README.md) | Comparing code checks only vs. code checks plus a Microsoft Foundry judge, the GitHub Copilot trial judge footnote, custom `.prompty` rubrics, and a 20-answer human calibration checklist. | When deterministic checks pass terse or subtly hallucinated answers and you want calibrated LLM grading. |
| [Data Agent Evaluation](data-agent-eval/README.md) | Standalone evaluation of a Microsoft Fabric Data Agent with `fabric-data-agent-sdk` (`evaluate_data_agent`, Preview) plus when Copilot Studio Agent Evaluation (GA) applies. | When you want to isolate Fabric Data Agent query accuracy before testing the blended Microsoft 365 Copilot answer. |
| [Production Monitoring](production-monitoring/README.md) | Continuous production visibility using Microsoft Purview Audit (`CopilotInteraction`, GA) and Microsoft Agent 365 activity sync to Azure Monitor (OpenTelemetry, Preview), with privacy guardrails. | After release, when you want to catch real-world drift and turn recurring failures into synthetic golden questions. |
| [Bring Your Own Tenant](bring-your-own-tenant/README.md) | Replacing Contoso with your own semantic models, SharePoint policies, least-privileged `Viewer` test users, and golden questions, plus a prompt and judge-token budget calculator. | When you are ready to run this accelerator against your own organization's demo or pre-production tenant. |
| [Reviewer App](reviewer-app/README.md) | Three-tab Microsoft Fabric Apps (`@microsoft/rayfin`) web app (`Results`, `Telemetry`, and `Review`) reading core and optional combined-telemetry tables in `eval_lh` and saving human sign-offs in Fabric SQL (`ReviewNote`). | When reviewers want an in-Fabric sign-off workflow and per-answer trace waterfalls alongside the one-page Power BI executive scorecard. |
| [Microsoft IQ Demo](microsoft-iq-demo/README.md) | A 25-minute iterative Microsoft 365 Copilot demo that chains Fabric IQ (certified models), Work IQ (SharePoint plan, policies and notes) and Web IQ (public context), with a click-to-copy prompt deck and a DAX proof page. | When you need to show what Microsoft IQ delivers to an audience, not how to evaluate it. |

## What's Next: Foundry IQ

This accelerator focuses on grounding Microsoft 365 Copilot across Work IQ (SharePoint) and Fabric IQ (certified Power BI semantic models). Teams also ask how Foundry IQ fits into the same evaluation workflow.

- Foundry IQ (Azure AI Search) knowledge bases expose a Model Context Protocol (MCP) endpoint with the `knowledge_base_retrieve` tool for Microsoft Foundry Agent Service and pro-code or hosted agents.
- Native integration of a Foundry IQ knowledge base inside a Microsoft 365 Copilot declarative agent is not yet documented.
- Because that integration path is not yet documented, Foundry IQ is tracked here transparently as a "what's next" horizon item rather than as a working path in this repository.
- Once Microsoft documents connecting Foundry IQ knowledge bases to Microsoft 365 Copilot declarative agents, the same evaluation pattern applies: verify retrieved source provenance separately from answer text, enforce least-privileged per-user permissions at query time, and gate changes on synthetic golden questions.
