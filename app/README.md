# Contoso Copilot Evaluation Scorecard (Microsoft Fabric Apps / Rayfin)

![Evaluate a Copilot agent with Work IQ Dev Tools, orchestrated in Microsoft Fabric](../docs/architecture/architecture.png)

A standard **Microsoft Fabric Apps (`@microsoft/rayfin`)** scorecard that reads evaluation telemetry from the `eval_lh` Lakehouse SQL analytics endpoint and persists reviewer sign-offs in the app's MSSQL `ReviewNote` table.

## Tabs

| Tab | What it shows |
|---|---|
| **Runs** | KPI summary (latest pass rate + 95% Wilson CI, `pass^3`, access levels, completeness status), pass-rate trend across runs, and **Baseline vs Candidate** paired comparison (per-access-level pass rates, exact two-sided McNemar p-value, and improved/regressed `test_id` flips; blocked with a warning if either run is incomplete). |
| **Questions** | Filterable table by run, access level (`full_access` / `emea`), category, or status (`pass`, `fail`, `partial`, `error`). Expand any row to inspect Prompt, Expected vs Agent Response, Truth DAX, per-evaluator scores (`numeric_match`, `forbidden_terms`, `Relevance`, `Coherence`, `Similarity`, `Groundedness`, `Citations`) with thresholds and reasons, plus an optional **Verify Truth DAX Live** check through the delegated `sales` semantic model connector. |
| **Review** | Saved `ReviewNote` records filterable by run or question, plus a form to record a verdict (`approved`, `needs_model_fix`, `investigating`) with comment and reviewer email. |

## Run Locally (Rayfin Local / Sample Mode)

Without Fabric environment variables, the app automatically loads the built-in synthetic Contoso sample (`run-baseline-001` vs `run-tuned-001` across `full_access` and `emea` × 3 repeats) and displays a **Sample data (Rayfin Local)** badge.

```powershell
cd app
npm install
npm run dev
```

To verify TypeScript compilation and the production bundle locally:

```powershell
npm run build
```

## Deploy to Microsoft Fabric

> **Workspace isolation boundary:** Because the `evals` SQL connector uses `auth.type: application` to compare `full_access` and `emea` results side by side, deploy `eval_lh` and this Rayfin app inside a **reviewer-only workspace**. Do **not** grant restricted test accounts (`tester.emea@contoso.com`) access to the reviewer workspace or scorecard app; give test accounts item-level **Read** access only to the semantic models in your model workspace.

1. Update `rayfin/rayfin.yml` with your demo-tenant IDs (never commit real workspace/item GUIDs to Git):
   - Replace `<workspace-id>` and `<sql-endpoint-id>` on the `evals` connector (`fabric-sqlanalytics` pointing at `eval_lh`'s SQL analytics endpoint, `auth.type: application`, `read`).
   - Optionally replace `<model-workspace-id>` and `<semantic-model-id>` on the `sales` connector (`fabric-semanticmodel`, `auth.type: delegated`, `executeQuery`) to enable **Verify Truth DAX Live** with caller SSO/RLS.
   - Keep `services.functions.enabled: false` (Rayfin `1.36.2` deploys auth, MSSQL data, static hosting, and connectors cleanly without Functions).
2. Authenticate with Fabric and deploy from `app/`:

```powershell
npx rayfin up
```

When hosted in Fabric (`VITE_RAYFIN_API_URL` and `VITE_RAYFIN_PUBLISHABLE_KEY` injected by `rayfin`), the app switches to **Live Fabric Lakehouse (`eval_lh`)** mode with Fabric embedded SSO. Writing a `ReviewNote` in live mode requires an authenticated user matching the `ReviewNote` `@role` policy (`admin` role claim and matching `email` claim).
