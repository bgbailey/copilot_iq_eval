# Scorecard app (Fabric Apps)

A Fabric app (**Generally Available (GA)**, powered by `@microsoft/rayfin@1.36.2`) that shows how Copilot Chat and
Fabric IQ perform on the golden set: accuracy with 95% Wilson confidence intervals, completeness-checked run
comparisons, routing evidence provenance, engine DAX, latency, and optional full-BaaS workflows (release sign-offs,
live delegated DAX verification, SQL metadata sync, and asynchronous notebook execution).

It reads the five evaluation tables from a lakehouse SQL analytics endpoint (the Eventhouse tables, shortcut through
OneLake availability) and signs viewers in with Fabric SSO.

| Page | What it shows |
|---|---|
| Overview | Pass rate with 95% Wilson CI, observed all-pass & `pass@1`, value/report/model accuracy, decoy rate, latency, DAX per ask, errors; pass-rate trend and verdicts by run; failure reasons; expected vs queried semantic models; **Evidence provenance (`RoutingEvidence`)** breakdown |
| Compare | Completeness-checked baseline vs. candidate comparison strictly over shared `QuestionId`s (so dropped failures never inflate lift), Release Gate (`PASS` / `FAIL` / `INCOMPLETE`), 95% Wilson CIs, paired lift & discordant pairs, exact McNemar `p`-value, per-question diff table, and **Release Sign-Off (`ReviewNote`)** |
| Questions | Each golden question's latest verdict, pass rate, routing stability, and value spread. Select one to inspect Copilot's answer, structured v2 expectations (`formatExpected`), metadata chips (`CaseType`, `MatchKind`, `RoutingEvidence`, `CorrelationConfidence`, `DAX CPU`), ask timeline, engine DAX, **Verify Reference DAX Live** (delegated viewer preview), and inline **Question Remediation Notes (`ReviewNote`)** |
| Performance | Answer latency trend and distribution, independent answer/why round trips vs captured DAX work per question, harness stage timings, and the slowest DAX queries |
| Runs | Every run with target, scoring backend, live/simulated badge, asks, pass rate, **Wilson 95% CI**, **Observed all-pass / `pass^k`**, latency, **Sign-off** badge, Foundry report link, and quick **Compare** jump |

Header controls provide filtering by **Scored by** (Option 1 / Option 2 / Both), **Target**, **Run**, **Window**,
and **Data** (Live / Simulated), plus **Sync SQL** and **Run Eval** actions backed by Rayfin Functions in full-BaaS
deployments (and simulated end-to-end in offline sample mode).

## Screenshots (Simulated Sample Data)

### Overview — KPI Strip, Pass-Rate Trend, Failure Breakdown & Routing Matrix

![Scorecard Overview tab](../docs/images/scorecard-overview.png)

### Compare — Completeness-Checked Baseline vs. Candidate Diff, Release Gate & Sign-Off

![Scorecard Compare tab with paired McNemar diff and Release Sign-Off](../docs/images/scorecard-compare.png)

### Questions — Per-Question Stability, Live Reference DAX Verification & Remediation Notes

![Scorecard Questions tab with Q02 selected, live reference DAX verification, and remediation notes](../docs/images/scorecard-questions.png)

### Performance — Answer Latency, Stage Timings & Slowest DAX Queries

![Scorecard Performance tab](../docs/images/scorecard-performance.png)

### Runs — Multi-Run Progression & Option 1 vs. Option 2 Backend Agreement

![Scorecard Runs tab](../docs/images/scorecard-runs.png)

## Try it locally with sample data (no Fabric needed)

```bash
cd app/standalone
npm ci
npm test             # runs node:test suites over metrics, format, dedupe, and entity generation
npm run typecheck    # runs strict TypeScript type checking
npm run build        # builds the production preview bundle into app/standalone/dist
npm run dev          # opens the scorecard with app/overlay/public/sample-data/evals.json
```

In `app/standalone`, run `npm test`, `npm run typecheck`, and `npm run build`. The standalone preview forces sample
mode and never signs in. Every full-BaaS workflow (`ReviewNote` sign-offs/remediation persisted in `localStorage`,
delegated `Verify Reference DAX Live` table preview, `Sync SQL`, and `Run Eval` async notebook job polling) is
cleanly simulated offline so you can explore the complete UX locally before deploying to Fabric.

Use **Node 22+** locally for the standalone preview (`"engines": { "node": ">=22.0.0" }`); CI runs on **Node 24 LTS**,
which also matches the Rayfin **1.36.2** scaffold/SDK/CLI engine range
(`>=20.0.0 <21.0.0 || >=22.0.0 <23.0.0 || >=24.0.0 <25.0.0`) and supports native TypeScript imports in `node:test`.

The standalone overrides only the compatible, type-only `@types/estree` patch to **1.0.8**: the newer
transitive 1.0.9 tarball was unavailable during validation, while 1.0.8 was verified obtainable.
The portable lockfile omits registry-resolved URLs (project-local npm setting), so installs use your configured
registry with package integrity checks. No registry address or credential is stored in this source.

## Deploy to Fabric

Fabric Apps (Rayfin) is **Generally Available (GA)**. Confirm workspace permissions and region availability for your
tenant, then choose either **`--minimal`** (read-only SQL analytics connector) or **`--full-baas`** (connector +
managed Rayfin Data + UserDataFunctions + optional delegated semantic model connectors).

Prerequisites: **Node 24 LTS**, `@microsoft/rayfin@1.36.2`, an Eventhouse configured with OneLake availability, and
the corresponding lakehouse shortcuts (`python -m cfeval shortcuts ...`).

### 1. Create the app and add the `evals` SQL analytics endpoint connector

1. **Create the app** in a workspace on a Fabric capacity:

   ```bash
   npm create @microsoft/rayfin@1.36.2 -- copilot-eval-scorecard --workspace <workspace id>
   cd copilot-eval-scorecard
   ```

2. **Add the lakehouse SQL analytics endpoint connector** named `evals` (read-only):

   ```bash
   # Ensure OneLake shortcuts exist and the SQL analytics endpoint has discovered all five tables/columns first:
   python -m cfeval setup --sync-sql

   npx rayfin connector add --type fabric-sqlanalytics --workspace-id <workspace id> \
     --item-id <sql endpoint id> --name evals --operations read
   ```

   Here `--item-id` **must be `SQL_ENDPOINT_ID` (`properties.sqlEndpointProperties.id`)**, **not** `LAKEHOUSE_ID`.
   Passing the lakehouse item ID causes `fabric-sqlanalytics` schema discovery in `@microsoft/rayfin@1.36.2` to return
   zero tables. Keep the three workspace item GUIDs distinct:
   - `EVENTHOUSE_DATABASE_ID`: KQL database item ID (target of the OneLake shortcuts; `EVENTHOUSE_DATABASE` is its engine `databaseName`).
   - `LAKEHOUSE_ID`: Lakehouse item ID (host of the `Tables/Eval*` shortcuts).
   - `SQL_ENDPOINT_ID`: Lakehouse SQL analytics endpoint ID (`--item-id` for `rayfin connector add` and target of `cfeval sync-sql`).

   On Windows workstations behind corporate TLS inspection, set `NODE_USE_SYSTEM_CA=1` before running `npx rayfin`
   commands so Node.js trusts the OS certificate store. Run the pinned `npm install` command Rayfin prints, and keep
   the Rayfin dependencies/CLI on the compatible 1.36.2 line. The command discovers the five tables into
   `rayfin/connectors/evals/metadata.json`. Discovery must include all five tables and the app's required
   columns. Keep the connector name **`evals`**, which is the client contract.

### 2. Choose deployment mode: `--minimal` vs `--full-baas`

#### Option A — Minimal (read-only scorecard, connector only)

```bash
node <path to accelerator>/app/scripts/apply-overlay.mjs --project .
```

First it validates the actual discovered metadata, column mappings, and React frontend path. Missing, incompatible,
or ambiguous metadata fails **before any project file is copied or replaced**. Then it copies `src/eval` and sample
data, preserves the template `App.tsx` as `App.template.tsx`, points `src/eval/connectorSchema.ts` at
`rayfin/connectors/evals/schema.ts`, and generates keyless read-only connector entities (`@role('authenticated', ['read'])`).
In `--minimal` mode, write/trigger controls gracefully report that full-BaaS services are not configured instead of
throwing.

#### Option B — Full-BaaS (`--full-baas`: Data + Functions + Semantic Model connectors)

1. **Enable Rayfin Data (`services.data`)** in `rayfin/rayfin.yml` (`enabled: true`, `dialect: mssql`). All `@text()`
   columns on `app/baas/data/ReviewNote.ts` declare explicit `{ max: <n> }` bounds so SQL Server never emits
   `NVARCHAR(MAX)` (which blocks GraphQL metadata generation). Direct viewer access is read-only
   (`@role('authenticated', ['read'])`); mutations are restricted via Rayfin's typed policy DSL
   (`claims.role.eq('admin').and(claims.email.eq(item.reviewer))`) so signed-in viewers cannot bypass
   `submitReviewNote` or forge approvals with spoofed `reviewer` strings.
2. **Initialize Rayfin Functions (`services.functions`) BEFORE running `--full-baas`**:

   ```bash
   npx rayfin functions init
   ```

   Running `npx rayfin functions init` creates `host.json` and pins the CLI-matched
   `@microsoft/fabric-user-data-functions` worker in `package.json`. If `services.functions.enabled` is `true` in
   `rayfin/rayfin.yml` but `host.json` or `package.json` is missing from the Functions package root,
   `apply-overlay.mjs --full-baas` fails fast instead of writing an incomplete package.

   Ensure `rayfin/rayfin.yml` configures:

   ```yaml
   services:
     data:
       enabled: true
       dialect: mssql
     functions:
       enabled: true
       auth:
         type: application
       buildCommand: npm run build
   ```

3. **Configure server-side Functions allowlist environment variables** (all fail-closed if unset):

   | Environment variable | Required for | Description |
   |---|---|---|
   | `CFEVAL_ALLOWED_WORKSPACE_ID` | `triggerNotebookRun`, `getNotebookJobStatus`, `syncSqlEndpoint` | Single canonical Fabric workspace UUID allowed for server-side Fabric REST calls |
   | `CFEVAL_ALLOWED_NOTEBOOK_IDS` | `triggerNotebookRun`, `getNotebookJobStatus` | Comma-separated allowlist of canonical Fabric notebook item UUIDs |
   | `CFEVAL_ALLOWED_SQL_ENDPOINT_ID` | `syncSqlEndpoint` | Single canonical Lakehouse SQL analytics endpoint UUID |
   | `CFEVAL_OPERATOR_UPNS` | `triggerNotebookRun`, `getNotebookJobStatus`, `syncSqlEndpoint` | Comma-separated lowercase UPN/email allowlist of authorized operators |
   | `CFEVAL_APPROVER_UPNS` | `submitReviewNote` (`status: 'approved'`) | Comma-separated lowercase UPN/email allowlist required for release approvals (falls back to `CFEVAL_OPERATOR_UPNS`; fails closed if neither is set) |

   Caller identity is read strictly from the server-verified Functions context (`ctx.user` / `ctx.claims` /
   `ctx.identity`, or the runtime-injected `ctx.accessToken`), never from browser request arguments. `submitReviewNote`
   stamps `id`, `reviewer`, and `createdAt` server-side before calling `ctx.getDataClient().ReviewNote.create(...)`.

4. **(Optional) Add delegated `fabric-semanticmodel` connectors** for live reference DAX verification on the
   **Questions** tab:

   ```bash
   npx rayfin connector add --type fabric-semanticmodel --workspace-id <workspace id> \
     --item-id <semantic model item id> --name salesAnalytics --operations executeQuery
   ```

   Semantic model connectors support `auth.type: delegated` only. Run the printed `npm install` command so
   `@microsoft/rayfin-connector-fabric-semanticmodel` is present in `package.json` and matches your Rayfin CLI version.
   `apply-overlay.mjs --full-baas` wires a semantic model connector into `baasBindings.ts` only when both
   `rayfin/connectors/<name>/schema.ts` and the `@microsoft/rayfin-connector-fabric-semanticmodel` dependency exist.

5. **Apply the overlay with `--full-baas`**:

   ```bash
   node <path to accelerator>/app/scripts/apply-overlay.mjs --project . --full-baas
   ```

   In `--full-baas` mode, `apply-overlay.mjs` inspects `rayfin/rayfin.yml` and `package.json` so `baasBindings.ts`
   reflects only services that are genuinely enabled and initialized:
   - When `services.data.enabled: true`: copies `app/baas/data/ReviewNote.ts` and `schema.ts` into the Data source
     folder and sets `hasData: true`.
   - When `services.functions.enabled: true`: verifies `host.json` + `package.json` exist (failing fast otherwise),
     copies `app/baas/functions/function_app.ts` (`triggerNotebookRun`, `getNotebookJobStatus`, `syncSqlEndpoint`,
     `submitReviewNote`) into the Functions `src/` folder, and sets `hasFunctions: true`.
   - Detects any ready `fabric-semanticmodel` connectors, emits `extraConnectorRuntimes: ConnectorsRuntime | undefined`,
     and writes `src/eval/baasBindings.ts`. Disabled capabilities render disabled controls with inline guidance in the UI.

### 3. Run locally and publish

1. **Run locally** with `npx rayfin dev` (component check; not hosted SSO evidence).
2. **Publish** with `npx rayfin up`, preserving existing app item IDs on subsequent publishes. Open the published app
   **through its Fabric portal item**, complete hosted SSO in the intended account/tenant, and verify **Overview,
   Compare, Questions, Performance, and Runs** with **Live** selected. Set `DEMO_APP_URL` from the actual published
   link.

### Identity boundaries (who can see and execute what)

| Capability | Fabric Apps mechanism | Effective runtime identity | Permissions & data boundary |
|---|---|---|---|
| Evaluation telemetry (`EvalRun`, `EvalQuestion`, `EvalResult`, `FabricIqQuery`, `EvalEvent`) | `fabric-sqlanalytics` connector (`evals`, `read`) | **App identity** (app item owner) by default; or **delegated** if `auth.type: delegated` is set in `rayfin/rayfin.yml` | App identity reads shared evaluation tables for everyone with app access; switch to `delegated` to enforce per-viewer lakehouse SQL permissions |
| Release sign-offs & question remediation notes (`ReviewNote`) | Rayfin Data `@entity()` (read) + `submitReviewNote` UserDataFunction (write) | **Caller identity** (server-stamped from authenticated Functions context; DAB policy enforces `admin` role + matching `claims.email` on mutations) | `@role('authenticated', ['read'])` restricts direct viewer access to read-only; writes go through `submitReviewNote`, which stamps `reviewer`/`createdAt` server-side and enforces `CFEVAL_APPROVER_UPNS` for `approved` decisions |
| Live reference DAX verification (**Verify Reference DAX Live**) | `fabric-semanticmodel` connector (`executeQuery`) | **Delegated viewer** (signed-in user SSO + RLS, delegated-only) | Read-only check executed under the viewing user's own semantic model Build/Read permissions and Row-Level Security; never alters historical run verdicts |
| Notebook evaluation trigger & SQL metadata sync (`Run Eval`, `Sync SQL`) | Rayfin `UserDataFunctions` (`AudienceType.Fabric`) | **App owner identity** (`services.functions.auth.type: application`) gated by `CFEVAL_OPERATOR_UPNS` + resource UUID allowlists | Fail-closed allowlists (`CFEVAL_ALLOWED_WORKSPACE_ID`, `CFEVAL_ALLOWED_NOTEBOOK_IDS`, `CFEVAL_ALLOWED_SQL_ENDPOINT_ID`, `CFEVAL_OPERATOR_UPNS`); server-side `ctx.Tokens.Fabric` calls Fabric Jobs API (`RunNotebook` with `execution_mode=live_copilot_chat` and `publish_to_eventhouse=true`) and SQL endpoint `refreshMetadata` without exposing tokens |

### Settings

| Variable | Default | Meaning |
|---|---|---|
| `VITE_EVAL_DATA` | `auto` | `auto`: live data after sign-in, with a sample-data button; `live`: live only; `sample`: the bundled sample, no sign-in |
| `VITE_EVAL_NOTEBOOK_ID` | *(empty)* | Optional default Fabric Notebook item GUID prefilled in the **Run Eval** modal (`--full-baas`) |
| `VITE_EVAL_SQL_ENDPOINT_ID` | *(empty)* | Optional Lakehouse SQL analytics endpoint GUID used by **Sync SQL** (`--full-baas`) |

The Rayfin template sets `VITE_RAYFIN_API_URL`, `VITE_RAYFIN_PUBLISHABLE_KEY`, `VITE_FABRIC_WORKSPACE_ID`,
`VITE_FABRIC_ITEM_ID` and `VITE_FABRIC_PORTAL_URL`.

## Data freshness

OneLake availability has a **five-minute minimum latency setting, not a hard upper bound**; the SQL analytics
endpoint then picks rows up independently. Do not promise that a complete run appears after five minutes. Use
`LiveAsks()` and the other queries in `kql/queries.kql`.

The five SQL tables can arrive independently. The app keeps known runs and the `EvalQuestion` roster visible
with pending scores, and withholds accuracy when expected per-backend asks, golden questions or run metadata
are absent (or a row cap is reached). An absent score is **not** an invented FAIL/INCONCLUSIVE result.
Read-only verification (`python -m cfeval verify ...`) checks all five exact per-run counts without re-running or
re-scoring; the hosted browser checks above remain manual. Simulated history is explicitly labelled, and combined
sample/live aggregates are separate from any single run's score.
The header filters backend, target, individual run, time window, and live/simulated history. Use the **Compare**
tab for paired completeness-checked baseline vs. candidate gating (always comparing over shared `QuestionId`s), and
the **Runs** table to inspect per-run Wilson CIs, observed all-pass / `pass^k`, and sign-off status.

### Reading the metrics

* **Pass rate and accuracy use backend scores.** An ask scored by both options has two score rows, not two
  Copilot answers. Counts distinguish scores from distinct `(RunId, AskId)` asks; no combined physical verdict is invented.
* **Answer latency counts each non-error ask once**, consistently across the headline, questions and histogram.
  Gate accuracy excludes undecided (`0.5`/null) gate scores; API errors remain separate from inconclusive results.
* **Trace `observed` means heuristic time-window evidence**, after the harness's bounded settling window.
  It does not prove that all queries or their order were captured. `pending`/`missing`/`incomplete`/`error`
  must not become a successful model gate. A positive observed decoy failure stays FAIL even while pending.
  The backend verdict is retained; an `observed` status alone never upgrades an INCONCLUSIVE result.
  Legacy sample status `complete` remains readable. DAX durations sum queries from **both answer and why**;
  they may overlap or exceed answer latency. The chart shows independent measures, never a capped additive split or inferred “other” time.

### Reproducible sample cleanup and verification

After generating or updating sample data, verify or remove duplicate rows across all five evaluation tables
(`EvalRun`, `EvalQuestion`, `EvalResult`, `FabricIqQuery`, and `EvalEvent`) keyed by `RowId` or each table's
natural composite key:

```bash
node app/scripts/dedupe-sample.mjs --check          # exits 1 without modifying the file if any duplicates exist
node app/scripts/dedupe-sample.mjs                  # removes duplicate records in place
node app/scripts/dedupe-sample.mjs --file path.json --check
```

In `--check` mode, the script prints duplicate counts per table and exits with status `1` if any duplicate is
present (`0` when clean) without modifying the file. In normal mode, it preserves first-seen rows, run IDs, ask IDs,
timestamps, and observations without querying live services. The in-app metrics module also deduplicates incoming
rows defensively by `rowId` and natural composite keys so raw feeds never double-count KPIs.

## How the code is organised

```
overlay/src/App.tsx                  renders the scorecard (replaces the template's App.tsx)
overlay/src/eval/
  EvalApp.tsx                        shell: sign-in, filters (Target/Run/Window/Data), tabs, Sync SQL & Run Eval
  pages/                             Overview, Compare, Questions, Performance, Runs
  charts.tsx                         dependency-free SVG charts
  metrics.ts, normalize.ts, format.ts  pure logic, statistical intervals, compareRuns, and v2 formatting
  dataSource.ts                      live (connector) and sample loading; the only file that queries telemetry
  baasClient.ts, baasBindings.ts     full-BaaS adapter (ReviewNote, delegated DAX, Functions) + offline simulation
  loadState.ts                       source-mode and latest-load guards
  rayfinClient.ts, useAuth.ts        Rayfin client and Fabric SSO
  generated/contract.ts              row types and field lists, generated from src/cfeval/schema.py
overlay/public/sample-data/evals.json  simulated runs (python -m cfeval demo-data --app-json ...)
baas/data/                           Rayfin @entity() ReviewNote.ts (bounded @text max lengths) and schema.ts
baas/functions/                      Rayfin UserDataFunctions (triggerNotebookRun, getNotebookJobStatus, syncSqlEndpoint)
connectors/evals/                    reference copy of the generated connector entities
scripts/apply-overlay.mjs            installs the overlay into a Rayfin project (--minimal default or --full-baas)
scripts/generate-entities.mjs        writes connector entities from metadata.json
scripts/dedupe-sample.mjs            five-table duplicate guard and sample cleaner (--check in CI)
standalone/                          local preview with sample data and full offline BaaS simulation
standalone/tests/                    node:test suites for metrics, format, dedupe, entity codegen, and overlay/BaaS
```

When the telemetry schema changes (for example upgrading from `v0.1` to `v0.2` `SchemaVersion = 2`):

1. Regenerate repo contracts if editing `src/cfeval/schema.py`:
   ```bash
   python tools/gen_app_contract.py
   node app/scripts/generate-entities.mjs --metadata app/connectors/evals/metadata.example.json --out app/connectors/evals
   ```
2. Upgrade the existing Eventhouse tables/mappings in place, ingest at least one `v2` batch so OneLake writes the new
   Delta columns, and sync the Lakehouse SQL analytics endpoint metadata so `INFORMATION_SCHEMA.COLUMNS` exposes them:
   ```bash
   python -m cfeval setup
   python tools/setup_demo.py --env .env --reset-baseline --apply   # or cfeval publish <run_dir> --sync-sql
   ```
3. Inside your existing Rayfin app directory, re-discover connector metadata against `<sql endpoint id>`, reapply the
   overlay, build, and publish in place (preserving your existing `AppBackend` and `GraphQLApi` item IDs):
   ```bash
   npx rayfin connector add --type fabric-sqlanalytics --workspace-id <workspace id> \
     --item-id <sql endpoint id> --name evals --operations read --yes
   node <path to accelerator>/app/scripts/apply-overlay.mjs --project .
   npm run build
   npx rayfin up
   ```

`metadata.example.json` is generated synthetic schema metadata for the reference entities; never use it instead
of live connector discovery when publishing.

When the Rayfin KQL connector is available for new projects, `dataSource.ts` can query the Eventhouse directly for
live data without the OneLake delay.

## Known limitations

The public overlay and standalone build do not guarantee tenant feature toggles, hosted Fabric SSO, workspace item
permissions, or live SQL analytics endpoint freshness. Validate those capabilities directly in your target Fabric
workspace after publishing the app.
