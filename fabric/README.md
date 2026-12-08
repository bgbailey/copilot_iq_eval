# Microsoft Fabric Evaluation Loop (`fabric/`)

This directory holds the Microsoft Fabric items for the **Contoso Copilot × IQ Evaluation Accelerator** (v1.0). All items deploy into a dedicated **reviewer-only workspace** (for example `Contoso Eval`) so least-privileged test accounts (`tester.full@contoso.com`, `tester.emea@contoso.com`) never see golden truth or historical answers.

> **Workspace Preservation:** Never delete Fabric workspaces during cleanup or cost control. Pause idle F-SKU capacities under bounded leases and reuse existing workspace/lakehouse/model identities.

## Items Overview

| Item | Path | Purpose |
| --- | --- | --- |
| **Lakehouse** | [`eval_lh.Lakehouse/`](eval_lh.Lakehouse/) | Stores `Files/golden/`, `Files/datasets/`, `Files/runs/`, the 4 scalar Direct Lake Core tables (`expected`, `runs`, `answers`, `checks`), and the preserved Call Graph deep-dive tables (`eval_expected`, `eval_runs`, `eval_items`, `eval_scores`, `eval_spans`). |
| **Dataset Builder** | [`nb_build_datasets.Notebook/`](nb_build_datasets.Notebook/) | Reads `Files/golden/golden_questions.csv`, evaluates `truth_dax` via Semantic Link, writes `expected` and `eval_expected`, and publishes target-scoped CLI v2 (`2.1.0`) datasets (`prompts.<access>.{chat,agent}[.judged].json`) with zero hardcoded tool IDs. |
| **Core Loader** | [`nb_load_results.Notebook/`](nb_load_results.Notebook/) | Streamlined loader reading `Files/runs/<run_id>/` (`<target>-<access>-r<repeat>.json`, `run_manifest.json`, `gate.json`), computing deterministic `source_audit_status` (`not_observed` when retrieval telemetry is absent), writing `answers` and `checks` first and committing `runs.committed_utc` last (`replaceWhere` scoped to `run_id` AND `target`). |
| **Core Pipeline** | [`pl_load_results.DataPipeline/`](pl_load_results.DataPipeline/) | Invokes `nb_load_results` with `run_id`, optional `target_filter`, `build_id`, and `baseline_run_id`. |
| **Call-Graph Loader (Deep Dive)** | [`nb_after_run.Notebook/`](nb_after_run.Notebook/) | Optional deep-dive loader correlating `turn_timings.json` against Workspace Monitoring `SemanticModelLogs` into `eval_runs`, `eval_items`, `eval_scores`, and `eval_spans` (target-aware, non-destructive). |
| **Call-Graph Pipeline** | [`pl_eval_after_run.DataPipeline/`](pl_eval_after_run.DataPipeline/) | Invokes `nb_after_run` for the `deep-dives/trace-the-answer` workflow. |
| **Direct Lake Model** | [`EvalScorecard.SemanticModel/`](EvalScorecard.SemanticModel/) | TMDL (`definition.pbism` `4.0`, `compatibilityLevel: 1604`) Direct Lake on SQL semantic model over `runs`, `answers`, `checks`, `expected`, and `_Measures` (filtering non-blank `runs[committed_utc]`). |
| **1-Page Power BI Report** | [`EvalScorecard.Report/`](EvalScorecard.Report/) | PBIR `v2.0.0` single-page `Evaluation Scorecard` with slicers, 4 KPI cards, Front Door × User and Question Grid matrices, and same-page cross-filtered detail table. |

## Core Scalar Delta Tables (`eval_lh`)

All four core tables use **scalar columns only** (zero Spark `Array`/`Map` columns) for clean Direct Lake framing:

- **`expected`**: `expected_id` (`build_id:access_level:test_id`), `build_id`, `test_id`, `access_level`, `question_profile`, `model`, `truth_value`, `truth_dax`, `expected_doc_slug`, `forbidden_doc_slugs`, `required_terms`, `built_utc`.
- **`runs`**: `run_slice_id` (`run_id:target:access_level:repeat`), `run_id`, `build_id`, `target`, `agent_variant`, `capture_mode`, `source_capture_id`, `access_level`, `repeat`, `started_utc`, `scored_utc`, `agent_id`, `dataset`, `suite_sha256`, `cli_version`, `judge_backend`, `judge_model`, `items`, `passed`, `complete`, `gate_pass_rate`, `gate_threshold`, `gate_passed`, `committed_utc`.
- **`answers`**: `answer_id` (`run_id:target:access_level:repeat:test_id`), `run_slice_id`, `run_id`, `target`, `capture_mode`, `access_level`, `repeat`, `test_id`, `category`, `question_profile`, `prompt`, `expected_response`, `response`, `status`, `passed`, `error`, `citations_count`, `cited_sources_csv`, `source_audit_status`, `failed_checks_csv`.
- **`checks`**: `check_id`, `answer_id`, `run_slice_id`, `run_id`, `target`, `access_level`, `repeat`, `test_id`, `check_name`, `check_layer`, `score`, `threshold`, `result`, `reason`.

## Deploying `EvalScorecard` (Direct Lake on SQL + PBIR Publish)

1. **Bind the Lakehouse SQL analytics endpoint:** In `EvalScorecard.SemanticModel/definition/expressions.tmdl` (or via Power BI semantic model parameters after deployment), replace `"<sql-endpoint-server>"` in `SqlEndpointServer` with your `eval_lh` SQL analytics endpoint hostname (`<id>.datawarehouse.fabric.microsoft.com`) and verify `DatabaseName` matches `"eval_lh"`.
2. **Deploy the Semantic Model first:** Import or publish `EvalScorecard.SemanticModel` into your reviewer-only Fabric workspace, bind its cloud/SSO connection if prompted, and frame/refresh the model once `runs`, `answers`, `checks`, and `expected` exist in `eval_lh`. Record the deployed `<semantic-model-id>`.
3. **Swap `byPath` to `byConnection` for Fabric REST API publish:** In Git and Power BI Desktop, `EvalScorecard.Report/definition.pbir` uses `"byPath": { "path": "../EvalScorecard.SemanticModel" }` so the PBIP project opens locally. When publishing `EvalScorecard.Report` through the Fabric REST API (`POST /v1/workspaces/{workspaceId}/reports`), replace `datasetReference` in the upload payload copy (do **not** commit your workspace GUID back to Git!) with:

   ```json
   {
     "$schema": "https://developer.microsoft.com/json-schemas/fabric/item/report/definitionProperties/2.0.0/schema.json",
     "version": "4.0",
     "datasetReference": {
       "byConnection": {
         "connectionString": "semanticmodelid=<deployed-semantic-model-id>"
       }
     }
   }
   ```

4. **Bind notebook and pipeline placeholders:** Replace `<workspace-id>`, `<eval-lh-id>`, `<nb-load-results-id>`, and `<nb-after-run-id>` in your workspace deployment copy (or via Fabric Git integration / deployment pipelines) before triggering `pl_load_results`.
