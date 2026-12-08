# Contoso Commercial Insights — Basic Declarative Agent (Recommended Default)

![Contoso Cross-IQ evaluation approach](../../docs/architecture/approach.png)

This is the default, recommended Contoso declarative agent package. It uses the native Microsoft 365 Copilot `v1.9` **`Fabric`** capability together with a SharePoint-scoped **`OneDriveAndSharePoint`** capability pointing at `Contoso_Commercial_Governance_Playbook.docx` and **`CodeInterpreter`** — with **Web search turned off** and **no custom MCP plugin** to configure.

> **Evaluation validity:** Neither `instruction.txt`, `declarativeAgent.json`, nor this README includes any playbook policy answers, codes, thresholds, approval roles, timelines, or escalation addresses. All governance rules must be retrieved at runtime from SharePoint so evaluations test real grounding rather than prompt memorization.

## Native `Fabric` Capability Behavior & Prerequisites

- **Permissions & RLS:** The native `Fabric` capability (`{"name": "Fabric"}`) queries Microsoft Fabric Power BI semantic models using the **signed-in user's Power BI permissions and Row-Level Security (RLS)**.
- **Model scoping:** The native `Fabric` capability **does not pin a single semantic model by itself** (the `v1.9` schema accepts only `{"name": "Fabric"}`). Model selection relies on **endorsement** (certify `Contoso Sales`; leave `Sales Sandbox` uncertified) plus the routing guidance in `instruction.txt`.
- **Prerequisites:**
  - **Microsoft 365 Copilot Premium** license for the signed-in test user.
  - **Power BI item Read access** on the target certified semantic model (`Contoso Sales`), with the intended RLS role assigned (`FullAccess` or `EMEA`).
- Need explicit Fabric IQ MCP tool discovery (`--list-tools`) or explicit semantic-model artifact IDs in instructions? Use [`agent/advanced/`](../advanced/README.md).

---

## Option A — No-Code Setup in Microsoft 365 Copilot Agent Builder

Build the exact same agent in a few minutes without installing the Agents Toolkit:

1. Open **Microsoft 365 Copilot** → **Create agent** (**Agent Builder**) and choose **Configure**.
2. Set **Name** to `Contoso Commercial Insights` and **Description** to:
   > Cross-IQ commercial analytics and governance assistant for Contoso (`@contoso.com`), grounded in certified Microsoft Fabric semantic models and Contoso's Commercial Governance Playbook in SharePoint.
3. Under **Knowledge**:
   - Attach **`Contoso_Commercial_Governance_Playbook.docx`** from your demo-tenant SharePoint library (do **not** attach `Sales_Sandbox_Draft_FY2025.docx`).
   - Turn **Web search** **OFF** (keeps the external-data control test clean and prevents ungrounded public-web drift).
4. Under **Capabilities**:
   - Toggle **Fabric** **ON**.
   - Optionally toggle **Code interpreter** **ON** for ratio and variance checks.
5. Under **Instructions**, paste the exact routing-only text from [`appPackage/instruction.txt`](appPackage/instruction.txt).
6. Add the four giveaway-free conversation starters from [`appPackage/declarativeAgent.json`](appPackage/declarativeAgent.json), then click **Create** (or **Update**) and record the agent's Title ID as `M365_AGENT_ID` in `env/.env.agent` (copied from `env/.env.agent.example`).

---

## Option B — Pro-Code Packaging via Microsoft 365 Agents Toolkit (`m365agents.yml`)

| File | Purpose |
| --- | --- |
| `m365agents.yml` | Agents Toolkit (`v1.9`) provision pipeline (`create` → `zipAppPackage` → `validateAppPackage` → `update` → `extendToM365`). |
| `env/.env.dev.example` | Placeholder template for `TEAMS_APP_ID` and SharePoint IDs for `Contoso_Commercial_Governance_Playbook.docx`. |
| `appPackage/manifest.json` | Teams app manifest (`v1.19`) registering `contosoCommercialInsights`. |
| `appPackage/declarativeAgent.json` | Declarative agent (`v1.9`) with `Fabric`, `OneDriveAndSharePoint`, and `CodeInterpreter` (no `WebSearch`, no `actions[]`). |
| `appPackage/instruction.txt` | Routing-only runtime instructions with zero embedded policy answers. |

### Provision Steps

1. Copy `agent/basic/env/.env.dev.example` to `agent/basic/env/.env.dev` (git-ignored) and fill in your demo-tenant SharePoint IDs for `Contoso_Commercial_Governance_Playbook.docx` (`CONTOSO_SP_SITE_ID`, `CONTOSO_SP_WEB_ID`, `CONTOSO_SP_LIST_ID`, `CONTOSO_PLAYBOOK_UNIQUE_ID`).
2. From `agent/basic/`, run the Agents Toolkit provision command (`atk provision --env dev`, or **Provision** in VS Code Microsoft 365 Agents Toolkit).
3. Copy the generated `M365_TITLE_ID` value into `M365_AGENT_ID` inside the repository root `env/.env.agent` (git-ignored, copied from `env/.env.agent.example`) before running `runevals --env agent`.
