# Contoso Copilot Evaluation Scorecard (Microsoft Fabric Apps / Rayfin)

![Evaluate a Copilot agent with Work IQ Dev Tools, orchestrated in Microsoft Fabric](../docs/architecture/architecture.png)

A standard **Microsoft Fabric Apps (`@microsoft/rayfin`)** scorecard that reads evaluation telemetry from the `eval_lh` Lakehouse SQL analytics endpoint and persists reviewer sign-offs in the app's MSSQL `ReviewNote` table.

## Tabs

| Tab | What it shows |
|---|---|
| **Runs** | Executive KPI cards (Latest Answer Pass Rate + 95% Wilson CI, `pass^3` reliability, **Grounded Artifact Audit** across Work IQ + Fabric IQ, and Run Completeness & Judge Backend), pass-rate trend, **Paired Baseline vs. Candidate** comparison (exact two-sided McNemar `p`, per-access-level delta, and per-question flips), and **Judge Tier Value Comparison** across an identical frozen response cohort (**Tier 1 `$0` Deterministic & Telemetry**, **Tier 2 GitHub Copilot Judge**, **Tier 3 Microsoft Foundry `gpt-5-mini` + custom `.prompty`**). |
| **Call Graph & Grounding** | End-to-end 5-stage waterfall (`a2a_turn` → Work IQ `OneDriveAndSharePoint` retrieval & text extracts → CLI v2 MCP `inputs.arguments` → Fabric `SemanticModelLogs` `EventText` DAX, `ExecutingUser` RLS identity, Wall `DurationMs` vs. VertiPaq `CpuTimeMs` → parsed Markdown citations) plus proportional timing bar (`attributed_fabric_dax_ms` vs. `non_dax_turn_elapsed_ms`). |
| **Questions** | Filterable by run, access level (`full_access` / `emea`), profile (`fabric_kpi`, `workiq_policy`, `cross_iq`, `restraint`), answer verdict, and artifact audit status. Expand any row to inspect **CLI Answer Graders (`layer = answer_cli`)** separately from **Post-Run Artifact & Telemetry Checks (`layer = artifact_postrun`)**, run **Verify Truth DAX Live**, or click **Inspect Full Call Graph →**. |
| **Review** | Saved `ReviewNote` records filterable by run or question, plus human-in-the-loop sign-off (`approved`, `needs_model_fix`, `investigating`) persisted to MSSQL with `@role` admin + email enforcement. |

## Lakehouse (`eval_lh`) Connector Contract & Rolling-Upgrade Safety

`rayfin/connectors/evals/` binds five `dbo` tables on `eval_lh`'s SQL analytics endpoint: `eval_expected`, `eval_runs`, `eval_items`, `eval_scores`, and `eval_spans`. `eval_spans` is loaded lazily per selected `run_id`, and `dataClient.ts` automatically falls back to the baseline M6 column set (`eval_spans = []`) if connected to an older `eval_lh` schema during rolling upgrades.

## Run Locally (Rayfin Local / Sample Mode)

Without Fabric environment variables, the app automatically loads the built-in synthetic Contoso sample (`run-baseline-001` vs `run-tuned-001` across `Q01`–`Q14` × `full_access` and `emea` × 3 repeats, plus the frozen-response runs `run-tier1-det`, `run-tier2-ghcp`, `run-tier3-foundry` and full `eval_spans` call-graph rows) and displays a **Sample data (Rayfin Local)** badge.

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
