# Plan M6 — Rebuild the repo as a Work IQ evaluation demo, orchestrated in Microsoft Fabric

Base commit: `c5c13f2` (M5, 3 Dec 2026). Facts checked against Microsoft documentation on 3 December 2026 (section 14).
This plan replaces the M5 direction. M5 kept `cfeval` as the harness and called the Evaluations CLI from inside it; M6 makes the Microsoft CLI the harness and keeps only what teaches the concept.

> **v1.1 Pre-Implementation Verification Notes (3 December 2026)**
>
> Before implementing M6-02 through M6-09, the real packages and target surfaces were verified directly (`@microsoft/wiqd@1.2.0-alpha.20261125.1`, `@microsoft/m365-copilot-eval@1.18.0` managed by `wiqd`, and npm `latest` `1.19.0`). The following verified adjustments supersede the earlier draft assumptions below:
>
> 1. **Dataset schema & join keys (updates D17):** `wiqd@1.2.0-alpha.20261125.1` pins `@microsoft/m365-copilot-eval@1.18.0` (schema `1.10.0`), while npm `latest` is `1.19.0` (schema `1.11.0`). **Both** enforce `additionalProperties: false` on `SingleTurnEvaluation` and reject top-level `testId` and `category` fields. All M6 datasets therefore emit `"schemaVersion": "1.11.0"` (accepted cleanly with zero `.bak` migration rewrites on both `1.18.0` and `1.19.0`) and place `test_id`, `category`, `access_level`, and `build_id` inside `items[].extensions["com.contoso.eval"]` plus grouping labels in `items[].tags` (echoed verbatim into the results JSON).
> 2. **Custom `.prompty` judge variables (updates M6-05 / D19):** Built-in LLM evaluators (`Relevance`, `Coherence`, `Similarity`, `Groundedness`) run via Microsoft Foundry (`AZURE_AI_PROJECT_ENDPOINT` + `AZURE_AI_MODEL_NAME`) with `--judge-backend azure`. Custom `.prompty` evaluators (`answer_completeness`) additionally require Azure OpenAI connection variables (`AZURE_AI_OPENAI_ENDPOINT`, `AZURE_AI_API_VERSION`, `AZURE_AI_MODEL_NAME`); Foundry project variables alone run built-in evaluators only.
> 3. **Hardened deterministic evaluators (updates M6-04 / D18):** `numeric_match` normalizes signs, currency symbols, commas, `K`/`M`/`B` suffixes, and percentages; `forbidden_terms` checks both case-insensitive `forbidden_terms` and unit/format-normalized `forbidden_values`. Both use the Evaluations CLI error channel (`{"error": ...}`) for `INCONCLUSIVE` outcomes. `forbidden_terms` is documented as an output-level guardrail, not by itself proof of RLS or semantic-model routing.
> 4. **Completeness-gated Fabric analytics & workspace-safe export (updates M6-06 / D23):** `nb_build_datasets` validates every truth DAX result before atomically updating `Files/datasets/latest/` and writes `manifest.json`. `nb_after_run` verifies run completeness against `run_manifest.json`, preserves raw `pass`/`fail`/`partial`/`error` statuses, blocks `pass^3` and McNemar calculations on incomplete runs, writes idempotently with validated run-scoped `replaceWhere`, and refreshes the Lakehouse SQL analytics endpoint. Because Fabric Git integration syncs workspace-wide, populated workspaces export/deploy only the 4 allowlisted M6 items (`eval_lh`, `nb_build_datasets`, `nb_after_run`, `pl_eval_after_run`) under `fabric/` rather than running an unscoped initial workspace Git sync.
> 5. **Rayfin app backend & workstation Node version (updates M6-02 / M6-07 / D24):** `wiqd` requires **Node.js 24.15 or later**. The GA Fabric Apps (`@microsoft/rayfin`) scorecard reads `eval_lh` via its SQL analytics endpoint and stores `ReviewNote` in its managed SQL database (`services.data: true`), keeping `services.functions: false` when `@microsoft/rayfin-cli` functions package pins are unavailable (dataset builds run directly via `fab job run` in Fabric).
> 6. **Workspace preservation & least-privileged RLS:** Never delete Fabric workspaces; control costs with bounded capacity leases and pause idle capacities. RLS does not apply to workspace `Admin`, `Member`, or `Contributor` roles, so test accounts must hold least-privileged `Viewer` / Read-only access.

## 1. The answer in brief

The repo should teach one supported path, end to end:

1. **Deploy** a Contoso semantic model in Fabric, a declarative agent over it in Agent Builder, and a test account per access level.
2. **Run** Work IQ Dev Tools (`wiqd agent eval`), which drives the Microsoft 365 Copilot Evaluations CLI against the deployed agent by its agent ID.
3. **Score** with code checks first (numbers, restricted values), then with LLM judges from a Foundry project.
4. **Orchestrate** in Fabric: a notebook builds the expected answers from the semantic model, results land in a lakehouse, a pipeline loads and compares them, and a Rayfin app (generally available since Ignite 2026) serves trends and reviewer notes.
5. **Improve** the agent or the model and re-run the same datasets.

Everything else in the repo today (the `cfeval` package, the Copilot Chat API target, the MCP control arm, transcript import, the custom Eventhouse store, the custom judge) is archived in a tag and removed from `main`.

| Measure | Today (`c5c13f2`) | After M6 (target) |
|---|---|---|
| Files | 267 | about 50, plus the Rayfin app |
| Python package | `src/cfeval`: 39 modules, 849 KB | none (3 small evaluators, 3 notebooks) |
| Tests, CI, linters | 29 test files (430 KB), 4 workflows, pre-commit | none, per the repo rules in D25 |
| Who runs the agent | `cfeval run --target m365-agent` wrapping `wiqd` | `wiqd agent eval`, called directly or from a notebook |

## 2. Review of the repo at `c5c13f2` against the guidance

### 2.1 Conformance

| Guidance | Repo today | Verdict |
|---|---|---|
| Use Work IQ Dev Tools (`wiqd agent eval`) for deployed declarative agents | Present, but as a subprocess inside `cfeval run --target m365-agent` (`m365_agent.py`, 2,148 lines). The how-to calls the integrated route "Option 1 (Recommended)" | Partly. The supported tool is hidden behind a custom harness |
| Target the agent by ID (`--agent-id`, `M365_TITLE_ID` / `M365_AGENT_ID`) | Yes (`CFEVAL_M365_AGENT_ID`) | Meets |
| JSON dataset of prompts and expected responses | Generated by `cfeval golden export` from golden schema v2 YAML | Partly. Works, but the dataset is a build artefact of a custom schema rather than the thing users author |
| Score with the CLI evaluators; HTML, JSON or CSV results | Default evaluators replaced by `Citations` plus `cfeval_deterministic` (a 2,510-line scorer bundle); results re-imported into `cfeval` for its own verdicts and report | Divergent. The CLI scorecard is sidelined |
| LLM evaluators (Relevance, Coherence, Similarity, Groundedness) through a Foundry judge | Not used. LLM judging lives in the repo's own Layer 5 judge (`--option foundry`, Cohen's kappa calibration) | Gap. No stage shows LLM evals with the framework |
| CI gate with `--threshold` and `--json` | Replaced by `cfeval gate` (McNemar, JUnit) | Divergent |
| Deployed agent required; plugin evaluation is a different thing | Respected | Meets |
| Credits and metered billing | Documented with a prompt budget (`cases × repeats × access levels`) | Meets |
| Tool-call evaluators are CLI v2 preview | v1 pinned | Meets |
| Evaluate the agent, not "Microsoft IQ" | README still positions the repo as a harness for Copilot Chat, Fabric IQ models, Work IQ grounding, Fabric IQ MCP and transcripts | Gap. Scope is broader than the agent |

### 2.2 Problems found in the M5 change set

1. **Reads and decrypts the Evaluations CLI's private token cache.** `_unprotect_dpapi_bytes`, `_decode_msal_cache_json` and `verify_evals_cli_account` open `~/.m365-copilot-agent-evals/token_cache.bin` to check the signed-in account. That is an undocumented internal of another tool, it handles tokens, and it will break when the CLI changes. `--account` already selects the cached account. Remove it.
2. **Unverified version pins.** The code pinned `@microsoft/m365-copilot-eval@1.19.0` and dataset `schemaVersion` `1.11.0`. Direct verification in v1.1 confirmed `wiqd@1.2.0-alpha.20261125.1` pins `@microsoft/m365-copilot-eval@1.18.0` (schema `1.10.0`), npm `latest` is `1.19.0` (schema `1.11.0`), and `"schemaVersion": "1.11.0"` runs cleanly without `.bak` rewrites on both `1.18.0` and `1.19.0`.
3. **Invalid command in the docs.** `wiqd agent monitor --agent-id …` — the command has no `--agent-id` option; it takes `--path` and `--env` and asks the Insights Agent.
4. **The demo still starts with the Copilot Chat API.** Stage 1 ("Crawl") and a quickstart use `/beta/copilot/conversations`, which cannot select an agent.
5. **The repo's own rules keep adding weight.** The M5 plan asked for no new test files, but rule 4 of `.github/copilot-instructions.md` (tests for changes) won: the commit added a 2,449-line test file and 248 lines across four existing tests, 2,697 lines in all. M6-00 changes the rules first.
6. **Three stores and a sync step.** Runs go to JSONL, then Eventhouse, then OneLake shortcuts, then the SQL analytics endpoint (`cfeval sync-sql`), before the app can read them.

### 2.3 Corrections to the pasted guidance

| Guidance says | Correction |
|---|---|
| Groundedness measures "support from retrieved evidence" | Work IQ Dev Tools notes that the current runners pass `expected_response` as the Groundedness evidence, not the item's `context` and not what the agent retrieved. Put verified facts in `expected_response` |
| LLM evaluation requires a Foundry project | LLM evaluators need a judge, not necessarily Foundry. `wiqd agent eval` defaults to a GitHub Copilot judge; the Azure route uses Azure OpenAI (GPT-4.x) or a Foundry project (GPT-5.x), and custom `.prompty` evaluators need the Azure OpenAI connection variables (`AZURE_AI_OPENAI_ENDPOINT`, `AZURE_AI_API_VERSION`, `AZURE_AI_MODEL_NAME`). Recommend Foundry with a GPT-5 series model in the customer's Azure for built-in evaluators; use the GitHub Copilot judge only for Stage 1 trials with Contoso data |
| Agent Builder agents may need to be recreated in the developer lifecycle | Not for evaluation. `wiqd agent eval` needs only a prompts file and the agent's title ID (the `T_…` value at the end of its Share link); no Agents Toolkit project or `m365agents.yml` is required. `init` and `provision` apply only to Toolkit projects |
| Missing | Tenant admin approval for the WORKIQ client app; EULA acceptance; sign-in through the OS broker (Learn: Windows; the npm README also lists macOS and Linux brokers); code-only custom evaluators; `--evaluate-only` to re-score saved responses without signing in; `tags` and `extensions` carried through to results (`SingleTurnEvaluation` rejects top-level `testId` and `category` under `additionalProperties: false`); the LLM rubric evaluator is not available yet |

The Ignite 2026 session deck "The evaluation loop for Microsoft IQ" was not available for this review. The loop in this plan follows Microsoft Learn's agent evaluation guidance: run evaluations, analyse results, improve the agent, repeat. Re-check the terminology against that session when it is available.

## 3. Keep, change, retire

| Area | Decision | Why | Where it goes |
|---|---|---|---|
| Per-access-level test accounts and expected values | Keep | Proves RLS through the agent (with least-privileged `Viewer` accounts); matches the CLI's `--account` | Stage 2 |
| Deterministic numeric checks | Keep, shrink | A compact code-only evaluator handles signed, scaled, and percentage numbers; no 2,510-line bundle | `custom-evaluators/numeric_match` |
| Restricted-value (decoy) checks | Keep, shrink | Output-level guardrail checking both case-insensitive `forbidden_terms` and normalized `forbidden_values` | `custom-evaluators/forbidden_terms` |
| `INCONCLUSIVE` via the CLI error channel | Keep | Matches the CLI contract (`{"error": …}`) | Both evaluators |
| Contoso data, decoy model, Prep for AI story | Keep | Drives Stages 0 and 5 | `samples/contoso/`, Stage 5 |
| Golden questions with reference DAX | Keep, convert | One CSV with the truth DAX per access level; Fabric turns it into datasets | `evals/golden_questions.csv` |
| Workspace monitoring DAX evidence | Keep, optional | Shows which model and DAX the agent ran, per test account (`--concurrency 1`) | One KQL file, one notebook cell |
| Rayfin scorecard and `ReviewNote` | Keep, rebuild simply | GA now; adds reviewer write-back that a report cannot | `app/` |
| Credits budgeting (`cases × repeats × access levels`) | Keep | Cost control | `docs/reference.md` |
| `cfeval` package (CLI, pipeline, targets, scorers, stats, report, mock, auth, trace) | Retire | The Evaluations CLI is the harness; Fabric notebooks do the analysis in a few cells | Archive tag |
| `m365-agent` target and the token-cache audit | Retire | Wraps the supported tool and reads its private cache | Archive tag |
| Copilot Chat API target (`copilot-chat`) and its quickstart | Retire | Cannot select an agent. If a Copilot Chat baseline is ever needed, the CLI v2 preview evaluates Copilot itself (`runevals --target m365-copilot`) | Archive tag |
| Work IQ Chat REST tracking | Retire | Not used by the supported path | Archive tag |
| Fabric IQ MCP control arm, Fabric data agent target | Retire | Different surfaces; not the declarative agent | Archive tag |
| Transcript import | Replace | Use `runevals --evaluate-only` on saved responses | Stage 3 note |
| Custom judge and calibration corpus | Retire | Use the CLI's LLM evaluators and a `.prompty` rubric; reviewers spot-check in the app | Archive tag |
| Eventhouse telemetry store, KQL setup, OTel spans, `sync-sql` | Retire | One lakehouse is enough for batch evaluation | Archive tag |
| Tests, CI, CodeQL, release, Dependabot, pre-commit, Makefile, devcontainer | Retire | Teaching repo rules (D25) | Archive tag |
| `docs/PLAN.md`, `docs/APPROACH_REVIEW.md`, M5 plan, ADRs 0001–0004 | Retire | Superseded by this plan | Archive tag |

## 4. Target architecture

![Evaluate a Copilot agent with Work IQ Dev Tools, orchestrated in Microsoft Fabric](architecture/architecture.png)

![The demo in six stages](architecture/demo-stages.png)

![One evaluation cycle, step by step](architecture/evaluation-loop.png)

The run itself happens on a signed-in workstation: the CLI signs in through the operating system's broker as a real test account, so it does not run inside a Fabric notebook today. Fabric orchestrates everything around the run. If the CLI later supports unattended sign-in for test accounts, the run step can move into Fabric without changing the rest.

| Step | Where | What happens |
|---|---|---|
| 1 | Fabric | `nb_build_datasets` runs the truth DAX for each question and access level with semantic link, validates all results, and atomically writes `prompts.<access>.json` + `manifest.json` to `Files/datasets/<build_id>/` and `latest/` |
| 2 | Workstation | `run_eval.ipynb` pulls the datasets with `fab cp` |
| 3–6 | Workstation, Microsoft 365, Azure | One `wiqd agent eval` per test account (`--account`) and repeat; the agent queries the model as that user; code checks run locally; LLM evaluators call the Foundry judge |
| 7 | Workstation | The notebook pushes the JSON results and `run_manifest.json` with `fab cp` and starts the pipeline with `fab job run` |
| 8 | Fabric | `pl_eval_after_run` runs `nb_after_run`: completeness validation, idempotent `replaceWhere` Delta writes, pass rates, comparison with the baseline, SQL analytics endpoint refresh, optional DAX trace |
| 9 | Fabric | The Rayfin app reads the tables through the SQL analytics endpoint; reviewers save verdicts and notes |

## 5. Demo stages

| Stage | Runs on | You run | You get |
|---|---|---|---|
| 0 Deploy | Fabric, Microsoft 365 admin, workstation | Contoso model with two RLS roles, Agent Builder agent, two least-privileged `Viewer` test accounts, credits, consent, tools | Agent ID, signed-in test accounts |
| 1 First evaluation | Workstation | `wiqd agent eval` on `evals/starter.json` (default Relevance and Coherence) | The CLI's HTML scorecard |
| 2 Correct answers | Workstation, local notebook | Datasets per access level with `numeric_match` and `forbidden_terms`, three repeats | Pass rate per access level, no judge cost |
| 3 LLM judges | Workstation, Azure | Foundry judge, Similarity, Groundedness, `.prompty` rubric (Azure OpenAI vars), `--threshold 0.85` | Quality scores beside correctness |
| 4 Fabric loop | Fabric, workstation | Datasets built from the model, results to OneLake, pipeline to tables, Rayfin scorecard | History, comparison, review notes |
| 5 Improve and compare | Fabric, Agent Builder | Prep the model for AI or change the instructions, re-run, compare | Evidence that a change helped |

## 6. Decisions (defaults the coding agent assumes)

| ID | Topic | Decision |
|---|---|---|
| D14 | Harness | `wiqd agent eval` is the primary command. Standalone `runevals` is documented as the alternative. No Python wrapper, target class or subprocess library around either |
| D15 | Agent | Built in Agent Builder over the Contoso semantic model and shared with the test accounts. Agent ID from the Share link. Instructions kept in `agent/instructions.md` so changes are versioned |
| D16 | Access levels | Two least-privileged (`Viewer`) test accounts: `full_access` and `emea`. A third (`no_access`) is optional for refusal cases. Each access level's expected value comes from truth DAX that applies the same filter as its role (for example, EMEA only), run by `nb_build_datasets` as the workspace owner |
| D17 | Dataset schema *(updated in v1.1)* | `schemaVersion` `"1.11.0"` — verified clean with zero `.bak` migration rewrites on both `@microsoft/m365-copilot-eval@1.18.0` (pinned by `wiqd@1.2.0-alpha.20261125.1`) and npm `latest` (`1.19.0`). Because `SingleTurnEvaluation` enforces `additionalProperties: false`, top-level `testId` and `category` are rejected; stable join keys (`test_id`, `category`, `access_level`, `build_id`) live in `items[].extensions["com.contoso.eval"]` and grouping labels live in `items[].tags` |
| D18 | Correctness | Code-only evaluators `numeric_match` (signed/scaled/percentage numeric tolerance) and `forbidden_terms` (case-insensitive terms + normalized `forbidden_values`). Stage 2 uses `evaluators_mode: "replace"`, so no judge runs. Both return `{"error": ...}` for `INCONCLUSIVE` |
| D19 | LLM judges *(clarified in v1.1)* | Foundry project (`AZURE_AI_PROJECT_ENDPOINT` + `AZURE_AI_MODEL_NAME`) with a GPT-5 series deployment and `--judge-backend azure` for built-in evaluators; custom `.prompty` evaluators (`answer_completeness`) require Azure OpenAI connection vars (`AZURE_AI_OPENAI_ENDPOINT`, `AZURE_AI_API_VERSION`, `AZURE_AI_MODEL_NAME`). The GitHub Copilot judge is shown only for Stage 1 trials on Contoso data |
| D20 | Repeats and gates | Three repeats per access level for comparisons, one for smoke runs. `--threshold 0.85` gates a run by passed items over total items (preserving raw `pass`/`fail`/`partial`/`error` statuses); `pass^3`, Wilson 95% intervals, and paired McNemar are computed in Fabric only on manifest-complete runs |
| D21 | Concurrency | CLI default (5) for speed. `--concurrency 1` only when the optional DAX trace needs clean time windows |
| D22 | Store | One lakehouse (`eval_lh`): Files for golden questions, versioned datasets (`<build_id>/` + `manifest.json` + atomic `latest/`), and runs (`<run_id>/` + `run_manifest.json`); four Delta tables written idempotently via validated run-scoped `replaceWhere` plus SQL analytics endpoint refresh. No custom Eventhouse |
| D23 | Orchestration | Workstation pushes with the Fabric CLI (`fab cp`, `fab job run`); one pipeline after each run; dataset build on demand or on a schedule (`fab job run-sch`). Sanitized definitions of the 4 M6 items live under `fabric/`; on populated workspaces, export/deploy only allowlisted items rather than running an unscoped initial workspace Git sync. Never delete Fabric workspaces; pause idle capacities under bounded leases |
| D24 | Scorecard | Rayfin app reading the lakehouse SQL analytics endpoint (`Runs`, `Questions`, `Review`); `ReviewNote` in the app's managed SQL database (`services.data: true`); `services.functions: false` when `@microsoft/rayfin-cli` functions package pins are unavailable (dataset builds run via `fab job run`); Rayfin Local for offline preview; `rayfin up` to deploy |
| D25 | Repo rules | No tests, CI, linters or packages. Contoso names, "demo tenant", no internal names. Never read the CLI's token cache. Every doc page carries a diagram with official product icons. README in solution-accelerator format without a quickstart section or documentation map |
| D26 | Archive | Tag `v0.3-cfeval` on `c5c13f2` before deleting anything. Old files stay reachable with `git show v0.3-cfeval:<path>` |
| D27 | Fabric skills | Build the Fabric pieces with the latest `microsoft/skills-for-fabric` (v0.3.23 on 3 Dec 2026): `semantic-model-authoring` with the `powerbi-modeling-mcp` server for the Contoso model, its roles and Prep data for AI; `spark-cli` for the notebooks; `git-integration-operations-cli` for the `fabric/` folder; `eventhouse-cli` for the optional monitoring query; `e2e-fabric-cost-estimation` to size the capacity |

## 7. Target repository layout

```text
README.md                         solution-accelerator format
LICENSE  SECURITY.md  SUPPORT.md  CODE_OF_CONDUCT.md  CONTRIBUTING.md  TRANSPARENCY_FAQ.md
.github/copilot-instructions.md   repo rules (D25)
AGENTS.md
agent/instructions.md             the agent's instructions, versioned
env/.env.dev.example              M365_TITLE_ID, TENANT_ID, Foundry & Azure OpenAI settings
evals/
  starter.json                    Stage 1, five questions (schemaVersion 1.11.0)
  golden_questions.csv            source questions, truth DAX per access level, checks
  prompts.full_access.json        Stage 2, generated once by nb_build_datasets
  prompts.emea.json
  prompts.judged.json             Stage 3
custom-evaluators/
  numeric_match/numeric_match.py
  forbidden_terms/forbidden_terms.py
  answer_completeness/answer_completeness.py
  answer_completeness/answer_completeness.prompty
notebooks/run_eval.ipynb          workstation: pull, run, summarise, push, trigger
fabric/                           sanitized Fabric definitions (eval_lh, 2 notebooks, 1 pipeline)
kql/dax_by_test_account.kql       optional trace
samples/contoso/                  tables and seed script for the semantic model
samples/results.sample.json       scrubbed sample CLI results
app/                              Rayfin scorecard and review
docs/
  architecture/                   architecture, demo-stages, evaluation-loop (.png, .drawio)
  stage-0-deploy.md
  stage-1-first-evaluation.md
  stage-2-correct-answers.md
  stage-3-llm-judges.md
  stage-4-fabric-loop.md
  stage-5-improve-and-compare.md
  reference.md                    commands, dataset fields, tables, costs, limits, sources
  PLAN-M6-work-iq-demo.md         this plan
```

## 8. Work items

Each item is one pull request. Paste section 13 at the top of every issue.

### M6-00 · Archive, rules and a clean base

- Tag `v0.3-cfeval` on `c5c13f2`.
- Rewrite `.github/copilot-instructions.md` and `AGENTS.md` with D25, D14 and D27. Delete `.github/instructions/`.
- Delete `src/`, `tests/`, `tools/`, `kql/`, `schemas/`, `config/`, `data/`, `notebooks/`, `samples/work-iq/`, `samples/m365-copilot-eval/`, `samples/contoso/transcript_sample.jsonl`, `docs/` (except new architecture files), `.github/workflows/`, `.github/dependabot.yml`, `.pre-commit-config.yaml`, `Makefile`, `.devcontainer/`, `pyproject.toml`, `requirements.txt`. Trim `CHANGELOG.md` to an M6 entry; history stays in the tag.
- Add `docs/architecture/` (three diagrams) and this plan. Replace `README.md` with a short page: purpose, the architecture image, "being rebuilt in M6", link to the archive tag.
- **Done when:** the tag exists, no workflow files remain, and outside `app/` only the files in section 7 (or their placeholders) remain.

### M6-01 · Prove the path in the demo tenant (manual, no code)

- Create the Agent Builder agent over the Contoso model, two least-privileged (`Viewer`) test accounts with RLS roles, usage-based billing for Copilot credits and Work IQ admin consent.
- From PowerShell: `wiqd doctor`, accept the EULA, sign in once per test account, run `evals/starter.json` for each account.
- Record the answers to section 11 in `docs/reference.md` ("Verified in the demo tenant") and save a scrubbed results file as `samples/results.sample.json`.
- **Done when:** both accounts produce a scorecard and every question in section 11 is answered or marked open.

### M6-02 · Stage 0: deploy

- `docs/stage-0-deploy.md`: Fabric workspace and capacity (never delete workspaces); lakehouse `eval_lh`; Contoso Sales model from `samples/contoso/` with roles `FullAccess` (`AllRegions`) and `EMEA` (`RegionScope`); least-privileged `Viewer` account rule; optional uncertified decoy model; Agent Builder agent with `agent/instructions.md`; sharing; title ID; test accounts; credits with a spending policy; admin consent; workstation installs (Node.js 24.15 or later, Work IQ Dev Tools, `wiqd doctor`, GitHub CLI with `gh auth login --hostname github.com` if the GitHub Copilot judge is used, Python, `pip install ms-fabric-cli jupyter pandas`, `fab auth login`).
- `env/.env.dev.example`, `agent/instructions.md`.
- **Done when:** a new demo tenant following the page ends with `wiqd doctor` clean and the agent answering for both accounts.

### M6-03 · Stage 1: first evaluation

- `evals/starter.json`: five questions, `schemaVersion` `"1.11.0"` per D17 (v1.1), default evaluators.
- `docs/stage-1-first-evaluation.md`: the `wiqd` command with the default judge and with `--judge-backend azure`; the `runevals` alternative; exit codes; how to read the scorecard; credits per run; developer mode (`-developer on`) debugging tip.
- **Done when:** one HTML scorecard per account, with clear walkthrough guidance in the page.

### M6-04 · Stage 2: correct answers per access level, wrapped in a notebook

- `custom-evaluators/numeric_match/` and `forbidden_terms/`: hardened code-only evaluators (signed/scaled/percentage tolerance; case-insensitive `forbidden_terms` plus normalized `forbidden_values`; `INCONCLUSIVE` via `{"error": ...}`).
- `evals/golden_questions.csv`: about 20 questions converted from `contoso-smoke.yaml` in the archive. Columns: `test_id, category, model, question, access_level, truth_dax, expected_value, unit, rel_tol, abs_tol, forbidden_terms, forbidden_values, expected_response, notes`.
- `evals/prompts.full_access.json`, `evals/prompts.emea.json` (generated once by `nb_build_datasets` and committed).
- `notebooks/run_eval.ipynb` (runs on the workstation): parameters; `wiqd doctor`; loop over access levels and repeats calling `wiqd agent eval … --account <upn> -o .evals/<run_id>/<access>-r<k>.json`; writes `run_manifest.json`; loads the JSON into a pandas summary.
- **Done when:** three repeats for two accounts give six JSON files and a summary table; the EMEA account never shows a restricted figure.

### M6-05 · Stage 3: LLM judges

- Foundry project with a GPT-5 series deployment; Azure AI Developer / Foundry User role; `az login`; `AZURE_AI_PROJECT_ENDPOINT` and `AZURE_AI_MODEL_NAME` in `env/.env.dev.user` (plus `AZURE_AI_OPENAI_ENDPOINT` and `AZURE_AI_API_VERSION` when running custom `.prompty` evaluators).
- `evals/prompts.judged.json`: default Relevance and Coherence; Similarity on every item; Groundedness on items whose `expected_response` holds the verified facts; `numeric_match` kept with `evaluators_mode: "extend"`.
- `custom-evaluators/answer_completeness/` (`.prompty` and `.py`): states the measure, the period and the scope, and gives a number; threshold 4.
- `docs/stage-3-llm-judges.md`: `--judge-backend azure`, `--threshold 0.85` (passed items over total items), repeats, what each evaluator does and does not prove, Azure OpenAI `.prompty` caveat, and `runevals --evaluate-only` to re-score saved answers with a new judge.
- **Done when:** the scorecard shows LLM scores beside `numeric_match`, and the exit code follows the threshold.

### M6-06 · Stage 4: the Fabric loop

- `nb_build_datasets`: read `Files/golden/golden_questions.csv`; run each truth DAX with `sempy.fabric.evaluate_dax`; validate every result before atomically updating `Files/datasets/latest/`; write `eval_expected` and `Files/datasets/<build_id>/` + `manifest.json`.
- `nb_after_run` (parameter `run_id`): read `Files/runs/<run_id>/*.json` and `run_manifest.json`; validate completeness; preserve raw `pass`/`fail`/`partial`/`error` statuses; write `eval_runs`, `eval_items`, `eval_scores` idempotently via validated run-scoped `replaceWhere`; compute pass rate and Wilson 95% interval per access level and evaluator, `pass^3` per question (blocked on incomplete runs), and paired baseline comparison (flips and exact McNemar p-value, blocked on incomplete runs); refresh the Lakehouse SQL analytics endpoint; optional cell for the DAX trace.
- `pl_eval_after_run`: one Notebook activity with `run_id`; optional Teams or Outlook activity with the summary.
- Add cells to `run_eval.ipynb`: `fab cp` to pull datasets and push results + `run_manifest.json`; `fab job run "<ws>.Workspace/pl_eval_after_run.DataPipeline" -P run_id:string=<run_id>`.
- `fabric/`: sanitized definitions of the 4 allowlisted M6 items (`eval_lh`, `nb_build_datasets`, `nb_after_run`, `pl_eval_after_run`), exported/deployed safely without an unscoped workspace Git sync on populated workspaces.
- `kql/dax_by_test_account.kql` and `docs/stage-4-fabric-loop.md`.
- **Done when:** one notebook run goes from datasets to tables, and re-running `nb_after_run` for the same `run_id` does not duplicate rows.

### M6-07 · Rayfin scorecard and review

- Rebuild `app/` as a standard Rayfin project: **Runs** (trend and compare), **Questions** (answer against expected, scores and reasons), **Review** (`ReviewNote`: verdict, note, reviewer stored via `services.data: true`). Keep `services.functions: false` when `@microsoft/rayfin-cli` functions package pins are unavailable (dataset builds run via `fab job run`). Optional live truth check through the semantic model connector.
- Remove `app/standalone/`, `app/scripts/`, the overlay apply script, SDK stubs, node tests and the 374 KB sample; add a small sample for Rayfin Local.
- **Done when:** `rayfin up` deploys the app, it shows the latest runs, and a reviewer can save a verdict.

### M6-08 · Stage 5: improve and compare

- `docs/stage-5-improve-and-compare.md`: take a baseline run; change one thing (Prep data for AI on the model, the agent instructions, or endorsement/quarantine of the decoy model); re-run the unchanged datasets; read the comparison in `nb_after_run` and the app.
- Optional: `wiqd agent monitor --path . --env dev --query "How often was this agent used last week?"` for production usage. It needs `wiqd auth login`, asks the Insights Agent about the `M365_TITLE_ID` in `env/.env.dev`, and has no `--agent-id`.
- **Done when:** the page shows a before-and-after table with per-question flips.

### M6-09 · README, reference and final pass

- README in solution-accelerator format (overview, architecture, stages, prerequisites, deploy, run, costs and limits, responsible AI, archived `v0.3-cfeval` link, trademarks, support — no quickstart section and no documentation map).
- `docs/reference.md`: commands, dataset fields (`1.11.0`, `extensions["com.contoso.eval"]`, `tags`), the four tables + `ReviewNote`, costs (`questions × access levels × repeats` prompts per cycle), limits, platform status with dates, verified demo-tenant status, sources.
- Every doc page embeds a diagram; re-render the three diagrams if names changed.
- **Done when:** a reader can go from Stage 0 to Stage 5 using only the repo.

## 9. Commands the docs show

```powershell
# Stage 1: first run (one test account)
wiqd agent eval --path . --agent-id "T_<agent id>" -c evals/starter.json --env dev `
  --account tester.full@contoso.com -o .evals/stage1-full.html

# Stage 2: code checks only, per access level and repeat
wiqd agent eval --path . --agent-id "T_<agent id>" -c evals/prompts.emea.json --env dev `
  --account tester.emea@contoso.com -o .evals/run-001/emea-r1.json

# Stage 3: Foundry judge and a quality gate
wiqd agent eval --path . --agent-id "T_<agent id>" -c evals/prompts.judged.json --env dev `
  --account tester.full@contoso.com --judge-backend azure --threshold 0.85 -o .evals/run-002/full-r1.json

# Alternative: standalone CLI
npx -y --package @microsoft/m365-copilot-eval@latest runevals --prompts-file evals/starter.json `
  --m365-agent-id "T_<agent id>" --account tester.full@contoso.com --output .evals/stage1-full.html

# Stage 4: hand results to Fabric (the notebook loops over every result file)
fab cp .evals/run-001/emea-r1.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/emea-r1.json"
fab job run "Contoso Eval.Workspace/pl_eval_after_run.DataPipeline" -P run_id:string=run-001
```

## 10. Fabric items and tables

| Item | Type | Purpose |
|---|---|---|
| `eval_lh` | Lakehouse | Files: `golden/`, `datasets/`, `runs/`. Tables below |
| `nb_build_datasets` | Notebook | Truth DAX to datasets, before a run |
| `nb_after_run` | Notebook | Results to tables, statistics, comparison, optional trace |
| `pl_eval_after_run` | Data pipeline | Runs `nb_after_run`; optional notification |
| Contoso Sales | Semantic model | Source of truth; RLS roles `FullAccess` (`AllRegions`), `EMEA` (`RegionScope`) |
| Workspace monitoring | Eventhouse (system) | Optional DAX trace per test account |
| Scorecard | Fabric app (Rayfin) | Runs, questions, review notes |

| Table | Columns |
|---|---|
| `eval_expected` | `build_id, test_id, access_level, truth_value, truth_dax, built_utc` |
| `eval_runs` | `run_id, access_level, repeat, started_utc, agent_id, dataset, cli_version, judge_backend, judge_model, items, passed` |
| `eval_items` | `run_id, access_level, repeat, test_id, category, prompt, expected_response, response, passed, error` |
| `eval_scores` | `run_id, access_level, repeat, test_id, evaluator, score, threshold, result, reason` |

Review notes (`run_id, test_id, access_level, verdict, note, reviewer, reviewed_utc`) live in the Rayfin app's database.

## 11. To verify in the demo tenant (M6-01)

1. Which Evaluations CLI version Work IQ Dev Tools manages (`wiqd ext show microsoft.eval --json`), and which dataset `schemaVersion` it accepts (`1.10.0`, `1.11.0`). *(Verified in v1.1: `wiqd@1.2.0-alpha.20261125.1` pins `1.18.0` / schema `1.10.0`; npm `latest` is `1.19.0` / schema `1.11.0`; `"schemaVersion": "1.11.0"` runs cleanly without `.bak` rewrites on both.)*
2. Whether `tags` and `extensions` come back in the results JSON, and the exact field names for scores, thresholds, results and errors. *(Verified in v1.1: `SingleTurnEvaluation` enforces `additionalProperties: false`, rejecting top-level `testId` and `category`; `extensions["com.contoso.eval"]` and `tags` echo verbatim to results JSON.)*
3. Whether the Agent Builder agent's Share link gives a title ID that `--agent-id` accepts, and whether its answers over the semantic model come back with figures and citations. *(Live demo-tenant verification open in M6-01.)*
4. Whether `run_eval.ipynb` can reuse the sign-in made once from PowerShell. *(Live demo-tenant verification open in M6-01.)*
5. `--judge-backend azure` with a GPT-5 series Foundry deployment, end to end. *(Verified for built-in evaluators; custom `.prompty` evaluators additionally require Azure OpenAI connection variables.)*
6. That Groundedness behaves as documented (expected answer as evidence). *(Verified in CLI source/docs; confirm end-to-end on live agent answers in M6-01.)*
7. That workspace monitoring shows the test account as the user running the agent's DAX, and how long the logs take to arrive. *(Live demo-tenant verification open in M6-01.)*
8. Copilot credits per prompt in Cost Management after a small run. *(Live demo-tenant verification open in M6-01.)*
9. How the pass rate behind `--threshold` is counted (per item or per evaluator result). *(Verified in v1.1: passed items over total items; item status is `pass`, `fail`, `partial`, or `error`.)*
10. That the truth DAX for each role returns what the test account sees (compare once with "View as" in Power BI), and whether `samples/contoso/` already defines the `FullAccess` (`AllRegions`) and `EMEA` (`RegionScope`) roles or M6-02 must add them. *(Confirmed: `samples/contoso/` ships seed CSVs and `seed_contoso.py`; RLS roles are created during Stage 0 model authoring.)*

## 12. Order

M6-00 → M6-01 → M6-02 → M6-03 → M6-04 → M6-05 → M6-06 → M6-07 → M6-08 → M6-09. M6-01 must finish before M6-04: it fixes the schema version and the results format that M6-04 and M6-06 depend on.

Later, outside M6:

- **Scheduled runs.** A Windows VM or self-hosted runner holding the test accounts' cached sign-ins could run `run_eval.ipynb` on a schedule. MFA and Conditional Access for test accounts make this a tenant decision.
- **Re-scoring in Fabric.** `runevals --evaluate-only` re-scores saved answers without a Microsoft 365 sign-in (only a judge). Whether it runs in a Fabric notebook is untested.
- **Tool-call evaluators.** When the agent gains actions, move to CLI v2 and schema 2.0.0 for `ToolCallSelection` and `ToolCallExecution`.

## 13. Text for the top of every M6 issue

> Follow `docs/PLAN-M6-work-iq-demo.md`. This is a teaching repo: do not add tests, CI, linters, packages or Python wrappers around the Evaluations CLI; call `wiqd` or `runevals` directly. Never read the CLI's token cache. Use Contoso names and say "demo tenant". Keep each file short and prefer docs and notebooks to code. Build Fabric pieces with the latest `microsoft/skills-for-fabric`. Every doc page embeds a diagram with official product icons.

## 14. Sources (checked 3 December 2026)

- Microsoft 365 Copilot Evaluations CLI overview: https://learn.microsoft.com/microsoft-365/copilot/extensibility/evaluations-cli-overview
- Quickstart: https://learn.microsoft.com/plugins/evaluations-cli-quickstart
- CLI reference: https://learn.microsoft.com/plugins/evaluations-cli-reference
- Evaluators reference: https://learn.microsoft.com/plugins/evaluations-cli-evaluators
- Custom evaluators: https://learn.microsoft.com/plugins/evaluations-cli-custom-evaluators
- Dataset schema and test design: https://learn.microsoft.com/plugins/evaluations-cli-create-tests
- Agent evaluation overview: https://learn.microsoft.com/plugins/evaluation-overview
- Work IQ Dev Tools: https://microsoft.github.io/wiqd/ · Eval extension: https://microsoft.github.io/wiqd/extensions/provided/eval/ · Eval commands: https://microsoft.github.io/wiqd/extensions/provided/eval/cli/ · Work IQ commands: https://microsoft.github.io/wiqd/extensions/provided/workiq/cli/
- npm package: https://www.npmjs.com/package/@microsoft/m365-copilot-eval
- Fabric apps and Rayfin (GA): https://community.fabric.microsoft.com/blog/fbc_fabricupdatesblogs/build-governed-data-apps-with-microsoft-fabric-apps-generally-available/5423011
- Fabric CLI: https://microsoft.github.io/fabric-cli/ · Jobs: https://microsoft.github.io/fabric-cli/commands/jobs/
- Skills for Fabric: https://github.com/microsoft/skills-for-fabric
