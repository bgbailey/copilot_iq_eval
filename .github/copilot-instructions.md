# Instructions for GitHub Copilot in this repository

## What this repository is

`copilot_iq_eval` is a teaching accelerator showing how to evaluate a deployed Microsoft 365 Copilot declarative agent over a Microsoft Fabric semantic model using **Work IQ Dev Tools** (`wiqd agent eval`), the **Microsoft 365 Copilot Evaluations CLI** (`@microsoft/m365-copilot-eval`), **Microsoft Foundry** judges, and **Microsoft Fabric** orchestration (one Lakehouse, two notebooks, one Data Pipeline, and a **Fabric Apps / Rayfin** scorecard).

The earlier `cfeval` Python harness (M0–M5) is archived at git tag [`v0.3-cfeval`](https://github.com/bgbailey/copilot_iq_eval/releases/tag/v0.3-cfeval).

## Layout

- `agent/` — versioned declarative agent instructions (`instructions.md`).
- `env/` — environment template (`env/.env.dev.example`; never commit `.env.*.user`).
- `evals/` — starter dataset (`starter.json`), source golden questions (`golden_questions.csv`), and generated per-access-level / judged v1 (`1.11.0`) JSON datasets.
- `custom-evaluators/` — small code-only evaluators (`numeric_match`, `forbidden_terms`) and LLM rubric (`answer_completeness`).
- `notebooks/` — workstation orchestration notebook (`run_eval.ipynb`).
- `fabric/` — sanitized Microsoft Fabric item definitions (`eval_lh`, `nb_build_datasets`, `nb_after_run`, `pl_eval_after_run`).
- `kql/` — optional Workspace Monitoring DAX trace query (`dax_by_test_account.kql`).
- `samples/` — synthetic Contoso star-schema CSVs (`samples/contoso/`) and scrubbed sample results (`samples/results.sample.json`).
- `app/` — standard Microsoft Fabric Apps (`@microsoft/rayfin`) scorecard & reviewer notes project.
- `docs/` — six-stage walkthrough (`stage-0-deploy.md` through `stage-5-improve-and-compare.md`), `reference.md`, `PLAN-M6-work-iq-demo.md`, and architecture diagrams (`docs/architecture/`).

## Rules (M6 — Teaching Repository, D14 / D25 / D27)

1. **Direct supported CLI only (D14).** Call `wiqd agent eval` (primary) or pinned `npx -y --package @microsoft/m365-copilot-eval@latest runevals` (alternative) directly from the terminal or workstation notebook. Do **not** build a Python wrapper package, target abstraction, or subprocess framework around the Evaluations CLI.
2. **Never read the CLI's private token cache (D25).** Never open, decrypt, or parse `~/.m365-copilot-agent-evals/token_cache.bin` or any MSAL cache belonging to another tool. Pass `--account <upn>` to select the intended signed-in test account and verify effective RLS behavior with least-privileged accounts.
3. **Teaching repo footprint (D25).** Do **not** add test suites (`tests/`), GitHub Actions workflows (`.github/workflows/`), Dependabot configs, pre-commit configs, linters, Makefiles, devcontainers, or Python packages (`src/`, `pyproject.toml`). Keep every file concise and prefer docs and notebooks over custom code.
4. **Valid v1 dataset schema (`1.11.0`).** Emit schema-valid `SingleTurnEvaluation` items (`additionalProperties: false` — never put `testId` or `category` at item top level). Put stable join keys (`test_id`, `category`, `access_level`, `build_id`) in `items[].extensions["com.contoso.eval"]` and grouping labels in `items[].tags`.
5. **Non-destructive Fabric operations (D27).** Build Fabric items following the latest [`microsoft/skills-for-fabric`](https://github.com/microsoft/skills-for-fabric) guidance (`semantic-model-authoring`, `spark-cli`, `git-integration-operations-cli`, `eventhouse-cli`, `e2e-fabric-cost-estimation`). Never delete Fabric workspaces or empty existing workspace contents; control costs with bounded capacity leases and pause capacities when idle.
6. **Synthetic public hygiene (D25).** Use Contoso names (`@contoso.com`) only and refer to environments as `"demo tenant"` and `"demo Azure subscription"`. Never commit tenant IDs, subscription IDs, workspace/item GUIDs, personal UPNs, tokens, secrets, real customer answers, or `.env.*.user` files.
7. **Diagrams on every doc page (D25).** Every Markdown documentation page embeds one of the official-icon diagrams under `docs/architecture/` (`architecture.png`, `demo-stages.png`, `evaluation-loop.png`). Keep `README.md` in solution-accelerator format without a quickstart section or documentation map.

