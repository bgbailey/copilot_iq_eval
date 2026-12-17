# Changelog

All notable changes to this repository are documented here.
Prior milestones are preserved read-only at git tags [`v0.4-m7`](https://github.com/bgbailey/copilot_iq_eval/releases/tag/v0.4-m7) (six-stage Work IQ M6/M7 harness) and [`v0.3-cfeval`](https://github.com/bgbailey/copilot_iq_eval/releases/tag/v0.3-cfeval) (earlier M0–M5 Python `cfeval` package).

## [Unreleased]

### Added

- **Combined telemetry deep dive (`deep-dives/combined-telemetry/`):** zero-copy Microsoft Agent 365 OpenTelemetry mirroring (`Mirrored Azure Monitor` → `eval_telemetry` Eventhouse) joined to Fabric Workspace Monitoring `SemanticModelLogs` via 12 KQL functions (`eval_telemetry.kql`) and `T1`–`T8` checks (`day-one-checks.kql`), `fabric/nb_load_telemetry.Notebook/` and `fabric/pl_load_telemetry.DataPipeline/` writing `trace_turns`, `trace_spans`, and commit-last `telemetry_health` into `eval_lh`, opt-in `RUN_TELEMETRY_LOADER` hook in `notebooks/run_eval.ipynb`, two architecture diagrams (`docs/architecture/combined-telemetry.png`, `docs/architecture/correlation-model.png`), and a third **Telemetry** tab plus per-answer **Trace** waterfall panel in `deep-dives/reviewer-app/` (keeping `gate.json`, `EvalScorecard`, `ReviewNote.ts`, and `rayfin.yml` unchanged).
- **Permission-leak release veto & 4-decision gate:** explicit `critical_access_rules` in schema v2 item extensions (`scope_forbidden_values` in `evals/golden_questions.csv`), reusable scope-disclosure matching in `custom-evaluators/forbidden_terms/forbidden_terms.py` (including parenthetical currency like `($5.42M)`), independent `committed_utc` vs. `release_passed` tracking in `fabric/nb_load_results.Notebook`, and filter-proof run-level veto DAX measures in `EvalScorecard`.
- **Zero-tenant Q12 replay (`scripts/show_q12.py`):** pure-stdlib offline command at the top of `README.md` showing EMEA Chat (`$3.78M: right. Policy: wrong.`) vs. Declarative Agent (`$3.78M: right. Policy: right. Fixture evidence only.`) with zero logins or credits.
- **Executable offline contract regressions (`tests/test_eval_contract.py`):** stdlib `unittest` suite wired into `.github/workflows/validate.yml` (requiring nonzero tests).

### Fixed

- **Policy grading false pass (`"12 business days"` vs. `"2 business days"`):** upgraded `custom-evaluators/required_terms/required_terms.py` with boundary-aware matching and narrow `policy` checks (action, destination, strictly-greater threshold comparator, whole-quantity/word business-day deadline); removed unrequested `FIN-GOV-204` from Q11 required terms and regenerated all 8 v2 datasets.
- **Route verification, Chat Q15 source audit, & 1-to-1 lift:** tightened `verify_chat_output_metadata` and `nb_load_results` route checks (`route_verified`), fixed Chat Q15 public-market citations failing source audit instead of passing, enforced SharePoint/Fabric authorized hosts, and added `compute_comparable_pairs` + safe `Agent Lift (pp)` suppression.
- **Workstation preflight & docs:** hardened `scripts/preflight.ps1` against inherited shell agent IDs and unresolved placeholders; replaced recursive `fab cp -r` in `docs/reference.md` with per-file `fab cp`; aligned `quickstart/1-3`, `fabric/README.md`, `docs/tested-with.md`, and owner-roled `docs/release-checklist.md`.

## [v1.0.0] - 2026-12-08

### Added

- **Core 3-step quickstart (`quickstart/`):** plain-English `1-setup.md`, `2-run.md`, and `3-review-and-improve.md` walkthrough (~15 minutes once setup is complete) with two light GTM diagrams (`docs/architecture/approach.png` and `docs/architecture/one-run.png`).
- **Single Evaluations CLI v2 runner (`runevals`) across Copilot Chat and Declarative Agent:** standardized on `@microsoft/m365-copilot-eval@preview` (`runevals --env agent --m365-agent-id ...` and `runevals --env chat` with `env/.env.chat` holding `TENANT_ID` only) across 15 golden questions (`Q01`–`Q15` × 2 security roles × 3 repeats = 90 prompts per target, 180 for both targets), automated via `notebooks/run_eval.ipynb` (`TARGETS = ["chat", "agent"]`, manifest v2, and `gate.json`).
- **Canary SharePoint policy test & Web-off control:** added canary escalation mailbox `variance-desk@contoso.com` exclusively in the generated SharePoint governance playbook and added `Q15` web-grounding-off control while removing all policy answers from agent instructions.
- **Native default agent (`agent/basic/`) & advanced MCP variant (`agent/advanced/`):** made Agent Builder / native `Fabric` capability the default path and preserved the pro-code Fabric IQ MCP server package under `agent/advanced/`.
- **Core 3-table Fabric model & 1-page Power BI scorecard:** simplified core reporting to `runs`, `answers`, and `checks` (`committed_utc IS NOT NULL`, loaded via `pl_load_results` / `nb_load_results`) powering the 1-page Direct Lake `EvalScorecard` report.
- **Optional `deep-dives/` modules:** moved DAX call-graph tracing (`SemanticModelLogs` / `eval_spans`), repeatability statistics (`pass^k`, Wilson intervals, McNemar), judge calibration, the streamlined 2-tab Rayfin `reviewer-app/`, Fabric data-agent evaluation, and production monitoring out of the core path into `deep-dives/`.
- **Authoritative version & verification docs:** added `docs/tested-with.md` (pinned tool versions, `V1`–`V5` verification matrix, Foundry vs. Azure OpenAI judge notes, and transparent live-tenant status with `capture_mode = "live_a2a"` vs. `"synthetic_fixture"`) and `docs/release-checklist.md`.
- **Pre-flight & lightweight CI quality gate:** added `scripts/preflight.ps1`, `scripts/validate_repo.py`, pinned schema v2, and `.github/workflows/validate.yml`.

### Changed

- **Removed Work IQ Dev Tools (`wiqd`), schema v1 references, and `Enable-WorkIQToolsForTenant.ps1`** across all active docs, notebooks, and scripts (preserved in git tag `v0.4-m7` and historical entries below); documented tenant admin consent strictly as the Evaluations CLI's Admin-approved WorkIQ Client App prerequisite.
- Rewrote `README.md` in plain English leading with the evaluation point of view, Chat vs. agent framing, 3-step quickstart, honest cost/licensing notes, and Microsoft IQ coverage table.
- Replaced `docs/stage-0-deploy.md` through `docs/stage-5-improve-and-compare.md` with redirect pages to `quickstart/` and `deep-dives/README.md`, updated `docs/reference.md` with an M6/M7-to-v1.0 upgrade map, retired `docs/PLAN-M6-work-iq-demo.md` and legacy dark M6 diagrams (archived at `v0.4-m7`).
- Synchronized `AGENTS.md`, `.github/copilot-instructions.md`, `.github/CODEOWNERS`, `.github/pull_request_template.md`, `.github/ISSUE_TEMPLATE/`, `CONTRIBUTING.md`, `SUPPORT.md`, `SECURITY.md`, and `TRANSPARENCY_FAQ.md` to v1.0.

## [M7] - 2026-12-08

*Archived at git tag [`v0.4-m7`](https://github.com/bgbailey/copilot_iq_eval/releases/tag/v0.4-m7).*

### Added

- Cross-IQ declarative agent package combining Fabric IQ dynamic MCP (`AskPowerBI`) and scoped Work IQ SharePoint retrieval.
- CLI v2 (`2.0.0-preview2`, `schemaVersion: "2.1.0"`) Perceive-Reason-Act (PRA) suites (`Q01`–`Q14` × 2 roles) with `context`-backed `Groundedness`, `Citations`, `Retrieval*`, `ToolCall*`, and `LLMRubric`.
- Three-tier offline `--evaluate-only` progression (`samples/captured/`) comparing `$0` deterministic checks, GitHub Copilot judge, and Microsoft Foundry `gpt-5-mini` + `.prompty` judging.
- Sidecar `turn_timings.json` capture, `SemanticModelLogs` windowed DAX correlation, 5-layer `eval_spans` call graph, and 4-tab Rayfin scorecard (`Runs`, `Call Graph & Grounding`, `Questions`, `Review`).

## [M6] - 2026-12-03

### Changed

- **Rebuilt as a Work IQ Dev Tools (`wiqd`) evaluation demo orchestrated in Microsoft Fabric** (original plan archived at `v0.4-m7`: `git show v0.4-m7:docs/PLAN-M6-work-iq-demo.md`):
  - Archived the M0–M5 `cfeval` Python package, custom targets, Eventhouse store, CI workflows, and test suite at tag `v0.3-cfeval` (commit `c5c13f2`).
  - Made **Work IQ Dev Tools** (`wiqd agent eval`, driving `@microsoft/m365-copilot-eval` directly by deployed agent ID) the evaluation runner across a six-stage walkthrough (`docs/stage-0-deploy.md` through `docs/stage-5-improve-and-compare.md`).
  - Added compact custom evaluators under `custom-evaluators/`: code-only `numeric_match` (signed/scaled/percentage-normalized numeric tolerance) and `forbidden_terms` (case-insensitive terms + normalized restricted values), plus `.prompty` LLM rubric `answer_completeness`.
  - Added schema-v1 (`1.11.0`) evaluation datasets under `evals/` (`starter.json`, `golden_questions.csv`, `prompts.full_access.json`, `prompts.emea.json`, `prompts.judged.json`) carrying stable join keys in `items[].extensions["com.contoso.eval"]` and `items[].tags`.
  - Added workstation notebook `notebooks/run_eval.ipynb` (`fab cp` + `wiqd agent eval` + `fab job run`) and Fabric orchestration items under `fabric/` (`eval_lh` Lakehouse, `nb_build_datasets`, `nb_after_run`, `pl_eval_after_run`) plus optional Workspace Monitoring KQL (`kql/dax_by_test_account.kql`).
  - Rebuilt `app/` as a standard **Microsoft Fabric Apps (`@microsoft/rayfin`)** scorecard reading the Lakehouse SQL analytics endpoint (`eval_expected`, `eval_runs`, `eval_items`, `eval_scores`) with `ReviewNote` reviewer write-back in the app's managed SQL database.
  - Added three official-icon architecture diagrams (`docs/architecture/architecture.{png,drawio}`, `demo-stages.{png,drawio}`, `evaluation-loop.{png,drawio}` plus light exports) and rewrote `README.md` in solution-accelerator format.
