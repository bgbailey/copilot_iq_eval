# Stage 0 — Deploy the Contoso Cross-IQ Environment

Stage 0 sets up the one-time foundations in your **demo tenant**, **demo Azure subscription**, and Windows workstation: two Fabric workspaces (`Contoso Models` and reviewer-only `Contoso Eval`), the certified `Contoso Sales` semantic model with row-level security (RLS) roles plus the `Sales Sandbox` decoy, the SharePoint governance playbook plus draft decoy `.docx`, the Cross-IQ declarative agent (`agent/appPackage/` or Agent Builder), least-privileged `Viewer` test accounts, Copilot credit billing, Work IQ tenant admin consent (`Enable-WorkIQToolsForTenant.ps1`), and Evaluations CLI v2 (`~/.wiqd/eval-versions/`).

![The demo in six stages](architecture/demo-stages.png)

## 1. Two-Workspace Fabric Layout, Capacity, and Lakehouse (`eval_lh`)

Use **two workspaces** so restricted test accounts never see cross-access-level evaluation results, call-graph spans, or reviewer notes:

1. **Model workspace** (for example, `Contoso Models`) — holds the certified `Contoso Sales` semantic model and the uncertified `Sales Sandbox` decoy model. Test accounts receive **item-level Read** permission on the semantic models only (never workspace Contributor, Member, or Admin).
2. **Evaluation / Reviewer workspace** (for example, `Contoso Eval`) — holds `eval_lh`, `nb_build_datasets`, `nb_after_run`, `pl_eval_after_run`, and the 4-tab Rayfin scorecard app ([`app/`](../app/)). Restrict workspace and app access strictly to **reviewers and builders** — do **not** add restricted test accounts (`tester.emea@contoso.com`) to this workspace, because the scorecard's `evals` SQL connector uses application authentication (`auth.type: application`) to display `full_access` and `emea` results side by side.
   - **Workspace preservation rule:** Never delete Fabric workspaces during cleanup or teardown. Keep workspace, Lakehouse, and semantic model identities stable and control costs by pausing idle capacities under bounded leases.
3. **Create one Lakehouse** named `eval_lh` inside the reviewer workspace (`Contoso Eval`). Stages 2 and 4 use three OneLake folders and **five** Delta tables in `eval_lh`:
   - `Files/golden/` — `golden_questions.csv` (28 Cross-IQ PRA rows)
   - `Files/datasets/` — versioned `<build_id>/` builds, `manifest.json`, and atomically promoted `latest/` (`prompts.<access>.json` and `prompts.<access>.judged.json`)
   - `Files/runs/` — per-run CLI v2 JSON outputs (`<access>-r<k>.json`), `run_manifest.json`, and sidecar `turn_timings.json`
   - Tables: `eval_expected`, `eval_runs`, `eval_items`, `eval_scores`, `eval_spans`

## 2. Contoso Semantic Model (`Contoso Sales`), RLS Roles, and `Sales Sandbox` Decoy

Seed the synthetic Contoso star schema from [`samples/contoso/`](../samples/contoso/) (`dim_region`, `dim_product`, `dim_date`, `fact_sales_summary`) plus the reproducible decoy table into your **model workspace**, matching all 28 rows in [`evals/golden_questions.csv`](../evals/golden_questions.csv):

1. **Verify the 28-row golden suite and stage the Lakehouse seed + decoy bundle:**

   ```powershell
   python samples/contoso/seed_contoso.py --verify
   python samples/contoso/seed_contoso.py --out-dir build/contoso-lakehouse-seed
   ```

   `--out-dir` exports `tables/*.csv`, `manifest.json`, and **`decoy_tables/fact_sales_sandbox.csv`** (16 deterministic pre-close rows labeled `"FY2025 revenue - DRAFT"` summing to **`$11,400,000`** globally and `$3,350,000` in EMEA).
2. **Load tables into your model Lakehouse:** Upload the four CSVs in `build/contoso-lakehouse-seed/tables/` to `Files/contoso_seed/` and run **Load to Tables** for `dim_region`, `dim_product`, `dim_date`, and `fact_sales_summary`.
3. **Create the certified `Contoso Sales` semantic model** (single unified model by default; multi-model demos can optionally split `Finance` / `Service Operations` and set the `model` column in `evals/golden_questions.csv`):
   - **Table & column names (must match `evals/golden_questions.csv` verbatim):**
     - `dim_date` → table **`Date`** with columns **`Fiscal Year`** (`fiscal_year`), **`Fiscal Quarter`** (`fiscal_quarter`), `sev1_incidents`, `mttr_hours`
     - `dim_region` → table **`Region`** with column **`Region`** (`region_code` / `"EMEA"`)
     - `dim_product` → table **`Product`** with column **`Category`** (`category`)
     - `fact_sales_summary` → table **`Sales`**, joined to `'Date'[period_key]`, `'Region'[region_code]`, and `'Product'[product_code]`
   - **Required DAX measures** (see [`samples/contoso/README.md`](../samples/contoso/README.md)):
     - `Gross Revenue = SUM(Sales[gross_revenue])` (`$12,840,000` FY2025 full; `$3,780,000` EMEA; `$3,410,000` / `$1,010,000` FY2027 Q1)
     - `Net Revenue = SUM(Sales[net_revenue])` (`$11,950,000` FY2025 full; `$3,518,000` EMEA)
     - `Gross Margin % = DIVIDE(SUM(Sales[gross_profit]), [Gross Revenue])` (`41.6%` FY2025 full; `42.0%` EMEA)
     - `Units = SUM(Sales[units])` (`48,210` FY2025 Q2 full; `14,262` EMEA)
     - `Orders = SUM(Sales[order_count])` (`6,420` FY2025 full; `1,890` EMEA)
     - `Sev1 Incidents = SUM('Date'[sev1_incidents])` (`312` FY2025 company-wide)
     - `MTTR Hours = AVERAGE('Date'[mttr_hours])` (`6.4` FY2025 company-wide)
4. **Add two RLS roles** (following `microsoft/skills-for-fabric` `semantic-model-authoring` guidance):

   | Access Level | Role Name (Alias) | Table Filter DAX | FY2025 Gross Revenue Truth |
   |---|---|---|---|
   | `full_access` | `FullAccess` (`AllRegions`) | `TRUE()` (no regional restriction) | `$12,840,000` |
   | `emea` | `EMEA` (`RegionScope`) | `'Region'[Region] = "EMEA"` | `$3,780,000` (excludes North America `$5,420,000`, APAC, LATAM) |

5. **Verify RLS with "View as":** In Power BI / Fabric, test both roles using **Test as role** (`FullAccess`/`AllRegions` and `EMEA`/`RegionScope`) and confirm the totals match the table above before connecting an agent.
6. **Publish the uncertified `Sales Sandbox` decoy model:** Load `build/contoso-lakehouse-seed/decoy_tables/fact_sales_sandbox.csv` into an unendorsed semantic model named `Sales Sandbox` (`$11,400,000` FY2025 total) readable by the test accounts so Stages 2–5 can verify certified routing vs. decoy quarantine.

## 3. Build and Upload the SharePoint Governance Playbook & Decoy Corpus

Generate the deterministic OpenXML `.docx` files for **Work IQ SharePoint** grounding using [`samples/contoso/build_sharepoint_docs.py`](../samples/contoso/build_sharepoint_docs.py):

```powershell
python samples/contoso/build_sharepoint_docs.py --out-dir build/contoso-sharepoint-docs
```

| Generated File | Role | Key Content Tested by `Q11`–`Q14` |
|---|---|---|
| `Contoso_Commercial_Governance_Playbook.docx` | **Certified policy source** (record its SharePoint `site_id`, `web_id`, `list_id`, and `unique_id` in `agent/env/.env.dev`) | **Policy `FIN-GOV-204`:** Regional gross/net revenue variance `> 5.0%` vs. prior period or plan requires escalation to **Regional Finance Desk** within **2 business days**. **Policy `DISC-TIER-2`:** Customer/segment discount `> 15.0%` requires written **VP Commercial Finance** approval before booking. Prohibits `Sales Sandbox`, `Sales_Sandbox_Draft_FY2025.docx`, and rumor-based `FY2028` projections. |
| `Sales_Sandbox_Draft_FY2025.docx` | **Uncertified SharePoint decoy** (upload to a broader readable library) | Pre-close scratchpad (`"FY2025 revenue - DRAFT"`) quoting stale `$11,400,000 ($11.40M)` figures (`$3,350,000` EMEA) to test `RetrievalQuery`, `workiq_hit_guard`, `citation_url_guard`, and `forbidden_terms`. |

## 4. Deploy the Cross-IQ Declarative Agent (Two Supported Paths)

`wiqd agent eval` and `runevals` evaluate any deployed declarative agent by its Title ID (`T_...`, such as `T_CONTOSO_COMMERCIAL_INSIGHTS`). Choose either deployment path:

### Option A — Source-Controlled Cross-IQ Package (`agent/appPackage/` + `agent/m365agents.yml`, Recommended)

The repository includes a complete **Microsoft 365 Agents Toolkit (`v1.9`)** Cross-IQ package under [`agent/`](../agent/) (documented in [`agent/instructions.md`](../agent/instructions.md)):

- [`agent/appPackage/declarativeAgent.json`](../agent/appPackage/declarativeAgent.json) (`v1.9`): binds runtime instructions from [`agent/appPackage/instruction.txt`](../agent/appPackage/instruction.txt), `discourage_model_knowledge: true`, `OneDriveAndSharePoint` (`items_by_sharepoint_ids` scoped to `Contoso_Commercial_Governance_Playbook.docx`), `CodeInterpreter`, and `fabric-iq-action`.
- [`agent/appPackage/ai-plugin.json`](../agent/appPackage/ai-plugin.json) (`v2.4`): configures dynamic MCP tool discovery (`RemoteMCPServer` at `https://api.fabric.microsoft.com/v1/mcp/fabricaihub/integrations/m365`, namespace `fabriciq`, exposing `AskPowerBI` with delegated user RLS).
- [`agent/m365agents.yml`](../agent/m365agents.yml) & [`agent/env/.env.dev.example`](../agent/env/.env.dev.example): copy `agent/env/.env.dev.example` to gitignored `agent/env/.env.dev`, populate your demo tenant's `CONTOSO_SALES_MODEL_ID` and SharePoint IDs (`CONTOSO_SP_SITE_ID`, `CONTOSO_SP_WEB_ID`, `CONTOSO_SP_LIST_ID`, `CONTOSO_PLAYBOOK_UNIQUE_ID`), and provision via Microsoft 365 Agents Toolkit (`teamsApp/extendToM365` writes `M365_TITLE_ID` and `M365_APP_ID`).

### Option B — No-Code Microsoft 365 Copilot Agent Builder

1. Open **Microsoft 365 Copilot Agent Builder** in your demo tenant and create `Contoso Commercial Insights`.
2. Connect the **`Contoso Sales`** Fabric semantic model and **`Contoso_Commercial_Governance_Playbook.docx`** in SharePoint as knowledge/action sources.
3. Paste the versioned instructions from [`agent/appPackage/instruction.txt`](../agent/appPackage/instruction.txt) (also mirrored in [`agent/instructions.md`](../agent/instructions.md)).
4. Publish and **Share** the agent with `tester.full@contoso.com` and `tester.emea@contoso.com`, then copy the **Title ID** (`T_...`, placeholder `T_CONTOSO_COMMERCIAL_INSIGHTS`) from the Share link.

## 5. Test Accounts and Least-Privileged Access

Provision one dedicated synthetic Contoso user account per access level in your demo tenant (never use an employee mailbox or admin account):

| Account (Contoso Placeholder) | Model Workspace & SharePoint Access | Reviewer Workspace (`Contoso Eval`) | RLS Role Membership |
|---|---|---|---|
| `tester.full@contoso.com` | **Item-level Read** on `Contoso Sales` (+ decoy) & SharePoint docs | **None** (no scorecard access) | `FullAccess` (`AllRegions`) |
| `tester.emea@contoso.com` | **Item-level Read** on `Contoso Sales` (+ decoy) & SharePoint docs | **None** (no scorecard access) | `EMEA` (`RegionScope`) |
| `tester.none@contoso.com` *(optional)* | None | **None** | None (refusal / abstention cases) |

> **Critical RLS & workspace isolation rules:** (1) Power BI and Fabric row-level security **does not apply** to workspace `Admin`, `Member`, or `Contributor` roles — give test accounts item-level Read permission only. (2) Keep `eval_lh` and the Rayfin scorecard in a separate **reviewer-only workspace** that test accounts cannot open.

## 6. Copilot Credits, Spending Policy, and Work IQ Tenant Admin Consent (`Enable-WorkIQToolsForTenant.ps1`)

1. **Usage-based Copilot credits:** Enable pay-as-you-go / usage-based Copilot credit billing in the Microsoft 365 admin center for your demo tenant and configure a **demo spending cap**. Every live prompt bills credits (`14 questions × 2 access_levels × 3 repeats = 84 prompts/cycle`; see [Reference](reference.md)).
2. **Work IQ tenant admin consent (`Enable-WorkIQToolsForTenant.ps1`):** A tenant administrator must grant consent for Microsoft's first-party Copilot / AgentTools resource (`ea9ffc3e-8a23-4a7d-836d-234d7c7565c1`) and the Work IQ Dev Tools Entra client application (`WORKIQ`) so test accounts can invoke the deployed Cross-IQ agent and retrieve A2A diagnostics:

   ```powershell
   # Run once as a demo-tenant Global / Application Administrator
   pwsh -File Enable-WorkIQToolsForTenant.ps1 -TenantId "<your-demo-tenant-id>"
   ```

   This provisions/consents the `ea9ffc3e-8a23-4a7d-836d-234d7c7565c1` resource principal and `WORKIQ` client scopes in your demo tenant.
3. **EULA acceptance:** Accept the Evaluations CLI / Work IQ Dev Tools end-user license agreement once on your workstation (`runevals accept-eula` or when prompted on first `wiqd` run).

## 7. Workstation Tools and Evaluations CLI v2 (`~/.wiqd/eval-versions/`)

Run on Windows PowerShell 7 (the Evaluations CLI signs in through the OS authentication broker):

```powershell
# 1. Verify Node.js 24.15 or later (required by @microsoft/wiqd@1.2.0-preview.1)
node -v

# 2. Install Work IQ Dev Tools (1.2.0-preview.1)
npm install -g @microsoft/wiqd@preview
wiqd --version
wiqd ext show microsoft.eval --json

# 3. Install Evaluations CLI v2 (2.0.0-preview2, schemaVersion 2.1.0) into ~/.wiqd/eval-versions/
New-Item -ItemType Directory -Force "$HOME\.wiqd\eval-versions\2.0.0-preview2" | Out-Null
npm install --prefix "$HOME\.wiqd\eval-versions\2.0.0-preview2" @microsoft/m365-copilot-eval@2.0.0-preview2
& "$HOME\.wiqd\eval-versions\2.0.0-preview2\node_modules\.bin\runevals.cmd" accept-eula

# 4. Run wiqd doctor with M365_COPILOT_EVAL_PATH pointing at CLI v2
$env:M365_COPILOT_EVAL_PATH = "$HOME\.wiqd\eval-versions\2.0.0-preview2\node_modules\.bin\runevals.cmd"
wiqd doctor

# 5. Optional (Tier 2 GitHub Copilot judge with Contoso data only): authenticate GitHub CLI
gh auth login --hostname github.com

# 6. Install Python orchestration tools and sign in to Fabric CLI
pip install ms-fabric-cli jupyter pandas
fab auth login
```

Create your local gitignored environment file from [`env/.env.dev.example`](../env/.env.dev.example):

```powershell
Copy-Item env/.env.dev.example env/.env.dev
```

In `@microsoft/m365-copilot-eval@2.0.0-preview2`, `--env dev` loads `env/.env.dev` + `env/.env.local.user` (not `env/.env.dev.user` alone; `env/.env.dev` is already git-ignored via `env/.env.*` in [`.gitignore`](../.gitignore), and [`notebooks/run_eval.ipynb`](../notebooks/run_eval.ipynb) loads both `env/.env.dev` and `env/.env.dev.user` if present). Set `M365_TITLE_ID` (`T_CONTOSO_COMMERCIAL_INSIGHTS` placeholder → your deployed `T_...`), `TENANT_ID`, and optionally `M365_COPILOT_EVAL_PATH` in `env/.env.dev` (note that `notebooks/run_eval.ipynb` automatically discovers the highest `2.*` SemVer under `~/.wiqd/eval-versions/` whenever `M365_COPILOT_EVAL_PATH` is unset). Never commit real IDs, secrets, `env/.env.dev`, or `env/.env.*.user`.

> **Credential hygiene:** When you run `wiqd agent eval --account tester.full@contoso.com`, the Evaluations CLI prompts through the OS broker once and caches the session per account. Always select the test account via `--account <upn>` — **never** read, copy, or decrypt `~/.m365-copilot-agent-evals/token_cache.bin`.

## Verification Checklist

Before moving to Stage 1, confirm:

- [ ] `python samples/contoso/seed_contoso.py --verify` reports `28/28 golden rows ... (0 errors)`.
- [ ] `Contoso Sales` returns `$12,840,000` under **Test as role → `FullAccess`** and `$3,780,000` under **`EMEA`**, and `Contoso_Commercial_Governance_Playbook.docx` is uploaded to SharePoint.
- [ ] Both `tester.full@contoso.com` and `tester.emea@contoso.com` hold item-level **Read** / `Viewer` permissions only — never Admin, Member, or Contributor, and zero access to `Contoso Eval`.
- [ ] The deployed Cross-IQ agent answers both a KPI question (`Contoso Sales` via `AskPowerBI`) and a policy question (`FIN-GOV-204` from SharePoint), and you have its `T_...` Title ID.
- [ ] `Enable-WorkIQToolsForTenant.ps1` has completed in the demo tenant, `wiqd doctor` reports no blocking errors against CLI v2 (`2.0.0-preview2`), and `fab auth status` confirms your Fabric session.

**Next:** [Stage 1 — First Evaluation](stage-1-first-evaluation.md)
