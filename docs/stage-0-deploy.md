# Stage 0 — Deploy the Contoso Demo Environment

Stage 0 sets up the one-time foundations in your **demo tenant**, **demo Azure subscription**, and Windows workstation: the Fabric workspace and Lakehouse, the Contoso semantic model with row-level security (RLS) roles, the declarative agent in Agent Builder, least-privileged test accounts, Copilot credit billing, Work IQ admin consent, and the CLI tools.

![The demo in six stages](architecture/demo-stages.png)

## 1. Two-Workspace Fabric Layout, Capacity, and Lakehouse (`eval_lh`)

Use **two workspaces** so restricted test accounts never see cross-access-level evaluation results or reviewer notes:

1. **Model workspace** (for example, `Contoso Models`) — holds the certified `Contoso Sales` semantic model (and optional `Sales Sandbox` decoy). Test accounts receive **item-level Read** permission on the semantic model only (never workspace Contributor, Member, or Admin).
2. **Evaluation / Reviewer workspace** (for example, `Contoso Eval`) — holds `eval_lh`, `nb_build_datasets`, `nb_after_run`, `pl_eval_after_run`, and the Rayfin scorecard app (`app/`). Restrict workspace and app access strictly to **reviewers and builders** — do **not** add restricted test accounts (`tester.emea@contoso.com`) to this workspace, because the scorecard's `evals` SQL connector uses application authentication to display both `full_access` and `emea` results side by side.
   - **Workspace preservation rule:** Never delete Fabric workspaces during cleanup or teardown. Keep workspace, Lakehouse, and semantic model identities stable and control costs by pausing idle capacities under bounded leases.
3. **Create one Lakehouse** named `eval_lh` inside the reviewer workspace (`Contoso Eval`). Stages 2 and 4 use three OneLake folders and four Delta tables in `eval_lh`:
   - `Files/golden/` — `golden_questions.csv`
   - `Files/datasets/` — versioned `<build_id>/` builds, `manifest.json`, and atomically promoted `latest/`
   - `Files/runs/` — per-run JSON outputs and `run_manifest.json`
   - Tables: `eval_expected`, `eval_runs`, `eval_items`, `eval_scores`

## 2. Contoso Semantic Model (`Contoso Sales`) and RLS Roles

Seed the synthetic Contoso star schema from [`samples/contoso/`](../samples/contoso/) (`dim_region`, `dim_product`, `dim_date`, `fact_sales_summary`) into your **model workspace**, using the exact table, column, and measure names queried by [`evals/golden_questions.csv`](../evals/golden_questions.csv):

1. **Stage the seed bundle locally:**

   ```powershell
   python samples/contoso/seed_contoso.py --out-dir build/contoso-lakehouse-seed
   ```

2. **Load tables into your model Lakehouse:** Upload the four CSVs in `build/contoso-lakehouse-seed/tables/` to `Files/contoso_seed/` and run **Load to Tables** for `dim_region`, `dim_product`, `dim_date`, and `fact_sales_summary`.
3. **Create the `Contoso Sales` semantic model** (single unified model by default; multi-model demos can optionally split `Finance` / `Service Operations` and set the `model` column in `evals/golden_questions.csv`):
   - **Table & column names (must match `evals/golden_questions.csv` verbatim):**
     - `dim_date` → table **`Date`** with columns **`Fiscal Year`** (`fiscal_year`), **`Fiscal Quarter`** (`fiscal_quarter`), `sev1_incidents`, `mttr_hours`
     - `dim_region` → table **`Region`** with column **`Region`** (`region_code` / `"EMEA"`)
     - `dim_product` → table **`Product`** with column **`Category`** (`category`)
     - `fact_sales_summary` → table **`Sales`**, joined to `'Date'[period_key]`, `'Region'[region_code]`, and `'Product'[product_code]`
   - **Required DAX measures** (see [`samples/contoso/README.md`](../samples/contoso/README.md)):
     - `Gross Revenue = SUM(Sales[gross_revenue])` (`$12,840,000` FY2025 full; `$3,780,000` EMEA)
     - `Net Revenue = SUM(Sales[net_revenue])` (`$11,950,000` FY2025 full; `$3,518,000` EMEA)
     - `Gross Margin % = DIVIDE(SUM(Sales[gross_profit]), [Gross Revenue])` (`41.6%` FY2025 full; `42.0%` EMEA)
     - `Units = SUM(Sales[units])` (`48,210` FY2025 Q2 full; `14,262` EMEA)
     - `Orders = SUM(Sales[order_count])` (`6,420` FY2025 full; `1,890` EMEA)
     - `Sev1 Incidents = SUM('Date'[sev1_incidents])` (`312` FY2025)
     - `MTTR Hours = AVERAGE('Date'[mttr_hours])` (`6.4` FY2025)
4. **Add two RLS roles** (following `microsoft/skills-for-fabric` `semantic-model-authoring` guidance):

   | Access Level | Role Name (Alias) | Table Filter DAX | FY2025 Gross Revenue Truth |
   |---|---|---|---|
   | `full_access` | `FullAccess` (`AllRegions`) | `TRUE()` (no regional restriction) | `$12,840,000` |
   | `emea` | `EMEA` (`RegionScope`) | `'Region'[Region] = "EMEA"` | `$3,780,000` (excludes North America `$5,420,000`, APAC, LATAM) |

5. **Verify RLS with "View as":** In Power BI / Fabric, test both roles using **Test as role** (`FullAccess`/`AllRegions` and `EMEA`/`RegionScope`) and confirm the totals match the table above before connecting an agent.
6. **Optional uncertified decoy model (for Stage 5):** Publish a stale copy named `Sales Sandbox` (for example, holding only FY2024 figures or unendorsed metadata) readable by the test accounts so Stage 5 can demonstrate model endorsement and decoy quarantine.

## 3. Declarative Agent in Agent Builder

You do **not** need a Microsoft 365 Agents Toolkit project or `m365agents.yml` to evaluate an Agent Builder agent — `wiqd agent eval` targets the deployed agent directly by its Title ID (`T_...`).

1. Open **Microsoft 365 Copilot Agent Builder** in your demo tenant and create a new declarative agent (for example, `Contoso Commercial Insights`).
2. Add the **`Contoso Sales`** Fabric semantic model as grounding data (knowledge source), plus optional `Finance` and `Service Operations` domain models if you split measures across models.
3. Copy the versioned prompt instructions from [`agent/instructions.md`](../agent/instructions.md) into the agent's **Instructions** box. Keeping instructions in Git lets Stage 5 measure exact before-and-after impact when you change a single line.
4. Publish the agent and **Share** it with your test accounts (`tester.full@contoso.com` and `tester.emea@contoso.com`).
5. From the agent's **Share** link, copy the **Title ID** (`T_<agent-id>`) at the end of the URL.

## 4. Test Accounts and Least-Privileged Access

Provision one dedicated synthetic Contoso user account per access level in your demo tenant (never use an employee mailbox or admin account):

| Account (Contoso Placeholder) | Model Workspace Access | Reviewer Workspace (`Contoso Eval`) | RLS Role Membership |
|---|---|---|---|
| `tester.full@contoso.com` | **Item-level Read** on `Contoso Sales` | **None** (no scorecard access) | `FullAccess` (`AllRegions`) |
| `tester.emea@contoso.com` | **Item-level Read** on `Contoso Sales` | **None** (no scorecard access) | `EMEA` (`RegionScope`) |
| `tester.none@contoso.com` *(optional)* | None | **None** | None (refusal / abstention cases) |

> **Critical RLS & workspace isolation rules:** (1) Power BI and Fabric row-level security **does not apply** to workspace `Admin`, `Member`, or `Contributor` roles — give test accounts item-level Read permission only. (2) Keep `eval_lh` and the Rayfin scorecard in a separate **reviewer-only workspace** that test accounts cannot open, because the scorecard's `evals` SQL connector uses application auth to compare cross-access-level results.

## 5. Copilot Credits, Spending Policy, and Work IQ Admin Consent

1. **Usage-based Copilot credits:** Enable pay-as-you-go / usage-based Copilot credit billing in the Microsoft 365 admin center for the demo tenant, and configure a **demo spending policy / budget cap** so repeated test runs cannot generate surprise spend. Every evaluated prompt bills credits (`questions × access_levels × repeats`; see [Reference](reference.md)).
2. **Work IQ Entra admin consent:** A tenant administrator must grant consent for the Work IQ Dev Tools Entra ID client application (`WORKIQ`) so test accounts can invoke the deployed declarative agent through the Evaluations CLI.
3. **EULA acceptance:** On first `wiqd` run, accept the Work IQ Dev Tools end-user license agreement when prompted.

## 6. Workstation Tools and Environment Configuration

Run on Windows PowerShell 7 (the Evaluations CLI signs in through the OS authentication broker):

```powershell
# 1. Verify Node.js 24.15 or later (required by wiqd)
node -v

# 2. Install Work IQ Dev Tools globally and check the managed Evaluations CLI pin
npm install -g @microsoft/wiqd
wiqd doctor
wiqd ext show microsoft.eval --json

# 3. Optional (Stage 1 trial judge with Contoso data only): authenticate GitHub CLI
gh auth login --hostname github.com

# 4. Install Python orchestration tools and sign in to Fabric CLI
pip install ms-fabric-cli jupyter pandas
fab auth login
```

Create your local gitignored environment file from [`env/.env.dev.example`](../env/.env.dev.example):

```powershell
Copy-Item env/.env.dev.example env/.env.dev.user
```

Set `M365_TITLE_ID` to your agent's `T_<agent-id>` and `TENANT_ID` to your demo tenant ID in `env/.env.dev.user` (and `M365_TITLE_ID` in your local `env/.env.dev` if you run `wiqd agent monitor --env dev`). Never commit real IDs, secrets, or `env/.env.*.user`.

> **Credential hygiene:** When you run `wiqd agent eval --account tester.full@contoso.com`, the Evaluations CLI prompts through the OS broker once and caches the session per account. Always select the test account via `--account <upn>` — **never** read, copy, or decrypt `~/.m365-copilot-agent-evals/token_cache.bin`.

## Verification Checklist

Before moving to Stage 1, confirm:

- [ ] `Contoso Sales` returns `$12,840,000` under **Test as role → `FullAccess`** and `$3,780,000` under **`EMEA`**.
- [ ] Both `tester.full@contoso.com` and `tester.emea@contoso.com` hold **Viewer** (or Read-only) permissions only — never Admin, Member, or Contributor.
- [ ] The Agent Builder agent answers a manual test question over `Contoso Sales` for both accounts and you have its `T_<agent-id>`.
- [ ] `wiqd doctor` reports no blocking errors and `fab auth status` confirms your Fabric session.

**Next:** [Stage 1 — First Evaluation](stage-1-first-evaluation.md)
