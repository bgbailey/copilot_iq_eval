# Step 1: Set up the demo environment

Set up the Contoso data, two least-privileged test users, the declarative agent, and the Evaluations CLI once. After setup, the core evaluation loop takes about 15 minutes.

![The approach](../docs/architecture/approach.png)

## 1. Create two Fabric workspaces

Use two separate workspaces so restricted test users never see cross-user evaluation results:

- **Model workspace** (for example, Contoso Models): holds the certified **Contoso Sales** semantic model and the uncertified **Sales Sandbox** trap model.
- **Reviewer workspace** (for example, Contoso Eval): holds the `eval_lh` Lakehouse, the Fabric notebooks (`nb_build_datasets`, `nb_load_results`), the `pl_load_results` pipeline, and the `EvalScorecard` Power BI report. Keep restricted test users out of this workspace.
- **Keep workspaces intact:** never delete Fabric workspaces during cleanup; pause idle capacities instead to control cost.

## 2. Load the Contoso models and the sandbox trap

Verify the golden numbers and export the star-schema CSVs plus the stale sandbox trap:

```powershell
python samples/contoso/seed_contoso.py --verify
python samples/contoso/seed_contoso.py --out-dir build/contoso-lakehouse-seed
```

- Upload `dim_region.csv`, `dim_product.csv`, `dim_date.csv`, and `fact_sales_summary.csv` from `build/contoso-lakehouse-seed/tables/` into your model workspace and create the certified **Contoso Sales** semantic model.
- Add two row-level security roles on **Contoso Sales**:
  - `FullAccess`: `TRUE()` (FY2025 gross revenue = $12.84M)
  - `EMEA`: `'Region'[Region] = "EMEA"` (FY2025 gross revenue = $3.78M)
- Test both roles with **View as** in Power BI before continuing.
- Load `build/contoso-lakehouse-seed/decoy_tables/fact_sales_sandbox.csv` into an uncertified **Sales Sandbox** model ($11.40M stale FY2025 total) readable by both test users so the evaluation can catch wrong-source routing.

## 3. Build and upload the SharePoint playbook and draft decoy

Generate the two Word documents for Work IQ testing:

```powershell
python samples/contoso/build_sharepoint_docs.py --out-dir build/contoso-sharepoint-docs
```

- Upload `Contoso_Commercial_Governance_Playbook.docx` to a SharePoint library your test users can read. It contains the variance and discount policies plus a canary escalation mailbox (`variance-desk@contoso.com`) that appears nowhere else, so a right answer proves real SharePoint retrieval.
- Upload `Sales_Sandbox_Draft_FY2025.docx` to a broader readable SharePoint library as the out-of-date draft trap.

## 4. Provision two least-privileged test users

Create or select two test users in your demo Microsoft 365 tenant:

- `tester.full@contoso.com` — assigned to the `FullAccess` role on **Contoso Sales**.
- `tester.emea@contoso.com` — assigned to the `EMEA` role on **Contoso Sales**.
- Assign both users a **Microsoft 365 Copilot Premium** licence and enable metered Copilot credits with a spending cap.
- Grant them **Viewer** (or item-level Read) access on the semantic models only. Never make test users workspace Admin, Member, or Contributor, because those roles bypass row-level security.

## 5. Publish the default declarative agent

- Follow `agent/basic/` to publish **Contoso Commercial Insights** using Agent Builder or the native declarative agent manifest (`Fabric` capability + SharePoint scoping to `Contoso_Commercial_Governance_Playbook.docx`).
- Keep policy thresholds and the canary mailbox out of the agent instructions so SharePoint retrieval is genuinely tested.
- Need the pro-code Fabric IQ MCP server variant instead? Use `agent/advanced/`.
- Record the published agent ID (`T_...`).

## 6. Install the Evaluations CLI, grant admin consent, and pre-sign in

- **Tenant admin prerequisite:** ask a demo-tenant administrator to approve the **Admin-approved WorkIQ Client App** following the Evaluations CLI's own tenant admin consent instructions.
- **Install the Evaluations CLI v2 preview** (supports Windows PowerShell 7 as well as macOS and Linux; exact tested versions are in [Tested with](../docs/tested-with.md)):

```powershell
npm install -g @microsoft/m365-copilot-eval@preview
runevals accept-eula
runevals --version
```

Installing either npm tag replaces the global `runevals` command; confirm `runevals --version` reports major version `2`.

- **Configure environment files:** copy `env/.env.agent.example` to gitignored `env/.env.agent` and `env/.env.chat.example` to gitignored `env/.env.chat`:
  - `env/.env.agent` holds your demo `TENANT_ID`, optional judge settings, and agent configuration.
  - `env/.env.chat` holds `TENANT_ID` (and optional judge settings) **only** — leave out `M365_AGENT_ID`, `M365_TITLE_ID`, and `AGENT_ID` (and make sure no `.env` or `.env.local.user` file in the repo root or `env/` defines them, since `runevals` auto-loads those files even under `--env chat`).
- **Pre-sign in each test user:** run one quick interactive prompt per test account (`tester.full@contoso.com` and `tester.emea@contoso.com`) so the OS sign-in broker caches each test account cleanly before batch runs.
- **Run the pre-flight check:**

```powershell
pwsh -File scripts/preflight.ps1
```

On macOS or Linux without PowerShell 7, verify `runevals --version`, `python --version`, and `fab auth status` directly.

## Ready check

Ask both test users *"What was gross revenue in FY2025?"* in Copilot Chat. Confirm `tester.full@contoso.com` sees **$12.84M** and `tester.emea@contoso.com` sees **$3.78M** before moving to Step 2.

---

**Next:** [Step 2 — Run the evaluation](2-run.md) · [Tested with](../docs/tested-with.md)
