# Deploy the Scorecard App

Every `cfeval` run already produces a self-contained HTML scorecard via `cfeval report <run-dir> --out report.html` with zero Node.js or Fabric App dependencies. In **Stage 3 ("Run")**, when you want a persistent, multi-run interactive experience backed by your telemetry Eventhouse—or a local browser preview over synthetic Contoso runs—use the optional **GA Microsoft Fabric Apps (`@microsoft/rayfin`)** React scorecard in [`../../app/README.md`](../../app/README.md).

> **Generally Available (GA)**: **Microsoft Fabric Apps & Rayfin (`@microsoft/rayfin`)** reached General Availability in the November 2026 Fabric Feature Summary (2026-11-17; see [Platform Status](../reference/platform-status.md)). Standalone local Vite preview and `cfeval report` HTML remain zero-dependency offline alternatives.

## Full-BaaS GA Capabilities Showcased in `app/`

The scorecard app demonstrates the complete GA Fabric Apps backend-as-a-service (BaaS) stack over your Stage 3 evaluation telemetry:

| GA Fabric Apps BaaS Capability | How `app/` Uses It |
|---|---|
| **Read-only `fabric-sqlanalytics` connector** *(application auth by default)* | Queries `EvalRun`, `EvalQuestion`, `EvalResult`, `FabricIqQuery`, and `EvalEvent` via the Lakehouse SQL analytics endpoint (`SQL_ENDPOINT_ID`, never `LAKEHOUSE_ID`) powering the `Overview`, `Questions`, `Compare` & Gate, `Performance`, and `Runs` tabs. |
| **Delegated `fabric-semanticmodel` connector** (`executeQuery`, viewer SSO/RLS) | Lets reviewers run live `referenceDax` ground-truth verification queries directly against the certified Power BI semantic model under their own Entra SSO/RLS identity from the `Questions` inspector. |
| **Managed Data models (`@entity()` + `@role`)** | Persists reviewer sign-offs and triage annotations in a managed MSSQL-backed `ReviewNote` entity with explicit bounded `@text({ max })` fields and `@role` access policies. |
| **Server-side `UserDataFunctions`** (`AudienceType.Fabric` / `ctx.Tokens.Fabric`) | Submits asynchronous `RunNotebook` jobs (`notebooks/03_stage3_continuous_eval_and_foundry.ipynb` or stage evaluation notebooks) and invokes Lakehouse SQL analytics endpoint `refreshMetadata` directly from the scorecard UI. |
| **OneLake `Storage`, Power BI Pro workspaces (with limits), & Fabric Data Agent connector** | Supports exporting/reading OneLake artifacts, deploying lightweight scorecards in Power BI Pro workspaces (subject to Pro workload limits) or `F2+` capacities, and optionally pairing with the Fabric Data Agent connector. |

## Option 1: Standalone Local Preview (100% Offline)

Run the scorecard UI locally against bundled synthetic Contoso runs (`app/overlay/public/sample-data/evals.json`) without any cloud connection:

```bash
npm --prefix app/standalone ci
npm --prefix app/standalone test
npm --prefix app/standalone run dev
```

Open the printed localhost URL to inspect:

* **Executive Overview**: `PassRate`, Wilson 95% confidence intervals, `pass@1`, observed all-attempt pass rate, `pass^k`, and `RoutingEvidence` breakdown (`engine+citations`, `tool_call`, `citations-only`, `unverified`).
* **Compare & Gate Tab**: Completeness-checked baseline-vs-candidate diffs, paired improvements/regressions, exact McNemar $p$-values, and release gate status.
* **Turn & DAX Inspector (`Questions` tab)**: Side-by-side prompt, answer, extracted vs. expected value (`MatchKind`), cited artifacts, live delegated `referenceDax` check (when hosted), `ReviewNote` sign-offs, and captured `SemanticModelLogs` DAX (`LatencyMs`, `DaxTotalMs`, `DaxCpuMs` shown non-additively).

![Scorecard Overview preview](../images/scorecard-overview.png)

![Scorecard Compare, Release Gate, and ReviewNote Sign-Off preview](../images/scorecard-compare.png)

![Scorecard Questions, Live Reference DAX verification, and remediation notes preview](../images/scorecard-questions.png)

## Refresh Synthetic Sample Data (`cfeval demo-data --as-of`)

To regenerate deterministic multi-run sample data anchored to a reproducible timestamp (`--as-of`) and verify no duplicate `RowId` records exist:

```bash
cfeval demo-data --as-of 2026-12-02T12:00:00Z --app-json app/overlay/public/sample-data/evals.json
node app/scripts/dedupe-sample.mjs --check
```

Pinning `--as-of` guarantees byte-reproducible timestamps and `RunId` digests across developer machines and CI checks.

## Option 2: Host in GA Microsoft Fabric Apps (Stage 3 "Run")

To deploy the full-BaaS scorecard over live Stage 3 telemetry (`notebooks/03_stage3_continuous_eval_and_foundry.ipynb`) in a demo tenant:

1. Bootstrap the telemetry Eventhouse tables, OneLake shortcuts, and SQL analytics endpoint metadata (`cfeval setup --sync-sql`). Reuse existing Fabric workspaces—never delete workspaces as part of redeployment or cleanup.
2. Verify contract synchronization between Python (`src/cfeval/schema.py`) and TypeScript (`app/overlay/src/eval/generated/contract.ts`):
   ```bash
   python tools/gen_app_contract.py
   ```
3. Follow the connector discovery (`npx rayfin connector add --type fabric-sqlanalytics --workspace-id <workspace id> --item-id <sql endpoint id> --name evals --operations read`, passing `SQL_ENDPOINT_ID` rather than `LAKEHOUSE_ID`), delegated `fabric-semanticmodel` connector registration, `@entity()` `ReviewNote` model, `UserDataFunctions` setup, and overlay installation steps in [`app/README.md`](../../app/README.md):
   ```bash
   node app/scripts/generate-entities.mjs \
     --metadata app/connectors/evals/metadata.example.json \
     --out app/connectors/evals
   ```
4. After ingesting new runs or additive schema updates into Eventhouse, run `cfeval sync-sql` (or `cfeval publish <run_dir> --sync-sql`, or trigger `refreshMetadata` from the scorecard's `UserDataFunctions` button) so the Lakehouse SQL analytics endpoint immediately reflects the latest OneLake Delta commits.
5. Grant scorecard viewers least-privilege access to the telemetry Eventhouse / Lakehouse and semantic model only after reviewing [Threat Model](../responsible-use/threat-model.md)—remember that `EvalAsk`, `EvalResult`, and `FabricIqQuery` contain evaluation answers and DAX query text.

## Related Pages

* [Scorecard App Package (`app/README.md`)](../../app/README.md)
* [Run a Live Demo Walkthrough](./run-a-live-demo.md)
* [Telemetry Schema Reference](../reference/telemetry-schema.md)
* [Platform Status](../reference/platform-status.md)
