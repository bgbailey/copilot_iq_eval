# Instructions for GitHub Copilot in this repository

## What this repository is

`copilot_iq_eval` is a shareable community accelerator showing how to evaluate **Microsoft 365 Copilot Chat** and **declarative agents** grounded in **Fabric IQ** (Power BI semantic models) and **Work IQ** (SharePoint) using the **Microsoft 365 Copilot Evaluations CLI v2** (`runevals`, `@microsoft/m365-copilot-eval@preview`), optional LLM judges, and **Microsoft Fabric** (Lakehouse `eval_lh`, three core tables `runs`/`answers`/`checks`, and a 1-page Direct Lake Power BI scorecard `EvalScorecard`).

Earlier milestones are archived at git tags `v0.4-m7` and `v0.3-cfeval`.

## Layout

- `README.md` — plain-English point of view, approach diagram, Chat vs. agent framing, 3-step quickstart, coverage table.
- `quickstart/` — 15-minute core walkthrough (`1-setup.md`, `2-run.md`, `3-review-and-improve.md`).
- `agent/basic/` — default declarative agent (Agent Builder or native `Fabric` capability + SharePoint scoping).
- `agent/advanced/` — pro-code Fabric IQ MCP server declarative agent variant.
- `env/` — environment templates (`env/.env.agent.example` → `env/.env.agent` for agent runs; `env/.env.chat.example` → `env/.env.chat` with `TENANT_ID` only for Chat runs; never commit `.env.agent`, `.env.chat`, `.env.dev`, or `.env.*.user`).
- `evals/` — 15 golden questions (`Q01`–`Q15` × 2 roles) in `golden_questions.csv` and schema v2 JSON datasets (`prompts.{full_access,emea}.{agent,chat}.json`).
- `custom-evaluators/` — custom code checks (`numeric_match`, `forbidden_terms`, `required_terms`) and `.prompty` rubric (`answer_completeness`). Directory name is hardcoded by `runevals`.
- `notebooks/` — workstation runner notebook (`run_eval.ipynb`, `TARGETS = ["chat", "agent"]`, manifest v2, 4-decision `gate.json`).
- `fabric/` — sanitized Microsoft Fabric core items (`eval_lh`, `nb_build_datasets`, `nb_load_results`, `pl_load_results`, `EvalScorecard`).
- `scripts/` — zero-tenant Q12 replay (`show_q12.py`), workstation pre-flight script (`preflight.ps1`), repo validator (`validate_repo.py`), and pinned schema v2.
- `tests/` — executable Python stdlib contract regressions (`test_eval_contract.py`) run in CI via `python -m unittest discover -s tests`.
- `samples/` — synthetic Contoso generators (`samples/contoso/`) and scrubbed fixtures labeled with `capture_mode`.
- `deep-dives/` — optional modules (`README.md`, DAX call-graph tracing, statistics, judges, 2-tab Rayfin `reviewer-app/`, data-agent evaluation, production monitoring).
- `docs/` — `tested-with.md`, `release-checklist.md`, `reference.md`, `architecture/` (`approach.png`, `one-run.png`), and redirect stubs for legacy `stage-*.md` links.

## Rules

1. **Single supported runner (D14).** Call `runevals` (Evaluations CLI v2, `@microsoft/m365-copilot-eval@preview`) directly. Do not wrap it in a package, and do not add Work IQ Dev Tools.
2. **Never read private token caches.** Never open, decrypt, or inspect `~/.m365-copilot-agent-evals/token_cache.bin` or any MSAL cache. Select signed-in least-privileged test accounts via `--account <upn>`.
3. **Zero policy giveaways in agent instructions.** Agent instructions in `agent/basic/` and `agent/advanced/` must contain routing guidance only — never copy SharePoint policy thresholds or the canary mailbox (`variance-desk@contoso.com`) into instructions.
4. **Schema v2 only.** Emit schema v2 datasets matching `schema/v2/eval-document.schema.json` (`SingleTurnEvaluation` enforces `additionalProperties: false`; put join metadata in `items[].extensions["com.contoso.eval"]` and labels in `items[].tags`). Keep custom evaluators in `custom-evaluators/` and never hardcode tool names in `evals/`.
5. **Honest capture provenance (`capture_mode`).** Tag real tenant runs `capture_mode = "live_a2a"` and offline/fixture replays `capture_mode = "synthetic_fixture"`. Never mislabel fixtures as live tenant captures.
6. **Lightweight repo with one CI gate (D25 amended).** Allow only `.github/workflows/validate.yml` (`python scripts/validate_repo.py`, `python samples/contoso/seed_contoso.py --verify`, stdlib `tests/` via `python -m unittest discover -s tests`, `python scripts/show_q12.py`, and the `deep-dives/reviewer-app` build). Keep all other lightweight limits: no heavy test frameworks, Dependabot, pre-commit hooks, linters, Makefiles, devcontainers, or Python packages (`src/`, `pyproject.toml`).
7. **Non-destructive Fabric operations.** Follow [`microsoft/skills-for-fabric`](https://github.com/microsoft/skills-for-fabric) patterns. Never delete Fabric workspaces or empty preserved workspace items; pause idle capacities instead.
8. **Synthetic public hygiene and plain-English docs.** Use Contoso (`@contoso.com`) only and refer to `"demo tenant"` / `"demo Azure subscription"`. Never commit real tenant/subscription/workspace GUIDs, real UPNs, secrets, customer answers, or env files. Use code formatting only for commands/filenames/identifiers you type, keep one idea per bullet, and put exact version strings only in `docs/tested-with.md`.

