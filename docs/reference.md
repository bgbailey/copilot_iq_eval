# Reference

Concise technical reference for the core evaluation path and the upgrade map from earlier milestones. Exact tested tool versions and the `V1`–`V5` verification matrix live in [Tested with](tested-with.md).

![The approach](architecture/approach.png)

## 1. Repository map

| Path | Purpose |
|---|---|
| `quickstart/` | 3-step plain-English walkthrough (`1-setup.md`, `2-run.md`, `3-review-and-improve.md`). |
| `agent/basic/` | Default declarative agent (Agent Builder or native `Fabric` capability + SharePoint scoping; routing only). |
| `agent/advanced/` | Optional pro-code Fabric IQ MCP server declarative agent package. |
| `evals/` | 15 golden questions (`Q01`–`Q15` × 2 roles = 30 rows) in `golden_questions.csv` plus schema v2 JSON datasets for `agent` and `chat`. |
| `custom-evaluators/` | Code checks (`numeric_match`, `forbidden_terms`, `required_terms`) and Prompty rubric (`answer_completeness`). Directory name is hardcoded by `runevals`. |
| `notebooks/run_eval.ipynb` | Workstation runner automating `TARGETS = ["chat", "agent"]`, repeats, `run_manifest.json` (manifest v2), and 4-decision `gate.json` (with permission-leak veto). |
| `fabric/` | Core Fabric items: `eval_lh` Lakehouse, `nb_build_datasets`, `nb_load_results`, `pl_load_results`, and 1-page Direct Lake `EvalScorecard`. |
| `scripts/` | Zero-tenant Q12 replay (`show_q12.py`), workstation pre-flight (`preflight.ps1`), repo validator (`validate_repo.py`), and pinned schema v2 JSON Schema. |
| `tests/` | Executable stdlib contract regressions (`test_eval_contract.py`) run in CI via `python -m unittest discover -s tests`. |
| `samples/` | Contoso seed and SharePoint document generators (`samples/contoso/`) plus scrubbed fixtures tagged with `capture_mode`. |
| `deep-dives/` | Optional modules: DAX call-graph tracing, zero-copy combined telemetry (`combined-telemetry/`), statistics, judge calibration, 3-tab Rayfin `reviewer-app/`, data-agent evaluation, and production monitoring ([index](../deep-dives/README.md)). |
| `docs/` | `tested-with.md`, `release-checklist.md`, `reference.md`, `plans/combined-telemetry.md`, and the architecture diagrams (`architecture/approach.png`, `architecture/one-run.png`, `architecture/combined-telemetry.png`, `architecture/correlation-model.png`). |

## 2. Core CLI commands

### Install and pre-flight

```powershell
# Install the Evaluations CLI v2 preview (replaces global runevals)
npm install -g @microsoft/m365-copilot-eval@preview
runevals accept-eula
runevals --version

# Verify workstation readiness (Windows PowerShell 7)
pwsh -File scripts/preflight.ps1

# Run local repo validation checks (schema v2, evaluators, docs, hygiene)
python scripts/validate_repo.py
```

### Seed generators

```powershell
python samples/contoso/seed_contoso.py --verify
python samples/contoso/seed_contoso.py --out-dir build/contoso-lakehouse-seed
python samples/contoso/build_sharepoint_docs.py --out-dir build/contoso-sharepoint-docs
```

### Run evaluations (`runevals`)

```powershell
# Declarative agent — EMEA test user
runevals --env agent --m365-agent-id <your-agent-id> --account tester.emea@contoso.com --judge-backend azure --prompts-file evals/prompts.emea.agent.json --output .evals/run-001/agent-emea-r1.json --concurrency 1

# Copilot Chat — EMEA test user (env/.env.chat has TENANT_ID only; no agent ID)
runevals --env chat --account tester.emea@contoso.com --judge-backend azure --prompts-file evals/prompts.emea.chat.json --output .evals/run-001/chat-emea-r1.json --concurrency 1

# Re-score saved answers offline (zero Copilot credits)
runevals --evaluate-only .evals/run-001/agent-emea-r1.json --judge-backend azure --output .evals/run-001/agent-emea-r1-rescored.json
```

### Fabric CLI (`fab`)

Fabric CLI rejects recursive directory copies on OneLake, so copy each file explicitly (or set `PUBLISH_TO_FABRIC = True` in `notebooks/run_eval.ipynb`):

```powershell
fab auth login
fab cp evals/golden_questions.csv "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/golden/golden_questions.csv"
fab job run "Contoso Eval.Workspace/nb_build_datasets.Notebook"
fab cp .evals/run-001/chat-emea-r1.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/chat-emea-r1.json"
fab cp .evals/run-001/agent-emea-r1.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/agent-emea-r1.json"
fab cp .evals/run-001/run_manifest.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/run_manifest.json"
fab cp .evals/run-001/gate.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/gate.json"
fab job run "Contoso Eval.Workspace/pl_load_results.DataPipeline" -P run_id:string=run-001
```

## 3. Core dataset contract and judge notes

- **Schema v2:** All datasets validate against `schema/v2/eval-document.schema.json`. `SingleTurnEvaluation` sets `additionalProperties: false`, so stable join keys live inside `items[].extensions["com.contoso.eval"]` and grouping labels live in `items[].tags`.
- **15 golden questions (`Q01`–`Q15`):** 14 core questions (Fabric KPIs, model routing, SharePoint canary policy lookup using `variance-desk@contoso.com`, cross-IQ synthesis, and RLS/forecast refusals) plus 1 web-grounding-off control question, across `full_access` and `emea` roles (30 golden rows total).
- **Chat vs. agent datasets:** Chat datasets (`prompts.*.chat.json`) omit `ToolCall*` checks pending live Chat tool-call telemetry (`V1` in [Tested with](tested-with.md)) and score on answers, leaks, citations, and judges.
- **Foundry vs. direct Azure OpenAI judging:** Microsoft Foundry cloud evaluation scores only `Relevance`, `Coherence`, `Groundedness`, and `Similarity`. `LLMRubric` and custom Prompty evaluators (`answer_completeness`) need a direct Azure OpenAI connection or `--judge-backend github-copilot`.
- **Pass/fail gate (`gate.json`):** Because `runevals` v2 has no `--threshold` CLI flag (`V3` in [Tested with](tested-with.md)), `notebooks/run_eval.ipynb` computes the threshold pass/fail gate from results JSON into `gate.json` for Fabric loading.
- **Provenance (`capture_mode`):** Live tenant captures carry `capture_mode = "live_a2a"`; bundled offline fixture replays under `samples/` carry `capture_mode = "synthetic_fixture"`.

## 4. Core Fabric three-table model (`eval_lh`)

Core reporting uses three Delta tables loaded by `pl_load_results` (`nb_load_results`) and visualized in the 1-page Direct Lake `EvalScorecard` report:

| Table | Granularity | Key purpose |
|---|---|---|
| `runs` | One row per `(run_id, target, access_level, repeat)` | Stores front door (`chat` or `agent`), `capture_mode`, `gate.json` status, and `committed_utc` (scorecard filters `committed_utc IS NOT NULL`). |
| `answers` | One row per `(run_id, target, access_level, repeat, test_id)` | Stores prompt, expected answer, actual answer, cited sources, and overall pass/fail verdict. |
| `checks` | One row per individual evaluator check | Stores `numeric_match`, `forbidden_terms`, citation/retrieval checks, and LLM judge scores. |

Optional 5-table trace schemas (`eval_spans`, `SemanticModelLogs` DAX correlation), zero-copy combined telemetry tables (`trace_turns`, `trace_spans`, and commit-last `telemetry_health` loaded by `pl_load_telemetry` / `nb_load_telemetry`), and the 3-tab Rayfin `ReviewNote` app are documented in [Deep dives](../deep-dives/README.md).

## 5. Cost and prompt budget

| Scenario | Prompts | Judge cost |
|---|---:|---|
| Single target full run (`15 questions × 2 users × 3 repeats`) | **90** | Free (code only) or Azure / Foundry judge tokens |
| Both targets full run (`chat` + `agent`) | **180** | Free (code only) or Azure / Foundry judge tokens |
| Offline re-score (`runevals --evaluate-only`) | **0 Copilot credits** | Free (code only); Azure / Foundry judge still bills judge tokens |

## 6. Upgrading from M6/M7 to v1.0

Earlier milestones remain archived read-only at git tags `v0.4-m7` and `v0.3-cfeval`.

| M6/M7 (`v0.4-m7`) | v1.0 Shareable Accelerator |
|---|---|
| Six guides (`docs/stage-0-deploy.md` – `docs/stage-5-improve-and-compare.md`) | Three guides (`quickstart/1-setup.md`, `2-run.md`, `3-review-and-improve.md`) + `deep-dives/README.md` |
| Wrapper CLI plus Evaluations CLI | Single runner: `runevals` (`@microsoft/m365-copilot-eval@preview`) directly for both `--env agent` and `--env chat` |
| Declarative agent only (`agent/appPackage/`) | Dual front doors (Copilot Chat + Declarative Agent); native `agent/basic/` default + `agent/advanced/` MCP variant |
| 14 questions (`Q01`–`Q14`) with policy rules in instructions | 15 questions (`Q01`–`Q15`: canary SharePoint policy + web-off control) with routing-only instructions |
| Five core tables (`eval_expected`, `eval_runs`, `eval_items`, `eval_scores`, `eval_spans`) + 4-tab Rayfin app (`app/`) | Three core tables (`runs`, `answers`, `checks`) + 1-page Direct Lake Power BI `EvalScorecard`; trace layer & 2-tab Rayfin moved to `deep-dives/` |
| `pl_eval_after_run` / `nb_after_run` | `pl_load_results` / `nb_load_results` (core); trace correlation in `deep-dives/` |

## 7. Official Microsoft documentation

- [Microsoft 365 Copilot Evaluations CLI overview](https://learn.microsoft.com/en-us/plugins/evaluations-cli-overview)
- [Evaluators reference](https://learn.microsoft.com/en-us/plugins/evaluations-cli-evaluators)
- [Tool-call evaluators](https://learn.microsoft.com/en-us/plugins/evaluations-cli-tool-call-evaluators)
- [Agent evaluation overview](https://learn.microsoft.com/en-us/plugins/evaluation-overview)
- [Evaluations CLI repository (`microsoft/m365-copilot-eval`)](https://github.com/microsoft/m365-copilot-eval)
- [Fabric IQ in declarative agents](https://learn.microsoft.com/en-us/fabric/iq/connectors/declarative-agent)
- [Prep data for AI in Power BI](https://learn.microsoft.com/en-us/power-bi/create-reports/copilot-prepare-data-ai)
- [Skills for Fabric (`microsoft/skills-for-fabric`)](https://github.com/microsoft/skills-for-fabric)
