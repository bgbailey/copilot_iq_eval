# Changelog

All notable changes to this repository are documented here.
Previous history for the archived `cfeval` Python package (M0–M5) is preserved at git tag [`v0.3-cfeval`](https://github.com/bgbailey/copilot_iq_eval/releases/tag/v0.3-cfeval).

## [M6] - 2026-12-03

### Changed

- **Rebuilt as a Work IQ Dev Tools (`wiqd`) evaluation demo orchestrated in Microsoft Fabric** (see [`docs/PLAN-M6-work-iq-demo.md`](docs/PLAN-M6-work-iq-demo.md)):
  - Archived the M0–M5 `cfeval` Python package, custom targets, Eventhouse store, CI workflows, and test suite at tag `v0.3-cfeval` (commit `c5c13f2`).
  - Made **Work IQ Dev Tools** (`wiqd agent eval`, driving `@microsoft/m365-copilot-eval` directly by deployed agent ID) the evaluation runner across a six-stage walkthrough (`docs/stage-0-deploy.md` through `docs/stage-5-improve-and-compare.md`).
  - Added compact custom evaluators under `custom-evaluators/`: code-only `numeric_match` (signed/scaled/percentage-normalized numeric tolerance) and `forbidden_terms` (case-insensitive terms + normalized restricted values), plus `.prompty` LLM rubric `answer_completeness`.
  - Added schema-v1 (`1.11.0`) evaluation datasets under `evals/` (`starter.json`, `golden_questions.csv`, `prompts.full_access.json`, `prompts.emea.json`, `prompts.judged.json`) carrying stable join keys in `items[].extensions["com.contoso.eval"]` and `items[].tags`.
  - Added workstation notebook `notebooks/run_eval.ipynb` (`fab cp` + `wiqd agent eval` + `fab job run`) and Fabric orchestration items under `fabric/` (`eval_lh` Lakehouse, `nb_build_datasets`, `nb_after_run`, `pl_eval_after_run`) plus optional Workspace Monitoring KQL (`kql/dax_by_test_account.kql`).
  - Rebuilt `app/` as a standard **Microsoft Fabric Apps (`@microsoft/rayfin`)** scorecard reading the Lakehouse SQL analytics endpoint (`eval_expected`, `eval_runs`, `eval_items`, `eval_scores`) with `ReviewNote` reviewer write-back in the app's managed SQL database.
  - Added three official-icon architecture diagrams (`docs/architecture/architecture.{png,drawio}`, `demo-stages.{png,drawio}`, `evaluation-loop.{png,drawio}` plus light exports) and rewrote `README.md` in solution-accelerator format.
