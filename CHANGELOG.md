# Changelog

All notable changes to the **Copilot x IQ Evaluation Accelerator** (`cfeval`) are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Milestone M5 — Work IQ Dev Tools (`wiqd`) & Microsoft 365 Copilot Evaluations CLI (`m365-agent`) Integration**:
  - Added the **`m365-agent`** target (`CFEVAL_M365_AGENT_ID`, `CFEVAL_EVALS_CLI_DRIVER=auto|wiqd|runevals`, `CFEVAL_EVALS_CLI_VERSION=1.19.0`) evaluating **deployed declarative agents by agent ID** per access-level test account (`--account <upn>` with fail-closed identity verification and per-ask `TestUser`), sequential `--concurrency 1`, optional `--one-prompt-per-call` isolated DAX windows, `--judge-backend github-copilot` default (zero Azure/Foundry env vars for deterministic-only runs), `--mock` offline simulation, and pre-run Copilot credit budgeting via `cfeval plan --target m365-agent`.
  - Updated `cfeval golden export --format m365-copilot-eval` (`--split-personas`, `--evaluator-dir`) to emit strict **v1 schema `1.11.0`** per-persona datasets (`additionalProperties: false` compliant, passing metadata via `tags` and `extensions["com.cfeval"]` instead of rejected `testId`/`category`/`id`/`metadata` fields).
  - Bundled the **self-contained `cfeval_deterministic` custom evaluator** as wheel package resources (`src/cfeval/resources/m365_copilot_eval/`), loading sibling `cfeval_scorers.py` via `Path(__file__).resolve().parent` + `importlib.util` (zero `pip install` into the CLI's managed Python), supporting `abstention`, and returning `{"error": "INCONCLUSIVE: ..."}` when undecidable.
  - Added **multi-file `<persona>-run<k>.json` import** (`cfeval run --from-m365-copilot-eval results/`) with verbatim `EvalAsk.ExternalScores` preservation, strict separation of retrieval hits from answer citations and `evaluatorsFailed` from agent errors, and honest shared-window `CorrelationConfidence=low` / `ModelScore=INCONCLUSIVE` handling.
  - Aligned all **6 personas in `snake_case`** (`executive`, `finance_analyst`, `sales_leader`, `ops_manager`, `regional_emea`, `restricted_viewer`) across `config/personas.yaml` and `data/golden/*.yaml`, removed prompt-text persona prefixing in `copilot-chat`, wired per-persona delegated `golden-refresh`, and added per-persona `pass^k` breakdown tables to the HTML report.
  - Added dark/light M5 architecture diagrams (`docs/architecture/evaluation-end-to-end.{drawio,png}` and `docs/architecture/evaluation-run-sequence.{drawio,png}`), `docs/PLAN-M5-evaluations-cli.md` (v1.1), and a Stage 3 notebook M5 interop walkthrough (`notebooks/03_stage3_continuous_eval_and_foundry.ipynb`).
- **3-Stage Customer Maturity Notebooks ("Crawl → Walk → Run")**: Consolidated the notebook progression into four canonical notebooks reusing the same Contoso golden questions:
  - `notebooks/00_offline_quickstart.ipynb` (zero-credential offline quickstart)
  - `notebooks/01_stage1_basic_qa_automation.ipynb` (Stage 1 "Crawl": scheduled M365 Copilot Chat baseline + Semantic Model Q&A table loop, deterministic grading, Lakehouse Delta output, Fabric Notebook Schedule + delegated Key Vault token caveats, zero Eventhouse/Foundry required)
  - `notebooks/02_stage2_ai_readiness_tuning.ipynb` (Stage 2 "Walk": `untuned` vs `tuned` with `CustomInstructions`, `VerifiedAnswers`, author-defined `Topics`, decoy quarantine, `SemanticModelLogs` DAX proof, GA Fabric IQ MCP `X-Variants: Fabric.Routing.FabricIQ.V2` control arm, and completeness-checked `cfeval compare` & `cfeval gate`)
  - `notebooks/03_stage3_continuous_eval_and_foundry.ipynb` (Stage 3 "Run": Eventhouse + OneLake shortcuts + `cfeval sync-sql` + Full-BaaS GA Fabric Apps scorecard + Work IQ Dev Tools `wiqd agent eval` / `m365-agent` interop + optional Foundry Judge)
- **Full-BaaS GA Fabric Apps (`@microsoft/rayfin`) Scorecard capabilities**: Documented and integrated GA Fabric Apps (Nov 2026) features showcased by `app/`: read-only `fabric-sqlanalytics` connector, delegated `fabric-semanticmodel` (`executeQuery`, viewer SSO/RLS for live `referenceDax` verification), managed Data models (`@entity()` with bounded `@text({ max })` MSSQL fields + `@role` policies for `ReviewNote` sign-offs), server-side `UserDataFunctions` (`AudienceType.Fabric` / `ctx.Tokens.Fabric` for async `RunNotebook` submission and SQL endpoint `refreshMetadata`), `Compare` & Gate tab, OneLake `Storage`, Power BI Pro workspace support (with limits), and Fabric Data Agent connector.
- **Evaluations CLI v1 (`1.19.0`, schema `1.11.0`) & Work IQ Dev Tools (`wiqd`) interoperability**: Documented Work IQ Dev Tools (`wiqd agent eval`, `list`/`show`/`info`/`monitor`, `doctor`), pinned `@microsoft/m365-copilot-eval@1.19.0` (v1 `latest`, schema `1.11.0`), distinct v2 `2.0.0-preview2` (`preview`, schema `2.0.0`, `ToolCallSelection` / `ToolCallExecution`), Work IQ Chat REST (`workiq.svc.cloud.microsoft/rest/beta/conversations`, `WorkIQAgent.Ask`), and Microsoft Foundry Agents' `fabric_iq_preview` tool via OneLake endpoint discovery.
- **Completeness-checked `compare_runs` & observed all-attempt pass rate**: Documented paired question coverage checks (`shared_question_ids`, `missing_in_candidate`, `missing_in_baseline`, `complete`, and paired-only pass-rate deltas) in `cfeval compare` / `cfeval gate` and explicitly distinguished empirical `observed_all_pass_rate` (`c == n`) from estimated `pass^k` (`(c / n)^k`).
- **Lakehouse SQL analytics endpoint metadata sync (`cfeval sync-sql`)**: Added `FabricClient.refresh_sql_endpoint`,
  OneLake `_delta_log` commit polling (`onelake_delta_version` / `wait_for_onelake_delta`), `cfeval sync-sql`, and
  `--sync-sql` flags on `cfeval setup`, `cfeval publish`, `tools/setup_demo.py`, and `tools/rehearse_demo.py` so
  hosted Fabric scorecard apps and T-SQL endpoints reflect newly ingested Eventhouse runs and additive schema upgrades
  without manual portal clicks.
- **Repeatable demo baseline reset (`tools/setup_demo.py --reset-baseline --apply`)**: Clears row data across the seven
  telemetry Eventhouse tables in place (preserving tables, mappings, functions, and OneLake shortcuts), batch-ingests a
  deterministic 6-run simulated progression history, waits for OneLake Delta commits, and refreshes `SQL_ENDPOINT_ID`.
- **CLI ergonomic aliases**: Added `--env` / `--env-file` on the root CLI and operational tools, `--mock-profile` alias
  on `run`, `--golden` on `golden-refresh`, positional baseline/candidate arguments on `compare`, and `--baseline` /
  `--max-regressions` paired regression checks on `gate`.

### Changed

- **Copilot Chat baseline labelling & M5 architecture diagrams**: Explicitly labelled `copilot-chat` (`/beta/copilot/conversations`) as a **Copilot Chat baseline (preview API — does not reach deployed declarative agents)** across docs and target guidance, and replaced `docs/architecture/simplified-architecture.{drawio,png}` with dark/light `docs/architecture/evaluation-end-to-end.{drawio,png}` and `docs/architecture/evaluation-run-sequence.{drawio,png}` diagrams.
- **Platform Status Matrix (`Last verified: 2026-12-02`)**: Separated `@microsoft/m365-copilot-eval` v1 `latest` (`1.19.0`, schema `1.11.0`) from v2 `preview` (`2.0.0-preview2`, schema `2.0.0`) and added **Work IQ Dev Tools (`wiqd`, pre-release)**; updated **Microsoft Fabric Apps & Rayfin (`@microsoft/rayfin`)** and **Fabric IQ MCP Server (`R5`)** from Preview to **GA** across `README.md`, `docs/reference/platform-status.md`, `docs/how-to/deploy-the-scorecard-app.md`, `docs/get-started/cost-and-limits.md`, and concept/how-to guides; added the 6-item Fabric IQ workload overview (including semantic model `Topics` alongside `CustomInstructions` and `VerifiedAnswers`) and updated `R15` PyPI dependency pins (`fabric-data-agent-sdk==0.1.36a0` / `azure-identity==1.17.1` vs `azure-ai-projects==2.11.0` / `azure-ai-evaluation==1.18.12`).
- **Duplicate documentation consolidation**: Converted 10 legacy `v0.1` (`docs/ARCHITECTURE.md`, `DEMO.md`, `METRICS.md`, `SETUP.md`, `TROUBLESHOOTING.md`) and duplicate Diátaxis pages (`docs/concepts/architecture.md`, `metrics-and-statistics.md`, `docs/how-to/author-golden-sets.md`, `ci-regression-gates.md`, `troubleshooting.md`) into concise canonical redirect pages so bookmarks stay intact with zero conflicting duplicate prose.

### Fixed

- Corrected `app/README.md`, `.env.example`, and deployment how-to guides to specify `SQL_ENDPOINT_ID`
  (`properties.sqlEndpointProperties.id`) rather than `LAKEHOUSE_ID` for `npx rayfin connector add --type
  fabric-sqlanalytics --item-id`, and aligned all CLI flags and `CFEVAL_*` environment variable names across `docs/`.

## [0.2.0] - 2026-11-13

### Added

- **Target-neutral v2 architecture (`cfeval.targets`)**: Pluggable target protocol and registry supporting
  `copilot-chat` (Microsoft Graph Copilot Chat API and offline simulator), `transcript-import` (CSV/JSONL transcripts
  and Microsoft 365 Copilot Evaluations CLI interoperability), `mcp-agent` (Fabric IQ MCP control-arm reference agent
  with verified `tool_call` routing evidence), and optional `fabric-data-agent` execution.
- **Golden suite schema v2 & Work IQ starter pack**: JSON Schema validation (`schemas/golden.schema.json`), `golden-lint`
  diagnostics, expanded `data/golden/contoso.yaml` analytics suite, `data/golden/contoso-work.yaml` enterprise-search
  document suite, multi-persona row-level security (`config/personas.yaml`), and `categorical`, `set`, `facts`,
  `refusal`, and `clarification` expectation scorers.
- **Value extraction v2 & grader corpus**: Ordered extraction cascade (`first` deterministic parser, `explicit`
  verified follow-up value, and `llm_extract` span verification) with locale-aware parsing, ratio-to-percent matching,
  configurable `display_tol`, and a labelled grader corpus asserting zero false passes.
- **Configurable gate policies (`config/gates.yaml`)**: Explicit `with_engine_evidence` (`value`, `artifact`, `model`)
  and `without_engine_evidence` (`value`, `artifact` with `routing_evidence=citations-only`) policies, release gates,
  and JUnit XML / Markdown CI summaries.
- **Statistical rigor & judge calibration**: Standard-library `cfeval.stats` and matching TypeScript scorecard helpers
  for `pass@k`, `pass^k`, Wilson 95% confidence intervals, exact two-sided McNemar paired regression testing
  (`cfeval compare`), and multi-pass judge calibration (`calibrate-judge`) reporting Cohen's kappa, recall, and precision.
- **Standalone reporting & observability**: Self-contained offline HTML reports (`cfeval report`), deterministic `RowId`
  idempotent telemetry across all five tables, and optional OpenTelemetry GenAI span export.
- **Scorecard app tests & duplicate guard**: Native `node:test` suites (`metrics`, `format`, `dedupe`, `entities`),
  defensive in-app row deduplication, and five-table `app/scripts/dedupe-sample.mjs --check` verification.
- **Supply-chain & developer experience**: SHA-pinned GitHub Actions workflows for cross-OS CI (`ci.yml`), CodeQL
  analysis (`codeql.yml`), and provenance-attested package releases (`release.yml`), plus `.devcontainer`, `Makefile`,
  `.pre-commit-config.yaml`, and Contributor Covenant 2.1 governance docs.

### Changed

- **Scorecard latency semantics**: Removed additive residual calculations so answer round-trip latency, follow-up
  latency, and overlapping SemanticModelLogs DAX durations are always reported as independent measurements.
- **Scorecard labels & Node compatibility**: Clarified backend, target, and routing-evidence labels in the React
  scorecard and relaxed standalone preview engine support to `>=22.0.0`.
- **Architecture assets**: Replaced the multi-megabyte architecture exports with an accessible `14 KB` vector
  `docs/architecture/simplified-architecture.svg` (`role="img"`, `<title>`, `<desc>`) and `< 120 KB` raster `.png`.

### Fixed

- Prevented duplicate sample or re-published Eventhouse rows across `EvalRun`, `EvalQuestion`, `EvalResult`,
  `FabricIqQuery`, and `EvalEvent` from inflating or skewing scorecard KPIs and stage timing distributions.

## [0.1.0] - 2026-11-06

### Added

- Initial evaluation accelerator for Microsoft 365 Copilot Chat over Fabric IQ / Power BI semantic models.
- Deterministic value, cited-artifact, and semantic-model routing gates paired with optional judge and Azure AI Foundry
  evaluation backends.
- Fabric workspace monitoring (`SemanticModelLogs`) DAX correlation, KQL setup scripts, Eventhouse ingestion, and
  offline simulated tenant (`--mock`).
- Fabric Apps (Rayfin) React scorecard overlay, connector entity code generator, and standalone sample-data preview.
