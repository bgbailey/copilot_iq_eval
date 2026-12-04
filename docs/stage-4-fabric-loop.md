# Stage 4 — The Microsoft Fabric Orchestration Loop

Stage 4 wraps the workstation evaluation run in **Microsoft Fabric**: one Lakehouse (`eval_lh`), two notebooks (`nb_build_datasets` and `nb_after_run`), one Data Pipeline (`pl_eval_after_run`), an optional Workspace Monitoring DAX trace, and a **GA Microsoft Fabric Apps (Rayfin)** scorecard with reviewer write-back.

![Evaluate a Copilot agent with Work IQ Dev Tools, orchestrated in Microsoft Fabric](architecture/architecture.png)

> **Why the agent run stays on the workstation:** The Evaluations CLI authenticates each least-privileged test account through the operating system's auth broker, so `wiqd agent eval` runs on a signed-in Windows workstation while Fabric automates ground-truth generation, Delta storage, statistics, paired comparisons, and human review.

## 1. One Lakehouse (`eval_lh`) for the Entire Loop

Every artifact in Stage 4 lives inside `eval_lh` — no separate custom Eventhouse store or multi-hop shortcut sync is required:

| Location in `eval_lh` | Purpose |
|---|---|
| `Files/golden/golden_questions.csv` | Source golden questions, truth DAX per access level, tolerances, and forbidden guardrails. |
| `Files/datasets/<build_id>/` + `manifest.json` | Immutable snapshot of schema-v1 (`1.11.0`) JSON test sets generated from `Contoso Sales`. |
| `Files/datasets/latest/` | Atomically promoted copy of the latest validated build pulled by `notebooks/run_eval.ipynb`. |
| `Files/runs/<run_id>/` | Raw CLI JSON outputs (`<access_level>-r<k>.json`) plus `run_manifest.json` pushed from the workstation. |
| Tables: `eval_expected`, `eval_runs`, `eval_items`, `eval_scores` | Queryable Delta tables exposed automatically through the Lakehouse SQL analytics endpoint (full column list in [Reference](reference.md)). |

## 2. Build Ground-Truth Datasets from the Semantic Model (`nb_build_datasets`)

Instead of hand-editing expected figures across JSON files, `nb_build_datasets` generates datasets directly from `Contoso Sales`:

1. Uploads or reads `Files/golden/golden_questions.csv` in `eval_lh`.
2. Runs each row's `truth_dax` against `Contoso Sales` (using `model_workspace` to target the separate model workspace) with Semantic Link (`sempy.fabric.evaluate_dax`) as the workspace owner. Each row's DAX explicitly applies its access level's filter (for example, `'Region'[Region] = "EMEA"` for `emea`) so expected values match what the least-privileged account sees under RLS.
3. **Validates every result before promotion:** checks that every truth query returned a valid non-null value and that every emitted item conforms to Evaluations CLI schema `1.11.0` (`extensions["com.contoso.eval"]` + `tags`, no forbidden top-level keys). If any query fails, the build aborts without touching `latest/`.
4. Writes `Files/datasets/<build_id>/prompts.<access_level>.json` and `manifest.json`, atomically updates `Files/datasets/latest/`, and appends the build's ground truth to Delta table `eval_expected`.

Run `nb_build_datasets` on demand whenever data refreshes or questions change, or schedule it with Fabric CLI:

```powershell
fab job run "Contoso Eval.Workspace/nb_build_datasets.Notebook"
# Optional recurring schedule
fab job run-sch "Contoso Eval.Workspace/nb_build_datasets.Notebook"
```

## 3. Connect the Workstation Notebook (`notebooks/run_eval.ipynb`) to Fabric

`notebooks/run_eval.ipynb` uses the Fabric CLI (`fab cp` and `fab job run`) before and after calling `wiqd agent eval`:

```powershell
# 1. Pull the latest validated datasets from eval_lh before running
fab cp "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/datasets/latest/prompts.full_access.json" evals/prompts.full_access.json
fab cp "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/datasets/latest/prompts.emea.json" evals/prompts.emea.json

# 2. Run wiqd agent eval across each (access_level, repeat) and write .evals/<run_id>/run_manifest.json
#    (executed inside the notebook loop via wiqd agent eval --account <upn>)

# 3. Push every JSON result file and run_manifest.json to OneLake
fab cp .evals/run-001/full_access-r1.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/full_access-r1.json"
fab cp .evals/run-001/emea-r1.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/emea-r1.json"
fab cp .evals/run-001/run_manifest.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/run_manifest.json"

# 4. Trigger the post-run Data Pipeline for this run_id
fab job run "Contoso Eval.Workspace/pl_eval_after_run.DataPipeline" -P run_id:string=run-001
```

## 4. Load, Validate, and Compare Runs (`pl_eval_after_run` → `nb_after_run`)

`pl_eval_after_run` executes `nb_after_run` with parameter `run_id` (and can optionally send a Teams or Outlook summary notification). Inside `nb_after_run`, five safeguards keep metrics trustworthy:

1. **Manifest completeness check:** compares the JSON files and item counts under `Files/runs/<run_id>/` against `run_manifest.json`. Missing repeats or truncated files flag the run as incomplete.
2. **Raw status preservation:** records each item's exact CLI status (`pass`, `fail`, `partial`, or `error`) into `eval_items` and individual grader scores/reasons into `eval_scores` without coercing `error` or `partial` items.
3. **Idempotent Delta writes (`replaceWhere`):** validates `run_id` and writes `eval_runs`, `eval_items`, and `eval_scores` using run-scoped Delta `replaceWhere`, so re-running `nb_after_run` for the same `run_id` cleanly replaces that run's rows without duplicates.
4. **Completeness-gated reliability and comparison metrics:**
   - Pass rate and **Wilson 95% confidence interval** per access level and evaluator.
   - **`pass^3`** per question (whether all 3 repeats passed) — **blocked** on incomplete runs.
   - Paired comparison against a baseline `run_id` (per-question flips and exact **McNemar p-value**) — **blocked** whenever either run is incomplete.
5. **SQL analytics endpoint refresh:** refreshes `eval_lh`'s SQL analytics endpoint metadata after committing the Delta tables so the scorecard displays fresh runs immediately.

## 5. Optional Engine-Level DAX Trace (`kql/dax_by_test_account.kql`)

If **Fabric Workspace Monitoring** is enabled on your workspace and you want engine-level evidence of which user identity and semantic model executed each query:

1. Re-run the target dataset with `--concurrency 1` so prompts execute sequentially in non-overlapping time windows.
2. Run the optional trace cell in `nb_after_run` (or query your workspace monitoring Eventhouse directly using [`kql/dax_by_test_account.kql`](../kql/dax_by_test_account.kql)).
3. Confirm `SemanticModelLogs` attributes each DAX execution to `tester.full@contoso.com` or `tester.emea@contoso.com` on `Contoso Sales` (and not on any decoy model). Allow 30–180 seconds for monitoring log ingestion.

## 6. Deploy the GA Fabric Apps (Rayfin) Scorecard (`app/`)

The scorecard under [`app/`](../app/) ([`app/README.md`](../app/README.md), [`app/rayfin/rayfin.yml`](../app/rayfin/rayfin.yml)) is a standard **Microsoft Fabric Apps (`@microsoft/rayfin`)** project reading `eval_lh` via its SQL analytics endpoint:

| View | What It Shows | Backing Store |
|---|---|---|
| **Runs** | Multi-run pass-rate trend, Wilson 95% confidence intervals, `pass^3`, and paired baseline diffs (blocked if incomplete). | `eval_lh` SQL analytics endpoint (`eval_runs`, `eval_items`) |
| **Questions** | Agent response side-by-side with `expected_response`, code checks, LLM scores, grader reasons, plus optional **Verify Truth DAX Live** via the delegated `sales` semantic model connector. | `eval_lh` SQL analytics endpoint (`eval_items`, `eval_scores`, `eval_expected`) + delegated `sales` connector |
| **Review** | Human reviewer sign-off verdicts (`approved`, `needs_model_fix`, `investigating`) and freeform notes (`ReviewNote`). | App-managed MSSQL database (`services.data.enabled: true`) |

- **Reviewer-only workspace isolation:** Because `evals` uses `auth.type: application` to compare `full_access` and `emea` results side by side, deploy `eval_lh` and the Rayfin scorecard in a **reviewer-only workspace** — never grant restricted test accounts (`tester.emea@contoso.com`) access to the reviewer workspace or scorecard app.
- **Backend functions note:** `app/rayfin/rayfin.yml` keeps `services.functions.enabled: false` when `@microsoft/rayfin-cli` functions package pins are unavailable. Trigger dataset builds directly in Fabric via `fab job run` (above) rather than from a Functions endpoint.
- **Build and deploy:** preview locally with Rayfin Local (`npm --prefix app run dev` using the built-in synthetic Contoso sample), verify the TypeScript build (`npm --prefix app run build`), and publish to your workspace with `npx rayfin up`.

## 7. Workspace-Safe `fabric/` Definitions and Cleanup Hygiene

Sanitized definitions of the four M6 Fabric items (`eval_lh`, `nb_build_datasets`, `nb_after_run`, `pl_eval_after_run`) live under [`fabric/`](../fabric/).

- **Populated workspace warning:** Fabric Git integration synchronizes an entire workspace. If your demo workspace already contains other models, notebooks, or apps, export and deploy **only the four allowlisted M6 items** (for example via `fab import` / `fab export` or targeted REST/CLI item deployment) rather than running an unscoped initial workspace Git sync.
- **Workspace preservation:** Never delete the Fabric workspace or wipe its contents during demo teardown. Pause the idle F-SKU capacity under your bounded lease when finished.

**Previous:** [Stage 3 — LLM Judges](stage-3-llm-judges.md) · **Next:** [Stage 5 — Improve and Compare](stage-5-improve-and-compare.md)
