# Troubleshoot Common Issues

Start any diagnosis with strict preflight validation:

```bash
cfeval doctor --strict
```

Below are the root causes and fixes for the most common live setup, authentication, routing, Monitoring KQL, and Python dependency issues.

## 1. Token Claim Mismatch or Graph HTTP `401` / `403` / `429`

**Symptom**: `cfeval` aborts with exit code `4` on `tid`/`upn` claim mismatch, or Microsoft Graph returns `401 Unauthorized`, `403 Forbidden`, or `429 Too Many Requests` on `/beta/copilot/conversations`.

**Cause & Fix**:

| Error | Likely Cause | Resolution |
|---|---|---|
| **Token claim mismatch (`exit 4`)** | Active CLI profile or cached MSAL token belongs to another tenant/account rather than `eval.tester@contoso.com`. | Run `cfeval login` explicitly against `CFEVAL_TENANT_ID` (isolate CLI state with `CFEVAL_AZURE_CONFIG_DIR=.azure-eval`) and confirm `CFEVAL_OPERATOR_UPN`, `CFEVAL_TEST_USER_UPN`, and `CFEVAL_TENANT_LABEL` in `.env`. |
| **`401` / `403` on `/beta/copilot/conversations`** | Missing M365 Copilot licence on `eval.tester@contoso.com` or unconsented delegated Graph scopes (`Mail.Read`, `Chat.Read`, `Sites.Read.All`, etc.). | Confirm licence assignment and Entra delegated scope consent; never substitute an app-only service principal (`R2`). |
| **`429 Too Many Requests`** | Copilot Chat per-user rate limiting during large suites or parallel runs. | Increase `CFEVAL_PAUSE_SECONDS` (for example `10`–`20`s) and run suites sequentially under a single dedicated test user. |

## 2. Copilot Ignores a Semantic Model or Returns "I Couldn't Find That Data" (`R10`)

**Symptom**: `copilot-chat` fails `value` and `artifact` checks on unqualified prompts, or fails to discover a published semantic model even though `eval.tester@contoso.com` has workspace access.

**Cause**: Per-model Copilot discovery settings or tenant switches exclude restricted or unconfigured models from cross-model search ([Copilot settings for semantic models](https://learn.microsoft.com/en-us/power-bi/create-reports/copilot-semantic-models)).

**Fix**:

1. Confirm Fabric / Power BI Copilot tenant settings are enabled for the security group containing `eval.tester@contoso.com`.
2. Open the semantic model's **Settings -> Copilot** in Fabric and verify Copilot is enabled (and that the model is **Approved for Copilot** / Promoted or Certified if your tenant restricts discovery to approved items).
3. Ensure `eval.tester@contoso.com` holds **Viewer** + **Build** (or Read + Reshare) permissions on the semantic model and passes any configured RLS role rules (note that **GA Fabric IQ MCP** requires delegated `Item.Read.All` and `Item.Execute.All` without requiring a workspace role or Build permission).
4. Note that Power BI **verified answers** can be bypassed when queries traverse Fabric IQ in Microsoft 365 Copilot Chat ([Ask Copilot for data from semantic models](https://learn.microsoft.com/en-us/power-bi/create-reports/copilot-ask-data-question)); define clear DAX measures, descriptions, synonyms, `CustomInstructions`, `VerifiedAnswers`, and author-defined model `Topics` directly on the semantic model.

## 3. `INCONCLUSIVE` Model Gate / `CorrelationConfidence = none` (Workspace Monitoring Lag)

**Symptom**: Answer values and citations match (`ValuePass = 1`, `ArtifactPass = 1`), yet `RoutingEvidence` stays `citations-only`, `CorrelationConfidence` is `none`, and strict runs exit with code `3`.

**Cause**: Either Fabric Workspace Monitoring is not enabled on every workspace hosting expected and decoy models, `SemanticModelLogs` ingestion lagged past `CFEVAL_TRACE_WAIT_SECONDS` (common during cold capacity startup), or `CFEVAL_MONITORING_QUERY_URI` / `CFEVAL_EVENTHOUSE_DATABASE` uses a portal display name instead of the Kusto engine `databaseName` GUID.

**Fix**:

1. Run `cfeval trace probe` to verify KQL read permissions on `SemanticModelLogs` and measure live ingestion delay. When expected and decoy models span multiple workspaces, configure `CFEVAL_MONITORING_SOURCES` so every workspace is queried.
2. Increase `CFEVAL_TRACE_WAIT_SECONDS` and `CFEVAL_TRACE_SETTLE_SECONDS` in `.env` (for example `240`s on cold Eventhouses).
3. Re-hydrate engine traces and rescore your existing run directory without re-sending Copilot prompts:
   ```bash
   cfeval rescore runs/<run_id>
   ```
4. If Workspace Monitoring cannot be enabled in that environment, pass `--gate-profile without_engine_evidence` (or configure `gates: [value, artifact]`) so scorecards grade at the `citations-only` tier transparently.

## 4. `CorrelationConfidence = low` or Display-Rounding / Stale-Baseline Mismatches

* **`CorrelationConfidence = low`**: Concurrent queries executed under the same `ExecutingUser` (`eval.tester@contoso.com`) during the turn window. Do not run parallel `cfeval run` processes or interactive Power BI browsing under `eval.tester@contoso.com`, and keep `CFEVAL_PAUSE_SECONDS >= 5`.
* **Rounded answers (`$12.8M` vs `12840000`) fail `value`**: Set `unit: currency` (enables half-ULP display rounding) and tune `rel_tol` / `display_tol` / `abs_tol` in your golden YAML.
* **Source model numbers legitimately changed after refresh**: Run `cfeval golden-refresh --golden data/golden/contoso.yaml` to update `expected` values from each case's `reference_dax` before re-scoring.

## 5. `pip` Dependency Conflict: `fabric-data-agent-sdk` vs. `azure-ai-projects` (`R15`)

**Symptom**: Installing both `.[foundry]` and `.[fabric-data-agent]` into a single virtual environment fails in `pip`'s resolver over `openai` and `azure-identity`.

**Cause**: Upstream PyPI packages pin incompatible dependency ranges: `fabric-data-agent-sdk==0.1.36a0` pins `openai<3` and `azure-identity==1.17.1`, whereas `azure-ai-projects==2.11.0` requires `openai>=3` (`azure-ai-evaluation==1.18.12`; see [Platform Status](../reference/platform-status.md)).

**Fix**:

* Keep `cfeval` core + live extras (`pip install -e ".[live]"`) in your primary environment—neither conflicting SDK is required for `copilot-chat`, GA `fabric-iq-mcp`, `transcript-import`, Workspace Monitoring KQL, or REST-based judge calls.
* When using the optional `fabric-data-agent` target or `azure-ai-projects` Foundry cloud SDK, install each extra in its own isolated virtual environment (`python -m venv .venv-data-agent` vs. `python -m venv .venv-foundry`), then score or compare the resulting `runs/<run_id>/` directories together.

## 6. SQL Analytics Endpoint / GA Fabric Apps Scorecard Lags or `rayfin connector add` Discovers 0 Tables

**Symptom**: Eventhouse KQL queries show newly ingested `EvalRun` / `EvalResult` rows (or newly added `v0.2` columns), while the Lakehouse SQL analytics endpoint (`dbo.Eval*`) or hosted **GA Fabric Apps (`@microsoft/rayfin`)** scorecard still serves older row counts, or `npx rayfin connector add` discovers `0` tables.

**Cause**:

1. Eventhouse exports to OneLake `_delta_log` asynchronously (~1–3 minutes), and the Lakehouse SQL analytics endpoint caches table/column metadata until `sqlEndpoints/{id}/refreshMetadata` runs.
2. `npx rayfin connector add --type fabric-sqlanalytics --item-id` requires `SQL_ENDPOINT_ID` (`properties.sqlEndpointProperties.id`), **not** `LAKEHOUSE_ID` (and on corporate Windows TLS networks Node.js may reject TLS inspection certificates unless `NODE_USE_SYSTEM_CA=1` is set).

**Fix**:

1. Run `cfeval sync-sql` (or `cfeval publish <run_dir> --sync-sql`, `python tools/setup_demo.py --env .env --sync-sql --apply`, or trigger `refreshMetadata` via the scorecard's server-side `UserDataFunctions` action) to poll OneLake Delta commits and refresh SQL analytics endpoint metadata.
2. Keep `EVENTHOUSE_DATABASE_ID` (KQL DB item GUID; note `EVENTHOUSE_DATABASE` is often this GUID in Kusto), `LAKEHOUSE_ID` (for shortcuts), and `SQL_ENDPOINT_ID` (for `sync-sql` and `rayfin connector add --item-id`) distinct in `.env`, and set `NODE_USE_SYSTEM_CA=1` when running `npx rayfin`.

## 7. Cold Direct Lake Timeouts Immediately After Resuming Capacity

**Symptom**: Right after resuming a paused demo Fabric capacity, the first 1–2 Copilot Chat questions time out or miss measures while Direct Lake frames load into memory.

**Fix**: Run `cfeval golden-refresh --golden data/golden/contoso-smoke.yaml` before `cfeval run` or `tools/rehearse_demo.py` to verify expected ground-truth values and warm Direct Lake semantic models in memory.

## Related Pages

* [Capture Engine DAX](./capture-dax.md)
* [Platform Status](../reference/platform-status.md)
* [CLI Exit Codes](../reference/exit-codes.md)
