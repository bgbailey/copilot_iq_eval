# Reviewer App (Three-Tab Fabric Apps Sign-Off & Telemetry UI)

A compact, three-tab Microsoft Fabric Apps (`@microsoft/rayfin`) reviewer app focused on human inspection, combined agent telemetry, and sign-off. Executive trend scorecards stay in the one-page Power BI report, and standalone windowed DAX tracing lives in [Trace the Answer](../trace-the-answer/README.md).

See [docs/tested-with.md](../../docs/tested-with.md) for tested package and CLI versions.

## What Each Tab Does

- **Results:** Filter committed runs by `run_id`, front door (`All`, `chat`, or `agent`), user (`full_access`, `emea`, or `east`), and verdict (`pass` or `fail`). Compare `chat` vs. `agent` answer pass rates side by side, inspect Source Audit pass rates with `not_observed` displayed separately, review `capture_mode` provenance, expand any row to compare Expected vs. Copilot's Answer, `answer_cli` vs. `source_audit` checks, and the per-answer **Combined Trace** waterfall (agent/model/tool/DAX spans, semantic model and decoy badges, and what the agent received and returned), optionally run **Verify Truth DAX Live**, or click **Add Review Note ->**.
- **Telemetry:** Shares the `run_id`, front door, and user filters with **Results**. Displays committed `telemetry_health` status and source lag (`otel_lag_min`, `dax_lag_min`), six summary figures (linked traces, linked DAX, certified-model and decoy hits, median agent time, 95th percentile client time, median tokens per answer), stacked latency bars by question, and correlation health by match method and confidence. Shows a non-blocking notice if the telemetry tables are not deployed yet, and `not_applicable` for Copilot Chat.
- **Review:** Filter and create human sign-off verdicts (`approved`, `needs_model_fix`, or `investigating`) persisted to the app-managed Fabric SQL `ReviewNote` table. Every note clearly shows whether it applies to a **Whole Run** (`questionId = null`) or a specific question (for example, `Question Q02`).

## Data Contract and Preserved `ReviewNote` Schema

- **Core and optional telemetry tables (`rayfin/connectors/evals/`):** Binds the three core tables in `eval_lh` (`runs`, `answers`, and `checks`), the optional `expected` table for **Verify Truth DAX Live**, and the three optional combined telemetry tables (`trace_turns`, `trace_spans`, and `telemetry_health`).
- **Committed runs only:** Live mode filters `runs` to slices with a non-empty `committed_utc` timestamp and surfaces combined telemetry only for `(run_id, target)` rows with a non-empty `telemetry_health.committed_utc` timestamp so incomplete writes never appear during review.
- **Graceful telemetry degradation, no silent synthetic fallback:** When live mode is active, missing core connector settings or core query failures render a loud, visible error banner rather than silently loading fake Contoso fixture data. If the optional telemetry tables do not exist in `eval_lh` yet, the **Telemetry** tab and per-answer trace panel show a clean setup notice without breaking **Results** or **Review**.
- **Preserved `ReviewNote` schema (`rayfin/data/ReviewNote.ts`):** Keeps the exact `ReviewNote` entity fields (`id`, `runId`, `questionId`, `status`, `comment`, `reviewer`, `createdAt`) and `@role` policy so in-place redeployment to `copilot-eval-scorecard` preserves existing reviewer notes in managed MSSQL.

## Run Locally (Explicit Synthetic Fixture Mode)

Start the dev server in explicit synthetic sample mode (`VITE_EVAL_DATA=sample`) or click **Preview Sample** in the header toolbar:

```powershell
cd deep-dives/reviewer-app
npm ci
$env:VITE_EVAL_DATA = "sample"
npm run dev
```

Verify TypeScript compilation and the production bundle locally:

```powershell
npm run build
```

## Deploy to Microsoft Fabric

Deploy `eval_lh` and this reviewer app inside a **reviewer-only workspace**. Because the `evals` SQL analytics connector uses `auth.type: application` to compare cross-access-level slices (`full_access` vs. `emea` or `east`), never grant least-privileged test accounts access to the reviewer workspace or this app.

1. Update `rayfin/rayfin.yml` locally (never commit real workspace or item GUIDs to Git):
   - Set `workspaceId` and `itemId` on the `evals` connector to your reviewer workspace and `eval_lh` SQL analytics endpoint.
   - Optionally set `workspaceId` and `itemId` on the `sales` connector (`auth.type: delegated`) to enable **Verify Truth DAX Live** under the signed-in reviewer's SSO identity.
   - Keep `services.functions.enabled: false`.
2. Build and deploy from `deep-dives/reviewer-app/`:

```powershell
npm run build
npx rayfin up
```
