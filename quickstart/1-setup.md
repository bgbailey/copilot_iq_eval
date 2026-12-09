# Step 1: Set up the demo environment

Want to see Q12 graded locally before setting up a tenant? Run `python scripts/show_q12.py` first. When you are ready to run in your own demo tenant, work through these two phases in order: **Authorize and isolate**, then **Prepare the workstation**.

![The approach](../docs/architecture/approach.png)

## 1. Authorize and isolate

- **Tenant admin consent:** have a demo-tenant administrator grant [WorkIQ Client App consent](https://github.com/microsoft/work-iq/blob/main/ADMIN-INSTRUCTIONS.md).
- **Operator readiness:** confirm Microsoft 365 Copilot Premium licensing, metered Copilot credits with a spending cap, and two non-admin run-as test identities (`tester.full@contoso.com` and `tester.emea@contoso.com`).
- **Separate workspaces (run-as user vs. reviewer):**
  - **Model workspace** (for example, Contoso Models): holds the certified **Contoso Sales** semantic model and the uncertified **Sales Sandbox** trap model. Give each tester **Viewer** access in this workspace, or item-level **Read** on the models if sufficient. Never assign test users Admin, Member, or Contributor, because those roles bypass row-level security.
  - **Reviewer / results workspace** (for example, Contoso Eval): holds `eval_lh`, `nb_build_datasets`, `nb_load_results`, `pl_load_results`, and `EvalScorecard`. Give **neither** tester access to this workspace.
  - **Keep workspaces intact:** never delete Fabric workspaces during cleanup; pause idle capacities instead to control cost.
- **Seed approved synthetic data and verify RLS:** follow [`samples/contoso/README.md`](../samples/contoso/README.md) to verify and export the star-schema CSVs, load **Contoso Sales** and the **Sales Sandbox** trap, and generate the SharePoint playbook and draft decoy:

```powershell
python samples/contoso/seed_contoso.py --verify
python samples/contoso/seed_contoso.py --out-dir build/contoso-lakehouse-seed
python samples/contoso/build_sharepoint_docs.py --out-dir build/contoso-sharepoint-docs
```

  - Configure two row-level security roles on **Contoso Sales**:
    - `FullAccess` (`tester.full@contoso.com`): all permitted sales rows (`TRUE()`), NOT an elevated workspace role ($12.84M FY2025 gross revenue).
    - `EMEA` (`tester.emea@contoso.com`): `'Region'[Region] = "EMEA"` ($3.78M FY2025 gross revenue).
  - Verify row-level security for **each** identity with **View as** in Power BI before continuing.
  - Upload `Contoso_Commercial_Governance_Playbook.docx` (contains canary mailbox `variance-desk@contoso.com`) and `Sales_Sandbox_Draft_FY2025.docx` (trap) to SharePoint libraries readable by both testers.
- **Publish and share the declarative agent:** follow [`agent/basic/README.md`](../agent/basic/README.md) to publish **Contoso Commercial Insights** (native `Fabric` capability + SharePoint scoping, zero policy answers in instructions) and share it with both testers. Record its deployed agent ID. Need the pro-code MCP variant instead? See [`agent/advanced/`](../agent/advanced/README.md).

## 2. Prepare the workstation

- **Check supported versions:** verify the current preview release and Node.js minimum in Microsoft's [Evaluations CLI overview](https://learn.microsoft.com/en-us/plugins/evaluations-cli-overview), the [v2 upgrade guide](https://github.com/microsoft/m365-copilot-eval/blob/main/docs/upgrade-to-v2.md), and [Tested with](../docs/tested-with.md). Note that the CLI version and the dataset `schemaVersion` are separate numbers (see [Tested with](../docs/tested-with.md)).
- **Install and check `runevals`:**

```powershell
npm install -g @microsoft/m365-copilot-eval@preview
runevals --version
```

  Stop if `runevals --version` does not report a supported v2 preview release. Installing either npm tag replaces the global `runevals` command.
- **Review CLI terms and initialize (no prompts sent):** review the Evaluations CLI terms and, if accepted, run:

```powershell
runevals accept-eula
runevals --init-only
```

  `--init-only` is optional and prepares the local Python runtime; neither command sends an evaluation prompt.
- **Configure isolated environment files:** copy `env/.env.chat.example` to gitignored `env/.env.chat` and `env/.env.agent.example` to gitignored `env/.env.agent`:
  - `env/.env.chat` holds `TENANT_ID` (and optional judge settings) **only**. Make sure neither your shell environment nor any dotenv layer loaded for Chat (`.env`, `.env.local*`, `env/.env.local*`, `env/.env.chat*`) sets `M365_AGENT_ID`, `M365_TITLE_ID`, or `AGENT_ID`.
  - Keep your deployed agent ID isolated in `env/.env.agent` (never loaded for Chat) and replace the `<your-agent-title-id>` placeholder before agent runs.
- **Sign in each tester interactively** via the OS sign-in broker (never inspect or copy any token cache).
- **Run the offline pre-flight check:**

```powershell
pwsh -File scripts/preflight.ps1
```

  On macOS or Linux without PowerShell 7, check `runevals --version`, `python --version`, and your Chat/agent environment variables directly.

## Ready check

Ask both test users *"What was gross revenue in FY2025?"* in Copilot Chat. Confirm `tester.full@contoso.com` sees **$12.84M** and `tester.emea@contoso.com` sees **$3.78M** before moving to Step 2.

---

**Next:** [Step 2 — Run the evaluation](2-run.md) · [Tested with](../docs/tested-with.md)
