# AGENTS.md

Guidance for coding agents working in `copilot_iq_eval` (Shareable Accelerator — evaluate Microsoft 365 Copilot Chat and declarative agents grounded in Fabric IQ and Work IQ). Repository rules are mirrored in `.github/copilot-instructions.md`.

Earlier milestones are archived at git tags `v0.4-m7` and `v0.3-cfeval`.

## Repository layout

- **Core path:** `README.md`, `quickstart/` (`1-setup.md`, `2-run.md`, `3-review-and-improve.md`), `agent/basic/` (default native `Fabric` capability / Agent Builder), `evals/` (15 golden questions `Q01`–`Q15` × 2 roles, schema v2), `custom-evaluators/` (directory name hardcoded by `runevals`), `notebooks/run_eval.ipynb`, `fabric/` (`eval_lh`, `nb_build_datasets`, `nb_load_results`, `pl_load_results`, 1-page Direct Lake `EvalScorecard`), `samples/`, `scripts/` (`show_q12.py`, `preflight.ps1`, `validate_repo.py`, pinned schema v2), `tests/` (stdlib `unittest` contract regressions), `docs/` (`tested-with.md`, `release-checklist.md`, `reference.md`, `architecture/approach.png`, `architecture/one-run.png`).
- **Optional deep dives:** `agent/advanced/` (pro-code MCP server variant) and `deep-dives/` (`README.md`, DAX call-graph tracing, zero-copy `combined-telemetry/`, statistics, judges, 3-tab Rayfin `reviewer-app/`, data-agent evaluation, production monitoring).

## Principles

- **Single supported runner (D14):** Call `runevals` (Evaluations CLI v2, `@microsoft/m365-copilot-eval@preview`) directly. Do not wrap it in a package, and do not add Work IQ Dev Tools.
- **Lightweight repo & single quality gate (D25 amended):** Allow only `.github/workflows/validate.yml` (`python scripts/validate_repo.py`, `python samples/contoso/seed_contoso.py --verify`, stdlib `tests/` via `python -m unittest discover -s tests`, `python scripts/show_q12.py`, and the `deep-dives/reviewer-app` build). Keep all other lightweight limits: do not add heavy test frameworks, Dependabot, pre-commit hooks, linters, Makefiles, devcontainers, or Python packages (`src/`, `pyproject.toml`).
- **Schema v2 only:** Emit schema v2 datasets matching `schema/v2/eval-document.schema.json` (`SingleTurnEvaluation` enforces `additionalProperties: false`; keep custom metadata in `items[].extensions["com.contoso.eval"]` and labels in `items[].tags`). Never reference schema v1 or hardcode tool names in `evals/`.
- **No policy giveaways in agent instructions:** Keep policy thresholds and the SharePoint canary mailbox (`variance-desk@contoso.com`) strictly inside the generated governance playbook, never in `agent/basic/` or `agent/advanced/` instructions, so SharePoint retrieval is genuinely tested.
- **Honest capture provenance (`capture_mode`):** Label live tenant captures `capture_mode = "live_a2a"` and offline/fixture replays `capture_mode = "synthetic_fixture"`. Never present synthetic fixtures as live tenant runs.
- **Non-destructive Fabric operations:** Follow [`microsoft/skills-for-fabric`](https://github.com/microsoft/skills-for-fabric) guidance. Never delete Fabric workspaces or empty existing workspace contents; pause idle capacities instead.
- **Plain-English docs:** Use code formatting only for commands, filenames, and identifiers you type; keep one idea per bullet; put exact version strings only in `docs/tested-with.md`.

## Boundaries

### Always

- Use synthetic Contoso data (`@contoso.com`) only and refer to environments as `"demo tenant"` and `"demo Azure subscription"`.
- Keep custom evaluators under `custom-evaluators/` (hardcoded by `runevals`).
- Use `env/.env.chat` (`TENANT_ID` only, no agent ID variables) for Chat runs and `env/.env.agent` for agent runs.
- Run `python scripts/validate_repo.py` and `npm --prefix deep-dives/reviewer-app run build` (when reviewer app files change) before finishing changes.

### Never

- Read, decrypt, or inspect `~/.m365-copilot-agent-evals/token_cache.bin` or any private MSAL cache.
- Commit tenant IDs, subscription IDs, workspace/item GUIDs, real UPNs, tokens, secrets, real customer answers, `env/.env.agent`, `env/.env.chat`, `env/.env.dev`, or `env/.env.*.user`.
- Put SharePoint policy answers or canary facts into declarative agent instructions.
- Delete Fabric workspaces, Lakehouses, semantic models, or Eventhouses.

