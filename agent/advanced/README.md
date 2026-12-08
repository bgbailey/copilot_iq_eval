# Contoso Commercial Insights (MCP) — Pro-Code Fabric IQ MCP Action Variant

![Contoso Cross-IQ evaluation approach](../../docs/architecture/approach.png)

This pro-code variant binds Microsoft Fabric explicitly as a dynamic-discovery **`RemoteMCPServer`** plugin (`appPackage/ai-plugin.json`, `v2.4`) targeting `https://api.fabric.microsoft.com/v1/mcp/fabricaihub/integrations/m365`, alongside a SharePoint-scoped **`OneDriveAndSharePoint`** capability pointing at `Contoso_Commercial_Governance_Playbook.docx` and **`CodeInterpreter`** (with Web search omitted).

Use [`agent/basic/`](../basic/README.md) by default if you prefer the native `v1.9` `Fabric` capability with zero MCP plugin wiring. Use `agent/advanced/` when you want explicit semantic-model artifact ID routing in `instruction.txt` or MCP tool inspection with `runevals --list-tools`.

> **Evaluation validity:** Neither `instruction.txt`, `declarativeAgent.json`, `ai-plugin.json`, nor this README contains any playbook policy answers, codes, thresholds, approval roles, timelines, or escalation addresses.

## Package Layout

| File | Purpose |
| --- | --- |
| `m365agents.yml` | Agents Toolkit (`v1.9`) provision pipeline for `Contoso Commercial Insights (MCP)`. |
| `env/.env.dev.example` | Placeholder template with a distinct `TEAMS_APP_ID`, `CONTOSO_SALES_MODEL_ID`, and SharePoint IDs for `Contoso_Commercial_Governance_Playbook.docx`. |
| `appPackage/manifest.json` | Teams app manifest (`v1.19`) registering `contosoCommercialInsightsMcp`. |
| `appPackage/declarativeAgent.json` | Declarative agent (`v1.9`) binding `OneDriveAndSharePoint`, `CodeInterpreter`, and `fabric-iq-action`. |
| `appPackage/ai-plugin.json` | API plugin (`v2.4`) configured for dynamic Fabric IQ MCP tool discovery (`functions: []`, `run_for_functions: ["*"]`). |
| `appPackage/instruction.txt` | Routing-only runtime instructions with `${{CONTOSO_SALES_MODEL_ID}}` and zero embedded policy answers. |

## Provision Steps

1. Copy `agent/advanced/env/.env.dev.example` to `agent/advanced/env/.env.dev` (git-ignored) and populate:
   - `CONTOSO_SALES_MODEL_ID`: semantic model artifact GUID for your certified `Contoso Sales` model.
   - `CONTOSO_SP_SITE_ID`, `CONTOSO_SP_WEB_ID`, `CONTOSO_SP_LIST_ID`, `CONTOSO_PLAYBOOK_UNIQUE_ID`: SharePoint IDs for `Contoso_Commercial_Governance_Playbook.docx`.
2. From `agent/advanced/`, provision with Microsoft 365 Agents Toolkit (`atk provision --env dev`).
3. Copy the generated `M365_TITLE_ID` value into `M365_AGENT_ID` inside the repository root `env/.env.agent` (git-ignored, copied from `env/.env.agent.example`).

## Discovering Deployed MCP Tools (`runevals --list-tools`)

Because `ai-plugin.json` uses dynamic discovery (`functions: []`), the portable core datasets under `evals/` deliberately omit hardcoded tool names, plugin IDs, and `default_allowed_tools`. After deploying this agent to your demo tenant, inspect the live tool identifiers with `@microsoft/m365-copilot-eval@preview`:

```powershell
runevals --env agent --list-tools
# or pass an explicit title ID:
runevals --list-tools <M365_AGENT_ID>
```

`runevals --list-tools` prints:
- The exact `namespace_toolname` strings to place in a local dataset copy's `default_allowed_tools` if an A2A tool call pauses for confirmation.
- The exact `{ plugin_id, toolset_id, function_name }` identities to use if you choose to add optional `ToolCallSelection` or `ToolCallExecution` checks in a tenant-specific evaluation copy.
