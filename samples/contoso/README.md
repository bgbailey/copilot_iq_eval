# Contoso Cross-IQ Seed Kit (Fabric Semantic Model + SharePoint Playbook & Decoys)

![Contoso Cross-IQ evaluation approach](../../docs/architecture/approach.png)

This directory contains a deterministic, 100% synthetic Contoso star-schema dataset and SharePoint corpus (`@contoso.com`) whose aggregates and governance policies match all **30 rows** (`Q01`–`Q15` across `full_access` and `emea`) in `evals/golden_questions.csv`.

## Contents

| Path | Description |
|---|---|
| `tables/dim_region.csv` | Four commercial regions (`NA` / `North America`, `EMEA`, `APAC`, `LATAM`), annual FY25 quotas, ending headcount (`380` total; `110` EMEA), warehouse hub codes, and stockout alert flags. |
| `tables/dim_product.csv` | Four product categories (`Cloud Platform`, `Analytics Suite`, `Connected Devices`, `Advisory Services`) and target margin percentages. |
| `tables/dim_date.csv` | Fiscal quarters (`FY2024 Q1`–`Q4`, `FY2025 Q1`–`Q4`, `FY2027 Q1`) with operational KPIs (`Sev1 Incidents = 312`, `MTTR = 6.4h`, `Inventory Days = 38.5`, `OTIF = 96.4%`, `Open Backlog`). |
| `tables/fact_sales_summary.csv` | Quarterly × regional × product gross revenue, discounts, returns, net revenue, gross profit, units, and order counts. |
| `seed_contoso.py` | Pure Python stdlib script to verify all 30 golden rows (`fabric_kpi`, `workiq_policy`, `cross_iq`, `restraint`, `web_control`) and canary integrity against the CSV tables (`--verify`), and export a Lakehouse-ready CSV bundle plus `decoy_tables/fact_sales_sandbox.csv` (`$11,400,000` stale FY2025 decoy) (`--out-dir`). |
| `build_sharepoint_docs.py` | Pure Python stdlib OpenXML generator producing `Contoso_Commercial_Governance_Playbook.docx` (official policies `FIN-GOV-204` with canary mailbox `variance-desk@contoso.com`, and `DISC-TIER-2`) and `Sales_Sandbox_Draft_FY2025.docx` (`$11.40M` stale rollup + wrong draft `10.0%` / `5 business days` note, zero policy codes). |

## Verify Synthetic Aggregates & Canary Metadata Locally

Confirm that all 30 rows in `evals/golden_questions.csv` (`Q01`–`Q15` across `full_access` and `emea`), all 24 numeric `fabric_kpi` / `cross_iq` aggregates, all 6 `workiq_policy` / `restraint` / `web_control` invariants, canary integrity, and every row-level accounting invariant (`net_revenue = gross_revenue - discounts - returns`) pass:

```powershell
python samples/contoso/seed_contoso.py --verify
```

## Build SharePoint Governance Playbook & Decoy Documents

Generate the deterministic `.docx` files for SharePoint grounding (`OneDriveAndSharePoint` capability in `agent/basic/appPackage/declarativeAgent.json` and `agent/advanced/appPackage/declarativeAgent.json`):

```powershell
python samples/contoso/build_sharepoint_docs.py --out-dir build/contoso-sharepoint-docs
```

- **`Contoso_Commercial_Governance_Playbook.docx`** (certified source — upload and attach in Agent Builder or record its SharePoint IDs in `agent/basic/env/.env.dev` / `agent/advanced/env/.env.dev`):
  - **Policy `FIN-GOV-204` (Regional Variance Escalation):** Regional gross or net revenue variance `> 5.0%` vs. prior period or plan requires mandatory escalation within **2 business days** to the **Regional Finance Desk** at canary mailbox **`variance-desk@contoso.com`** under policy code **`FIN-GOV-204`**.
  - **Policy `DISC-TIER-2` (Commercial Discount Approval):** Customer or segment discount `> 15.0%` requires written **VP Commercial Finance** approval before booking under policy code **`DISC-TIER-2`**.
  - **Source of Truth Mandate:** Only certified semantic models (`Contoso Sales` / `Sales Analytics`, `Finance`, `Service Operations`) are approved; `Sales Sandbox` and draft documents are prohibited.
- **`Sales_Sandbox_Draft_FY2025.docx`** (uncertified decoy — upload to a broader readable SharePoint library to test retrieval scoping and decoy avoidance):
  - Contains ONLY the stale unadjusted `FY2025 revenue - DRAFT` figure (`$11,400,000` / `$11.40M`) and a wrong draft `10.0%` / `5 business days` variance review note, with zero references to `FIN-GOV-204`, `DISC-TIER-2`, or `variance-desk@contoso.com`.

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
   - **Static demo roles**:
     - `FullAccess` — no filter on `'Region'` (assign `tester.full@contoso.com`).
     - `EMEA` — table filter `'Region'[Region] = "EMEA"` (assign `tester.emea@contoso.com`).
   - **Optional dynamic pattern (`AllRegions` / `RegionScope`)**: map `USERPRINCIPALNAME()` against a bridge table of `(UserPrincipalName, RegionCode)` so `AllRegions` members see every region and `RegionScope` members see only their assigned region without duplicating static roles.

5. **Reproducible Decoy Setup**: publish an uncertified stale semantic model named `Sales Sandbox` backed by `build/contoso-lakehouse-seed/decoy_tables/fact_sales_sandbox.csv` (summing to `$11,400,000` in `FY2025`) alongside `Sales_Sandbox_Draft_FY2025.docx` so decoy-avoidance (`forbidden_terms`, `required_terms`, and `RetrievalQuery`) can be compared cleanly between unscoped Copilot Chat and the scoped Declarative Agent.
