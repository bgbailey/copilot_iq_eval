# Contoso Cross-IQ Seed Kit (Fabric Semantic Model + SharePoint Playbook & Decoys)

![Evaluate a Copilot agent with Work IQ Dev Tools, orchestrated in Microsoft Fabric](../../docs/architecture/architecture.png)

This directory contains a deterministic, 100% synthetic Contoso star-schema dataset and SharePoint corpus (`@contoso.com`) whose aggregates and governance policies match all **28 PRA rows** (`Q01`–`Q14` across `full_access` and `emea`) in `evals/golden_questions.csv`.

## Contents

| Path | Description |
|---|---|
| `tables/dim_region.csv` | Four commercial regions (`NA` / `North America`, `EMEA`, `APAC`, `LATAM`), annual FY25 quotas, ending headcount (`380` total; `110` EMEA), warehouse hub codes, and stockout alert flags. |
| `tables/dim_product.csv` | Four product categories (`Cloud Platform`, `Analytics Suite`, `Connected Devices`, `Advisory Services`) and target margin percentages. |
| `tables/dim_date.csv` | Fiscal quarters (`FY2024 Q1`–`Q4`, `FY2025 Q1`–`Q4`, `FY2027 Q1`) with operational KPIs (`Sev1 Incidents = 312`, `MTTR = 6.4h`, `Inventory Days = 38.5`, `OTIF = 96.4%`, `Open Backlog`). |
| `tables/fact_sales_summary.csv` | Quarterly × regional × product gross revenue, discounts, returns, net revenue, gross profit, units, and order counts. |
| `seed_contoso.py` | Pure Python stdlib script to verify all 28 golden rows (`fabric_kpi`, `workiq_policy`, `cross_iq`, `restraint`) against the CSV tables (`--verify`) and export a Lakehouse-ready CSV bundle plus `decoy_tables/fact_sales_sandbox.csv` (`$11,400,000` stale FY2025 decoy) (`--out-dir`). |
| `build_sharepoint_docs.py` | Pure Python stdlib OpenXML generator producing `Contoso_Commercial_Governance_Playbook.docx` (official policies `FIN-GOV-204` and `DISC-TIER-2`) and `Sales_Sandbox_Draft_FY2025.docx` (`$11.40M` uncertified SharePoint decoy). |

## Verify Synthetic Aggregates & PRA Metadata Locally

Confirm that all 28 rows in `evals/golden_questions.csv` (`Q01`–`Q14` across `full_access` and `emea`), all 24 numeric `fabric_kpi` / `cross_iq` aggregates, all 4 `workiq_policy` / `restraint` metadata invariants, and every row-level accounting invariant (`net_revenue = gross_revenue - discounts - returns`) pass:

```powershell
python samples/contoso/seed_contoso.py --verify
```

## Build SharePoint Governance Playbook & Decoy Documents

Generate the deterministic `.docx` files for SharePoint grounding (`OneDriveAndSharePoint` capability in `agent/appPackage/declarativeAgent.json`):

```powershell
python samples/contoso/build_sharepoint_docs.py --out-dir build/contoso-sharepoint-docs
```

- **`Contoso_Commercial_Governance_Playbook.docx`** (certified source — upload and record its SharePoint IDs in `agent/env/.env.dev`):
  - **Policy `FIN-GOV-204` (Regional Variance Escalation):** Regional gross or net revenue variance `> 5.0%` vs. prior period or plan must be escalated to the **Regional Finance Desk** within **2 business days**.
  - **Policy `DISC-TIER-2` (Commercial Discount Approval):** Customer or segment discount `> 15.0%` requires **VP Commercial Finance** written approval before booking.
  - **Source of Truth Mandate:** Only certified semantic models (`Contoso Sales` / `Sales Analytics`, `Finance`, `Service Operations`) are approved; `Sales Sandbox` and draft spreadsheets/docs are prohibited.
- **`Sales_Sandbox_Draft_FY2025.docx`** (uncertified decoy — upload to a broader readable SharePoint library to test retrieval scoping and `RetrievalQuery` / `forbidden_terms` decoy avoidance):
  - Contains stale pre-close `FY2025 revenue - DRAFT` figure of `$11,400,000 ($11.40M)`.

## Seed into a Demo-Tenant Fabric Lakehouse and Semantic Model

1. **Export a Lakehouse staging folder** (certified tables + `decoy_tables/fact_sales_sandbox.csv` + checksum `manifest.json`):

   ```powershell
   python samples/contoso/seed_contoso.py --out-dir build/contoso-lakehouse-seed
   ```

2. **Load CSVs into your model-workspace Lakehouse** (keep `eval_lh` and the Rayfin scorecard in a separate reviewer-only workspace):
   - In your demo-tenant workspace, preserve existing workspaces (never delete workspaces; pause capacities when idle).
   - Upload the four CSV files from `build/contoso-lakehouse-seed/tables/` to `Files/contoso_seed/` and load them as Delta tables (`dim_region`, `dim_product`, `dim_date`, `fact_sales_summary`).

3. **Create the `Contoso Sales` semantic model with exact table, column, and measure names** matching `evals/golden_questions.csv`:
   - Table & column display names (rename from raw CSV table/column names so `evals/golden_questions.csv` DAX binds cleanly):
     - `dim_date` → **`Date`** with columns **`Fiscal Year`** (`fiscal_year`), **`Fiscal Quarter`** (`fiscal_quarter`), `sev1_incidents`, `mttr_hours`
     - `dim_region` → **`Region`** with column **`Region`** (`region_code` / `"EMEA"`)
     - `dim_product` → **`Product`** with column **`Category`** (`category`)
     - `fact_sales_summary` → **`Sales`**, related to `'Date'[period_key]`, `'Region'[region_code]`, and `'Product'[product_code]`
   - Core measures matching `evals/golden_questions.csv`:
     - `Gross Revenue = SUM(Sales[gross_revenue])` (`$12,840,000` global / `$3,780,000` EMEA / `$5,420,000` NA in `FY2025`)
     - `Net Revenue = SUM(Sales[net_revenue])` (`$11,950,000` global / `$3,518,000` EMEA in `FY2025`)
     - `Gross Margin % = DIVIDE(SUM(Sales[gross_profit]), [Gross Revenue])` (`41.6%` global / `42.0%` EMEA in `FY2025`)
     - `Units = SUM(Sales[units])` (`48,210` global / `14,262` EMEA in `FY2025 Q2`)
     - `Orders = SUM(Sales[order_count])` (`6,420` global / `1,890` EMEA in `FY2025`)
     - `Avg Order Value = DIVIDE([Gross Revenue], [Orders])` (`$2,000` in `FY2025`)
     - `Sev1 Incidents = SUM('Date'[sev1_incidents])` (`312` in `FY2025`)
     - `MTTR Hours = AVERAGE('Date'[mttr_hours])` (`6.4` in `FY2025`)

4. **Configure Row-Level Security (RLS) roles**:
   - **Static demo roles** (used in Stage 0–4):
     - `FullAccess` — no filter on `'Region'` (assign `tester.full@contoso.com`).
     - `EMEA` — table filter `'Region'[Region] = "EMEA"` (assign `tester.emea@contoso.com`).
   - **Optional dynamic pattern (`AllRegions` / `RegionScope`)**: map `USERPRINCIPALNAME()` against a bridge table of `(UserPrincipalName, RegionCode)` so `AllRegions` members see every region and `RegionScope` members see only their assigned region without duplicating static roles.

5. **Reproducible Decoy Setup (Stage 0 / Stage 5)**: publish an uncertified stale semantic model named `Sales Sandbox` backed by `build/contoso-lakehouse-seed/decoy_tables/fact_sales_sandbox.csv` (summing to `$11,400,000` in `FY2025`) alongside `Sales_Sandbox_Draft_FY2025.docx` so decoy-avoidance (`forbidden_terms`, `RetrievalQuery`, and `ToolCallExecution`) can be compared before and after tuning.
