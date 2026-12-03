# Plan M5 — Evaluate deployed Copilot agents with Work IQ Dev Tools & the Microsoft 365 Copilot Evaluations CLI

| | |
|---|---|
| Repository | `bgbailey/copilot_iq_eval` |
| Plan version | 1.1 — 2 Dec 2026 (incorporating upstream package source & schema inspection of `@microsoft/m365-copilot-eval@1.19.0`, `1.18.0`, and `@microsoft/wiqd@1.2.0-alpha.20261125.1`) |
| Goal | Make **Work IQ Dev Tools (`wiqd agent eval`)** and Microsoft's **Evaluations CLI (`@microsoft/m365-copilot-eval@1.19.0`, `runevals`)** the way this repo asks a **deployed declarative agent** (by agent ID, as each access-level test account). Keep `cfeval` for what the CLI does not do: ground truth per access level, deterministic unit-aware verdicts, `pass^k`, paired run comparison, release gates, and `SemanticModelLogs` engine DAX evidence |
| Builder | GitHub Copilot cloud agent or agent mode. One work item per pull request, following `.github/copilot-instructions.md` |
| Facts checked | 2 Dec 2026, against published npm package schemas/sources (`@microsoft/m365-copilot-eval@1.19.0` / `1.18.0`, `@microsoft/wiqd@1.2.0-alpha.20261125.1`) and the Microsoft Learn sources in section 12 |

## 1. Why

1. **The live Graph target cannot reach a declarative agent.** `copilot-chat` posts to the Graph Copilot Chat API (`/beta/copilot/conversations/{id}/chat`). The request has no agent ID field, so a live run measures Microsoft 365 Copilot Chat—not the declarative agent a team ships.
2. **Microsoft has a supported route to deployed agents.** `@microsoft/m365-copilot-eval` (`runevals`) evaluates deployed declarative agents by agent ID in **v1 (`1.19.0`, npm tag `latest`, schema `1.11.0`)**. **v2 (`2.0.0-preview2`, npm tag `preview`, schema `2.0.0`)** adds Copilot Chat / plugins (`--target m365-copilot`) and `ToolCallSelection` / `ToolCallExecution` evaluators. **Work IQ Dev Tools (`wiqd`)** wraps the managed Evaluations CLI via `wiqd agent eval` plus agent discovery and telemetry commands (`wiqd agent list`, `show`, `info`, `monitor`, and `wiqd doctor`).
3. **The CLI does not replace this repo.** Its built-in evaluators score relevance, coherence, groundedness, similarity, citations, retrieval, and string matches. None compares formatted business metrics (`$12.8M` vs `12,840,000`) against per-access-level ground truth (`golden-refresh`), verifies decoy avoidance against `SemanticModelLogs` engine DAX, or computes `pass^k` and completeness-checked paired McNemar release gates.
4. **The pre-M5 interop path had contract defects verified against upstream `1.18.0`/`1.19.0` package source:**
   - `export_m365_copilot_eval` wrote `"schemaVersion": "2.0"`, a list for `default_evaluators`, and `id` / `metadata` fields. Worse, even v1.0 of this plan proposed `schemaVersion: "1.7.0"` plus `testId` and `category`—inspection of `SchemaValidator` in `@microsoft/m365-copilot-eval@1.18.0` and `1.19.0` proved that v1 uses **`schemaVersion: "1.11.0"`** with **`additionalProperties: false` on `SingleTurnEvaluation`**, which **rejects** `testId` and `category`! The schema-valid pass-through metadata fields echoed verbatim to results JSON are **`tags` (`string[]`)** and **`extensions` (`{"com.cfeval": {...}}`)**.
   - `cfeval_deterministic` previously required `pip install` into the CLI's managed Python, read a `citations` argument the CLI never passes, returned extra keys, returned `0.5` for inconclusive (which quietly failed at threshold `1`), and assumed the evaluator directory was on `sys.path` (whereas upstream `discovery.py` loads evaluators by file path without modifying `sys.path`).
   - `runevals` validates judge-backend environment variables up front: `--judge-backend azure` requires `AZURE_AI_PROJECT_ENDPOINT` + `AZURE_AI_MODEL_NAME` (or `AZURE_AI_OPENAI_ENDPOINT`) even on deterministic-only suites, whereas `--judge-backend github-copilot` (`wiqd`'s default) requires zero Azure/Foundry env vars and never calls an LLM when only deterministic evaluators are enabled.
   - `samples/m365-copilot-eval/README.md` showed a nonexistent command (`npx @microsoft/m365-copilot-eval run …`), and docs previously mislabelled `1.19.0` as "v2 preview, schema 2.0".
   - `copilot-chat` prefixed prompts with `Context: Respond for persona '…'`. A prompt prefix alters wording without changing row-level security (RLS); access levels must come from the signed-in test account.

## 2. Target architecture

![End-to-end evaluation of a Copilot agent over Fabric IQ](architecture/evaluation-end-to-end.png)

| Step | What happens | Who |
|---|---|---|
| 1 | `cfeval golden-refresh` runs each case's `reference_dax` under that case's access-level test account so every persona has its own verified expected value | `cfeval` |
| 2 | `cfeval` writes one valid v1 (`1.11.0`) Evaluations CLI dataset per access level (using `tags` + `extensions["com.cfeval"]`) and copies the self-contained `cfeval_deterministic` custom evaluator + sibling `cfeval_scorers.py` | `cfeval` |
| 3 | Work IQ Dev Tools (`wiqd agent eval`) or pinned `runevals` sends each prompt to the deployed agent by agent ID, `k` times (`--concurrency 1` or `--one-prompt-per-call`), scoped to that access level's test account (`--account <upn>` + fail-closed identity check) | Work IQ Dev Tools (`wiqd`) / Evaluations CLI (`runevals`) |
| 4 | The declarative agent queries the semantic model; Fabric IQ applies RLS/OLS for the signed-in user | Microsoft 365 Copilot & Fabric IQ |
| 5–6 | The CLI scores each answer with deterministic evaluators only (`cfeval_deterministic`, `Citations`, `--judge-backend github-copilot`, zero Azure/Foundry LLM calls) and writes one results JSON per persona and attempt (`<persona>-run<k>.json`) | Evaluations CLI |
| 7 | `cfeval` imports every results file, preserves CLI scores verbatim in `EvalAsk.ExternalScores`, separates retrieval hits from answer citations and `evaluatorsFailed` from agent errors, correlates optional Workspace Monitoring DAX (`SemanticModelLogs`), and computes `PASS` / `FAIL` / `INCONCLUSIVE` / `ERROR` plus per-persona `pass^k` | `cfeval` |
| 8 | Optional publish to Fabric Eventhouse + `cfeval sync-sql` for longitudinal history and the GA Fabric Apps (`@microsoft/rayfin`) scorecard | `cfeval` |
| 9 | User feedback from the Agent Builder Monitor tab (`wiqd agent monitor`) and prompts reviewed in Microsoft Purview (DSPM for AI, eDiscovery) are sanitized into new Contoso golden cases | Operators & model owners |

![One evaluation run, step by step](architecture/evaluation-run-sequence.png)

Editable sources: [`architecture/evaluation-end-to-end.drawio`](architecture/evaluation-end-to-end.drawio) and [`architecture/evaluation-run-sequence.drawio`](architecture/evaluation-run-sequence.drawio). Each file includes a dark page (repository style) and a light page (customer documents and slides).

## 3. What changes and what stays

| Area | Pre-M5 | After M5 (v1.1) |
|---|---|---|
| How deployed agents are asked | Graph Copilot Chat API (reaches Copilot Chat only) | `m365-agent` target driving **Work IQ Dev Tools (`wiqd agent eval`)** or pinned **`@microsoft/m365-copilot-eval@1.19.0` (`runevals`)** by agent ID (`CFEVAL_EVALS_CLI_DRIVER=auto\|wiqd\|runevals`) |
| Access levels & personas | Prompt prefix (`Context: Respond for persona '…'`); hyphen vs underscore mismatch | Signed-in test account per persona (`--account <upn>` + fail-closed check + per-ask `TestUser`); all 6 personas aligned in `snake_case` (`executive`, `finance_analyst`, `sales_leader`, `ops_manager`, `regional_emea`, `restricted_viewer`) |
| Expected values | One per case | One per case and access level: a question asked at multiple access levels is one case per persona (same `question`, own `persona` and expected value). No golden schema breaking change |
| CLI dataset | Invalid `2.0` document | Valid v1 `1.11.0` dataset (`additionalProperties: false` compliant) per persona using `tags` (`string[]`) and `extensions["com.cfeval"]` |
| Scoring inside the CLI | Evaluator requiring `pip install` and assuming `sys.path` | Self-contained wheel-bundled evaluator (`src/cfeval/resources/m365_copilot_eval/`) loading sibling `cfeval_scorers.py` via `Path(__file__).resolve().parent` + `importlib.util`, deterministic only (`--judge-backend github-copilot`), zero Foundry required |
| Results import | Generic transcript loader | Multi-file `<persona>-run<k>.json` reader preserving `EvalAsk.ExternalScores`, separating retrieval hits (`retrieval_results`) from answer citations (`Citations` / inline links), and separating `evaluatorsFailed` from agent acquisition errors |
| Graph Copilot Chat target | Default target | Optional baseline explicitly labelled `"Copilot Chat baseline (preview API). Does not reach your agent."` |
| Verdict rules, `pass^k`, compare, gate, DAX correlation, Eventhouse, scorecard | Unchanged | Unchanged (plus per-persona HTML report breakdown and `EvalAsk.ExternalScores` additive column) |

## 4. Decisions (v1.1 — updated from architecture review & package inspection)

| # | Decision | v1.1 Standard |
|---|---|---|
| **D8** | **Driver (`wiqd` first-class + pinned `runevals`)** | `CFEVAL_EVALS_CLI_DRIVER=auto\|wiqd\|runevals` (default `auto`). `auto` prefers **Work IQ Dev Tools (`wiqd agent eval`)** when installed on `PATH`, falling back to pinned `npx -y --package @microsoft/m365-copilot-eval@1.19.0 runevals` (`CFEVAL_EVALS_CLI_VERSION=1.19.0`). Workflow also integrates `wiqd doctor`, `wiqd agent list`, `wiqd agent show`, `wiqd agent info`, and `wiqd agent monitor`. |
| **D9** | **Full offline tests retained** | **v1.0 exemption rejected.** Retain full offline unit and contract tests for every M5 work item—dataset schema `1.11.0` conformance, self-contained `cfeval_deterministic` import/return behavior, multi-file results import, `m365-agent` mock/subprocess driver behavior, persona alignment, and per-persona reporting—per `.github/copilot-instructions.md` rule 4. |
| **D10** | **Graph Copilot Chat target** | Retained as an optional baseline explicitly labelled `"Copilot Chat baseline (preview API). Does not reach your agent."`; no longer the default when `CFEVAL_M365_AGENT_ID` is configured. |
| **D11** | **Inconclusive inside the CLI** | `cfeval_deterministic` returns `{"error": "INCONCLUSIVE: …"}` so the CLI surfaces it under evaluator errors rather than silently passing or failing at threshold `1`. Importer separates `evaluatorsFailed` from agent acquisition failures. |
| **D12** | **Concurrency, timing & repeats** | Pass `--concurrency 1` (upstream default is `5`) for sequential prompt execution; pass `--one-prompt-per-call` when per-prompt Workspace Monitoring DAX windows are needed. When prompts share a batch window (since `result_writer.py` omits per-prompt timestamps), force `CorrelationConfidence = low` and per-ask `ModelScore = INCONCLUSIVE`. Default `k = 3` per access level for release runs; `k = 1` for smoke runs. |
| **D13** | **Copilot Chat through CLI v2** | Out of scope for M5 live execution until `@microsoft/m365-copilot-eval` v2 (`2.0.0-preview2`, schema `2.0.0`) leaves preview; keep v1 `latest` (`1.19.0`, schema `1.11.0`) pinned for deployed agents. |
| **D14** | **Judge backend for deterministic-only runs** | Use `--judge-backend github-copilot` (`wiqd`'s default) so `runevals` requires zero Azure/Foundry env vars and invokes zero LLMs on deterministic-only suites (`default_evaluators: {"Citations": {}}` + per-item `cfeval_deterministic`). Reserve `--judge-backend azure` for teams explicitly opting into Azure/Foundry LLM judges (`AZURE_AI_PROJECT_ENDPOINT` + `AZURE_AI_MODEL_NAME` or `AZURE_AI_OPENAI_ENDPOINT`). |
| **D15** | **Strict schema metadata & account verification** | Carry `cfeval` case metadata strictly in schema-valid `tags` (`string[]`) and `extensions["com.cfeval"]` (never `testId` or `category`, which fail `additionalProperties: false` in schema `1.11.0`). Scope MSAL cache / WAM `login_hint` via `--account <upn>`, enforce fail-closed account verification, and record actual `TestUser` on every `EvalAsk` (no silent switching). |

## 5. Prerequisites for a live run (demo tenant)

| Need | Detail |
|---|---|
| **Copilot credits** | Every test prompt sent via `wiqd agent eval` / `runevals` consumes Microsoft 365 Copilot credits. A tenant admin enables usage-based (metered) billing in **Microsoft 365 admin center > Copilot > Cost Management**. |
| **Consent** | Microsoft Entra admin consent for Work IQ. |
| **Workstation & Node.js** | Windows sign-in (other OSes documented by Microsoft as coming soon); **Node.js `>=24.12.0`** for standalone `runevals`, or **Node.js `>=24.15.0`** for Work IQ Dev Tools (`wiqd`). Run `wiqd doctor` to verify toolchain health. |
| **Agent** | Published declarative agent and its agent ID (`T_<name>.declarativeAgent` or `U_<guid>`). Discover deployed IDs with `wiqd agent list`, `wiqd agent show`, and `wiqd agent info`. |
| **Test accounts** | One synthetic Contoso account per access level (`config/personas.yaml`: `executive`, `finance_analyst`, `sales_leader`, `ops_manager`, `regional_emea`, `restricted_viewer`), each in the agent's audience and holding zero sensitive mail, chats, or files. |
| **Judge backend** | Use `--judge-backend github-copilot` (`wiqd` default) for zero-Azure deterministic suites. Only configure `AZURE_AI_PROJECT_ENDPOINT` + `AZURE_AI_MODEL_NAME` (or `AZURE_AI_OPENAI_ENDPOINT`) if passing `--judge-backend azure` for LLM evaluators. |
| **Optional** | Fabric Workspace Monitoring (`SemanticModelLogs`) on the semantic model's workspace for engine DAX evidence (pair with `--one-prompt-per-call` for single-prompt correlation windows). |

Budget prompts before any live run using `prompts = cases × repeats × access_levels` (or run `cfeval plan --target m365-agent`). Example: `40` cases × `3` repeats × `4` access levels = `480` prompts. The `M5-00` smoke validation is `5 × 2 × 2 = 20` prompts.

## 6. Work items

One work item per pull request, with full offline unit/contract test coverage (D9). `type:manual` items require an operator with demo-tenant access; automated agents must not attempt them.

### M5-00 · Capture live CLI output & verify remaining tenant behaviors

`type:manual` · size S · depends on: none

**Do**

- Build or locate a declarative agent in Agent Builder over a Contoso sample semantic model (`samples/contoso/`), share it with two synthetic test accounts (`eval.finance@contoso.com`, `eval.restricted@contoso.com`), and note its agent ID via `wiqd agent list` / `wiqd agent show`.
- Export a 5-case subset per persona using `cfeval golden export --format m365-copilot-eval --split-personas --evaluator-dir custom-evaluators`, then execute `2` repeats per account (`20` prompts total) via `wiqd agent eval` (or pinned `runevals` with `--judge-backend github-copilot --concurrency 1`).
- Verify the live-only questions in section 8B and record findings.
- Commit a sanitized Contoso results fixture as `samples/m365-copilot-eval/results/sample-results.json` and a validation note `docs/validation/2026-12-evaluations-cli.md` with exact CLI/`wiqd` versions and prompt count.

**Done when**

- [ ] Sanitized sample results file and validation note are committed with zero tenant IDs, real UPNs, or real answers (`python tools/check_public_wording.py` passes).
- [ ] `docs/reference/platform-status.md` row `R6`/`R7` reflects the live-verified CLI/`wiqd` version and date.

### M5-01 · Write a valid Evaluations CLI v1 (`1.11.0`) dataset per access level

`type:agent` · size S · depends on: none

**Change**

- `src/cfeval/interop.py`, `export_m365_copilot_eval(golden_path, out_path, persona=None, split_personas=False, evaluator_dir=None)`:
  - `schemaVersion` is `"1.11.0"` (verified against `SchemaValidator` in `@microsoft/m365-copilot-eval@1.18.0` and `1.19.0`), held in one module constant. Never write `"2.0"` or `"1.7.0"`.
  - `default_evaluators` is an object: `{"Citations": {}}`.
  - Each `SingleTurnEvaluation` item complies strictly with `additionalProperties: false`: includes `prompt`, `expected_response`, `tags` (`string[]`, e.g., `["case:Q01", "category:named-source", "persona:finance_analyst"]`), `extensions: {"com.cfeval": {"case_id": q.id, "category": q.category, "persona": persona, "case_type": q.case_type, ...}}`, and `evaluators: {"cfeval_deterministic": {"threshold": 1, "options": {...}}}` carrying `expected_value`, `unit`, `rel_tol`, `abs_tol`, `display_tol`, `case_type`, `expected_artifact`, and `decoys`.
  - Never emit `id`, `metadata`, `testId`, or `category` at top level of a `SingleTurnEvaluation` item (all rejected by `SchemaValidator`).
  - Support `--persona <name>` (single file) and `--split-personas` (one `evals.<persona>.json` per persona present in the suite / `config/personas.yaml`), plus `--evaluator-dir <dir>` to copy the self-contained evaluator bundle.
- Regenerate `samples/m365-copilot-eval/evals/evals.json` from `data/golden/contoso-smoke.yaml`.
- Add offline unit + schema-conformance tests verifying every exported document satisfies the v1 `1.11.0` contract (`additionalProperties: false`).

**Done when**

- [ ] Exported JSON passes strict `1.11.0` schema checks with zero unknown item properties (`testId`/`category`/`id`/`metadata` absent; `tags` and `extensions["com.cfeval"]` present).
- [ ] Unit and contract tests pass offline (`pytest`).

### M5-02 · Make the custom evaluator self-contained and wheel-bundled

`type:agent` · size S · depends on: M5-01

**Change**

- Bundle the custom evaluator template inside wheel package resources at `src/cfeval/resources/m365_copilot_eval/custom_evaluators/cfeval_deterministic/` (mirrored to `samples/m365-copilot-eval/custom-evaluators/cfeval_deterministic/` so installed wheels and source checkouts behave identically).
- `cfeval_deterministic.py`:
  - Loads sibling `cfeval_scorers.py` (copied from stdlib-only `src/cfeval/scorers.py`) via `Path(__file__).resolve().parent` + `importlib.util.spec_from_file_location`—required because upstream `discovery.py` imports evaluator scripts by path without adding their directory to `sys.path`. Zero `pip install` into the CLI's managed Python.
  - Moves any needed artifact-matching helper into stdlib-only `src/cfeval/scorers.py` (staying `< 256 KB`).
  - Signature: `__init__(self, threshold=1, options=None, **_)` and `__call__(self, *, prompt, response, expected_response=None, context=None, **_)`.
  - Returns `{"score": 1.0, "reason": ...}` or `{"score": 0.0, "reason": ...}`; returns `{"error": "INCONCLUSIVE: ..."}` when undecidable (D11).
  - Drops the unsupported `citations` parameter: checks inline links in `response` inside the CLI, while full citation & decoy verification executes during `cfeval` import (M5-03).
  - Supports `case_type: abstention` so restricted accounts must refuse.
- `cfeval golden export ... --evaluator-dir <project>/custom-evaluators` materializes `cfeval_deterministic/` and `cfeval_scorers.py` from wheel package resources.
- Update `samples/m365-copilot-eval/README.md` with the exact `wiqd agent eval` and pinned `npx` `runevals` commands in section 7.
- Add offline unit tests validating dynamic sibling loading without `sys.path` edits, pass/fail/inconclusive (`{"error": "INCONCLUSIVE: ..."}`) outputs, and abstention handling.

**Done when**

- [ ] An isolated temp directory containing only the exported evaluator folder loads and executes cleanly in a fresh Python subprocess without `cfeval` installed or added to `sys.path`.
- [ ] Unit tests covering `cfeval_deterministic` and wheel resource export pass offline.

### M5-03 · Import Evaluations CLI results with full provenance

`type:agent` · size M · depends on: M5-01

**Change**

- `src/cfeval/interop.py`, `load_m365_copilot_eval_results(path, persona=None, attempt=None)`:
  - Reads single files or directories of `<persona>-run<k>.json` files (`cfeval run --from-m365-copilot-eval results/`) so multi-persona and multi-trial `pass^k` metrics work natively.
  - Maps items back to golden cases via `extensions["com.cfeval"]["case_id"]`, then `tags` (`case:<id>`), then legacy `testId`/`id`, then prompt text.
  - Preserves the CLI's evaluator scores verbatim in an additive schema column `EvalAsk.ExternalScores` (nullable JSON/object) rendered alongside `cfeval` verdicts in the HTML report; never substitutes or alters upstream scores, while `cfeval`'s deterministic checks decide `Verdict`.
  - Accounts for verified `result_writer.py` output structure:
    - Top-level `citations` are omitted by `result_writer.py`; extract inline answer links and preserve `scores.citations` verbatim.
    - Keep retrieval hits (`retrieval_results` / `RetrievalResult`) strictly separate from answer citations so un-cited retrieval payloads are never misclassified as cited artifacts.
    - Separate evaluator errors (`evaluatorsFailed` / `{"error": "INCONCLUSIVE: ..."}`) from agent acquisition errors so an inconclusive custom evaluator does not mark the agent call as a transport `ERROR`.
    - Because `result_writer.py` omits per-prompt timestamps, use per-prompt timestamps only if present; when absent (shared batch window recorded by `m365-agent`), force `CorrelationConfidence = low` and per-ask `ModelScore = INCONCLUSIVE`.
- Add offline unit and contract tests covering multi-file import, `extensions["com.cfeval"]` mapping, `ExternalScores` preservation, retrieval-vs-citation separation, evaluator-vs-agent error separation, and shared-window `CorrelationConfidence = low` downgrade.

**Done when**

- [ ] Multi-file `<persona>-run<k>.json` fixtures import with zero unmapped items, preserved `ExternalScores`, and accurate per-access-level verdicts.
- [ ] Unit/contract tests pass offline and `gen_reference_docs.py` / derived schema contracts stay synchronized.

### M5-04 · Add the `m365-agent` target (`wiqd` + pinned `runevals`)

`type:agent` · size M · depends on: M5-02, M5-03

**Change**

- New `src/cfeval/targets/m365_agent.py` (`name = "m365-agent"`, `supports_engine_trace = True`), registered in `src/cfeval/targets/__init__.py`.
- Settings: `CFEVAL_M365_AGENT_ID`, `CFEVAL_EVALS_CLI_VERSION` (default `"1.19.0"`), and `CFEVAL_EVALS_CLI_DRIVER` (`"auto"`, `"wiqd"`, or `"runevals"` — `"auto"` prefers `wiqd` on `PATH` and falls back to pinned `npx -y --package @microsoft/m365-copilot-eval@1.19.0 runevals`).
- Supports `--mock` offline simulation (consistent with `copilot-chat`, `mcp-agent`, and `fabric-data-agent`) so CI, quickstarts, and Stage 3 notebooks run end to end without cloud credentials.
- In live mode, for each persona in the suite:
  - Exports its valid `1.11.0` dataset and self-contained evaluator bundle.
  - Passes `--account <upn>` (scoping MSAL cache lookup and WAM `login_hint`), `--concurrency 1` (overriding the upstream default of `5`), and `--judge-backend github-copilot` (unless the operator opts into `azure`).
  - Performs fail-closed identity verification before execution and records the actual verified `TestUser` per `EvalAsk`; stops with an actionable message if the signed-in account does not match—never switches accounts silently.
  - Records UTC start/end timestamps around each invocation; supports `--one-prompt-per-call` to isolate single-prompt DAX windows for `SemanticModelLogs` correlation.
  - Imports results (M5-03), correlates Workspace Monitoring DAX traces per persona account and window, scores, and writes the standard 7-table run bundle.
  - Zero automatic retries on failed subprocess calls (failed calls record `ERROR` for affected asks).
- `cfeval plan --target m365-agent` prints `cases × repeats × access_levels = total_prompts` and active driver before sending anything.
- Add offline unit/contract tests covering `auto`/`wiqd`/`runevals` command assembly, `--concurrency 1`, `--one-prompt-per-call`, `--account` fail-closed checks, `--mock` execution, and `cfeval plan --target m365-agent`.

**Done when**

- [ ] `cfeval targets` lists `m365-agent` and `cfeval run --target m365-agent --mock --repeats 3` completes offline.
- [ ] Unit/contract tests cover both drivers, fail-closed account guards, and pre-run prompt planning.

### M5-05 · Access levels from signed-in accounts & 6-persona alignment

`type:agent` · size S · depends on: none

**Change**

- `src/cfeval/targets/copilot_chat.py`: remove the `Context: Respond for persona '…'` prompt prefix. A persona selects the sign-in account and token cache (`sign_in_env`, `token_cache`) only—never mutates prompt text.
- Align all 6 personas in `snake_case` across `config/personas.yaml` and `data/golden/*.yaml`: `executive`, `finance_analyst`, `sales_leader`, `ops_manager`, `regional_emea`, `restricted_viewer`.
- `cfeval golden-refresh`: execute each case's `reference_dax` using its persona's delegated token so per-access-level ground truth reflects actual RLS/OLS.
- HTML report (`src/cfeval/report.py`): add a per-persona breakdown table showing pass rate, observed all-attempt pass rate, and `pass^k` for every access level.
- Retain legacy prefix stripping in `transcript_import.py` so older captured transcripts still import cleanly.
- Add/update offline unit tests verifying zero prompt mutation, full 6-persona parity between `config/personas.yaml` and `data/golden/*.yaml`, and per-persona HTML report rendering.

**Done when**

- [ ] No live or mock target mutates prompt text for a persona.
- [ ] Every persona referenced in `data/golden/*.yaml` exists in `config/personas.yaml` in `snake_case`.
- [ ] HTML report renders per-persona pass rate and `pass^k`.

### M5-06 · Label the Graph Copilot Chat target as a baseline

`type:agent` · size XS · depends on: M5-04

**Change**

- `cfeval run` selects `m365-agent` when `CFEVAL_M365_AGENT_ID` is set (and `--target` is omitted); otherwise prompts/uses explicit `--target`.
- Update `copilot-chat` CLI help text, target description, and report banner: `"Copilot Chat baseline (preview API). Does not reach your agent."`
- Display the evaluated target prominently in the HTML report header so a Copilot Chat baseline run is never mistaken for a declarative agent run.
- Add offline unit tests asserting target selection precedence and report header labelling.

**Done when**

- [ ] `cfeval targets` and `cfeval report` clearly label `copilot-chat` as a Copilot Chat baseline.

### M5-07 · Documentation, diagrams, and Stage 3 notebook interop

`type:agent` · size M · depends on: M5-01..M5-06 (docs/diagrams can land in parallel with Lane 1A/1B)

**Change**

- Add `docs/architecture/evaluation-end-to-end.{drawio,png}` and `docs/architecture/evaluation-run-sequence.{drawio,png}` (dark + light pages) and update `docs/architecture/README.md`; remove `docs/architecture/simplified-architecture.{drawio,png}` once all active links are migrated.
- Update `README.md`, `docs/how-to/use-with-the-evaluations-cli.md`, `docs/concepts/how-it-works.md`, `docs/reference/platform-status.md`, `docs/get-started/cost-and-limits.md`, `docs/how-to/author-a-golden-set.md`, `docs/how-to/run-a-live-demo.md`, `docs/get-started/quickstart-offline.md`, `docs/DEMO.md`, `CHANGELOG.md`, and `notebooks/03_stage3_continuous_eval_and_foundry.ipynb`.
- Regenerate auto-generated reference docs (`docs/reference/cli.md`, `configuration.md`, `telemetry-schema.md`, `golden-schema.md`) via `python tools/gen_reference_docs.py` once code changes merge.

**Done when**

- [ ] `python tools/check_docs_links.py`, `python tools/check_public_wording.py`, and `python tools/gen_reference_docs.py --check` pass.
- [ ] Every updated architecture and Evaluations CLI guide embeds the matching diagram.

## 7. Commands the docs should show

```powershell
# 0. Verify Work IQ Dev Tools toolchain and discover deployed declarative agent IDs
wiqd doctor
wiqd agent list
wiqd agent show --agent-id "T_contoso-sales.declarativeAgent"

# 1. Export per-persona v1 (1.11.0) datasets and self-contained cfeval_deterministic evaluator
python -m cfeval golden export `
  --golden data/golden/contoso-smoke.yaml `
  --format m365-copilot-eval `
  --split-personas `
  --evaluator-dir custom-evaluators `
  --out evals/

# 2A. Guided primary driver — Work IQ Dev Tools (default --judge-backend github-copilot, zero Azure env vars)
wiqd agent eval --path . --agent-id "T_contoso-sales.declarativeAgent" `
  -c evals/evals.finance_analyst.json --account eval.finance@contoso.com `
  --concurrency 1 --output results/finance_analyst-run1.json --env dev

# 2B. Pinned standalone CLI alternative (explicit --judge-backend github-copilot avoids Azure env checks)
npx -y --package @microsoft/m365-copilot-eval@1.19.0 runevals `
  --prompts-file evals/evals.finance_analyst.json `
  --m365-agent-id "T_contoso-sales.declarativeAgent" `
  --judge-backend github-copilot `
  --concurrency 1 `
  --output results/finance_analyst-run1.json

# 3. Integrated cfeval target (plans prompt budget, runs per-persona accounts, scores, correlates DAX)
python -m cfeval plan --target m365-agent --golden data/golden/contoso-smoke.yaml --repeats 3
python -m cfeval run --target m365-agent --golden data/golden/contoso-smoke.yaml --repeats 3 --no-publish

# 4. Score saved multi-persona / multi-trial results offline with cfeval
python -m cfeval run --from-m365-copilot-eval results/ --golden data/golden/contoso-smoke.yaml --no-publish

# 5. Inspect production feedback from Agent Builder Monitor to grow the golden set
wiqd agent monitor --agent-id "T_contoso-sales.declarativeAgent"
```

## 8. Contract verification status (verified from package source vs. remaining for live M5-00)

### 8A. Verified from upstream package source & schema (`@microsoft/m365-copilot-eval@1.18.0`, `1.19.0`, `@microsoft/wiqd@1.2.0-alpha.20261125.1`)

| # | Question | Verified Finding |
|---|---|---|
| V1 | **Dataset schema version & strictness** | v1 `latest` (`1.19.0`) validates against **`schemaVersion: "1.11.0"`** (`SchemaValidator`) with **`additionalProperties: false` on `SingleTurnEvaluation`**. `testId` and `category` are rejected; **`tags` (`string[]`)** and **`extensions` (`{"com.cfeval": {...}}`)** are schema-valid pass-through metadata echoed verbatim into results JSON. (v2 `2.0.0-preview2` on npm tag `preview` uses schema `2.0.0`.) |
| V2 | **Judge-backend env checks** | `runevals` checks judge env vars up front. `--judge-backend azure` requires `AZURE_AI_PROJECT_ENDPOINT` + `AZURE_AI_MODEL_NAME` (or `AZURE_AI_OPENAI_ENDPOINT`) even when only deterministic evaluators are configured. `--judge-backend github-copilot` (`wiqd`'s default) requires zero Azure/Foundry env vars and makes zero LLM calls on deterministic-only suites. |
| V3 | **Concurrency & sequential execution** | Default concurrency in `runevals` is `5`. Passing **`--concurrency 1`** forces sequential execution; `--one-prompt-per-call` isolates single-prompt DAX correlation windows. |
| V4 | **Per-prompt timestamps & citations in results JSON** | Upstream `result_writer.py` **omits top-level `citations` and per-prompt timestamps**. Inline answer links and `scores.citations` remain available; retrieval hits (`retrieval_results`) are emitted separately from answer citations; evaluator errors (`evaluatorsFailed`) are recorded separately from agent acquisition errors. Without per-prompt timestamps, shared batch windows force `CorrelationConfidence = low` and per-ask `ModelScore = INCONCLUSIVE`. |
| V5 | **Account scoping (`--account`)** | `--account <upn>` scopes MSAL token cache lookup and pre-fills WAM `login_hint`. `cfeval` pairs this with fail-closed identity verification and per-ask `TestUser` logging (never silently switching accounts). |
| V6 | **Custom evaluator discovery & module path** | Upstream `discovery.py` loads custom evaluator `.py` files by path without adding their folder to `sys.path`. `cfeval_deterministic.py` therefore loads sibling `cfeval_scorers.py` via `Path(__file__).resolve().parent` + `importlib.util.spec_from_file_location`. |

### 8B. Remaining for live demo-tenant verification (`M5-00`)

1. Confirm end-to-end multi-account sign-in switching behavior on Windows WAM when running two consecutive test accounts (`eval.finance@contoso.com` then `eval.restricted@contoso.com`) via `wiqd agent eval --account` vs standalone `runevals`.
2. Verify how the live CLI terminal summary and HTML/JSON report display a custom evaluator `{"error": "INCONCLUSIVE: ..."}` entry inside `evaluatorsFailed` on an actual run.
3. Verify that an Agent Builder declarative agent grounded on a Contoso semantic model executes DAX against that model through `wiqd agent eval` / `runevals`, applies RLS for each signed-in test account (matching per-persona `golden-refresh`), and emits attributable `QueryEnd` rows in Fabric Workspace Monitoring (`SemanticModelLogs`).
4. Verify actual Copilot credit consumption in Microsoft 365 admin center > Copilot > Cost Management against the 20 prompts sent in `M5-00` (`5 × 2 × 2`).
5. Capture a sanitized Contoso v1 `1.19.0` live results file (`samples/m365-copilot-eval/results/sample-results.json`) to confirm zero undocumented top-level/item-level field drift at runtime.

## 9. Order

| Wave | Items | Starts when |
|---|---|---|
| 1 | `M5-00` (manual), `M5-01` (Lane 1A), `M5-05` (Lane 1B), `M5-07` docs & diagrams (Lane 1C) | Now |
| 2 | `M5-02`, `M5-03`, `M5-04`, `M5-06` | After Wave 1 contracts merge |
| 3 | Auto-generated reference docs (`gen_reference_docs.py`), full offline pytest/notebook/lint validation, live `M5-00` verification | After Wave 2 merges |

## 10. Issue header for M5 pull requests

> One work item, one pull request. Include full offline unit and contract tests for every behavior change (plan decision D9; `.github/copilot-instructions.md` rule 4). Anything not verified from the repository, inspected package sources (`@microsoft/m365-copilot-eval@1.19.0`, `@microsoft/wiqd`), or section 12 sources must be marked `TODO(verify-live)` and listed in the pull request. Synthetic Contoso (`@contoso.com`) names only; describe environments as `"demo tenant"` and `"demo Azure subscription"`. Run `python tools/check_public_wording.py` and `python tools/check_docs_links.py` before opening the PR.

## 11. Later, outside M5

- Copilot Chat baseline through `@microsoft/m365-copilot-eval` v2 (`--target m365-copilot`, schema `2.0.0`) once v2 leaves preview.
- v2 tool-call evaluators (`ToolCallSelection`, `ToolCallExecution`) for declarative agents with plugin/API actions.
- Source-system reconciliation check comparing `reference_dax` results against the upstream warehouse/lakehouse source so semantic-model logic defects are separated from agent errors.
- Sampled offline evaluation of sanitized real prompts exported from Microsoft Purview (DSPM for AI, eDiscovery).

## 12. Sources (checked 2 Dec 2026)

| Source | Used for |
|---|---|
| [Microsoft 365 Copilot Evaluations CLI overview](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/evaluations-cli-overview) (updated 16 Nov 2026) | v1 (`latest`) vs v2 (`preview`) scope, Work IQ Dev Tools (`wiqd`), evaluators, environment variables |
| [CLI reference](https://learn.microsoft.com/en-us/plugins/evaluations-cli-reference) | CLI flags (`--m365-agent-id`, `--judge-backend`, `--concurrency`, `--evaluate-only`), agent ID formats, output formats, exit codes |
| [Dataset schema and test design](https://learn.microsoft.com/en-us/plugins/evaluations-cli-create-tests) | Dataset layout, `schemaVersion`, `default_evaluators`, per-item `evaluators`, `tags`, `extensions` |
| [Quickstart](https://learn.microsoft.com/en-us/plugins/evaluations-cli-quickstart) | Copilot credits metered billing, Work IQ Entra admin consent, Node.js version, Windows sign-in |
| [Custom evaluators](https://learn.microsoft.com/en-us/plugins/evaluations-cli-custom-evaluators) | Evaluator folder layout, constructor/call arguments, return shape |
| [Evaluators reference](https://learn.microsoft.com/en-us/plugins/evaluations-cli-evaluators) | Built-in evaluators (`Citations`, `RetrievalResult`, `Relevance`, etc.) and thresholds |
| [Work IQ Dev Tools: agent eval](https://microsoft.github.io/wiqd/extensions/provided/eval/) | `wiqd agent eval` flags (`--account`, `--agent-id`, `--env`), `wiqd agent list/show/info/monitor`, `wiqd doctor` |
| [`@microsoft/m365-copilot-eval` releases & package source (`1.18.0`, `1.19.0`, `2.0.0-preview2`)](https://github.com/microsoft/m365-copilot-eval/releases) | Verified schema `1.11.0` (`additionalProperties: false`), `discovery.py`, `result_writer.py`, `--judge-backend`, default concurrency `5` |
| [Copilot Chat API overview](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/api/ai-services/chat/overview) | `/beta` preview status; confirms absence of an agent ID parameter |
