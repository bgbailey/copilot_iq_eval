# Contributing

Contributions are welcome across the quickstart guides, evaluation datasets, custom evaluators, workstation and Fabric notebooks, documentation, and optional deep-dive modules.

By participating in this project, you agree to abide by the [Code of Conduct](./CODE_OF_CONDUCT.md).

## Repository rules

This repository follows `AGENTS.md` and `.github/copilot-instructions.md`:

1. **Use the Evaluations CLI v2 directly.** Call `runevals` (`@microsoft/m365-copilot-eval@preview`) directly — do not wrap it in a Python package (`src/`, `pyproject.toml`) and do not add extra wrapper CLIs.
2. **Keep the footprint lightweight.** Only `.github/workflows/validate.yml` is used for CI. Do not add heavy test frameworks, Dependabot configs, pre-commit hooks, Makefiles, or devcontainers.
3. **Never read private CLI token caches.** Pass `--account <upn>` rather than inspecting `~/.m365-copilot-agent-evals/token_cache.bin`.
4. **Emit valid schema v2 datasets.** Match `schema/v2/eval-document.schema.json` (`SingleTurnEvaluation` enforces `additionalProperties: false`: keep custom metadata in `items[].extensions["com.contoso.eval"]` and grouping labels in `items[].tags`). Keep custom evaluators in `custom-evaluators/` and avoid hardcoded tool names in `evals/`.
5. **No policy giveaways in agent instructions.** Keep SharePoint policy thresholds and the canary mailbox (`variance-desk@contoso.com`) in the generated playbook only, never in `agent/basic/` or `agent/advanced/` instructions.
6. **Non-destructive Fabric operations.** Follow [`microsoft/skills-for-fabric`](https://github.com/microsoft/skills-for-fabric); never delete Fabric workspaces or empty preserved workspace items.
7. **Synthetic hygiene and plain-English docs.** Use Contoso (`@contoso.com`) data only and say `"demo tenant"`. Never commit real tenant/subscription/workspace GUIDs, real UPNs, secrets, or `env/.env.agent` / `env/.env.chat` / `env/.env.*.user`. Keep exact tool versions centralized in [`docs/tested-with.md`](docs/tested-with.md).

## Local checks before opening a PR

- Run `python scripts/validate_repo.py` to check schema v2 validity, Contoso seed math, custom evaluator unit tests, banned legacy strings, zero policy giveaways, Markdown links, and tenant hygiene.
- Build the optional reviewer app (`npm --prefix deep-dives/reviewer-app run build`) after `deep-dives/reviewer-app/` edits.
- Document notable changes in [`CHANGELOG.md`](./CHANGELOG.md).
