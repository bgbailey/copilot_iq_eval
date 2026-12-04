# Contributing

Contributions are welcome across evaluation datasets, compact custom evaluators, workstation/Fabric notebooks, documentation, architecture diagrams, and the Rayfin scorecard (`app/`).

By participating in this project, you agree to abide by the [Code of Conduct](./CODE_OF_CONDUCT.md).

## Teaching-Repository Rules (M6)

This repository follows [`docs/PLAN-M6-work-iq-demo.md`](docs/PLAN-M6-work-iq-demo.md) and `.github/copilot-instructions.md`:

1. **Use Microsoft's supported CLI directly.** Invoke `wiqd agent eval` (primary) or pinned `npx -y --package @microsoft/m365-copilot-eval@latest runevals` (alternative) directly — do not add a Python wrapper package or subprocess library around either CLI.
2. **Keep the footprint lightweight.** Do not add `tests/`, `.github/workflows/`, Dependabot configs, pre-commit configs, Makefiles, devcontainers, or Python packaging (`src/`, `pyproject.toml`).
3. **Never read private CLI token caches.** Pass `--account <upn>` rather than inspecting `~/.m365-copilot-agent-evals/token_cache.bin`.
4. **Emit valid schema-v1 (`1.11.0`) datasets.** `SingleTurnEvaluation` enforces `additionalProperties: false`: store `test_id`, `category`, `access_level`, and `build_id` inside `items[].extensions["com.contoso.eval"]` and grouping labels in `items[].tags`.
5. **Non-destructive Fabric operations.** Follow [`microsoft/skills-for-fabric`](https://github.com/microsoft/skills-for-fabric); never delete Fabric workspaces or empty preserved workspace items.
6. **Synthetic hygiene & diagrams.** Use Contoso (`@contoso.com`) data only and say `"demo tenant"`. Never commit real tenant IDs, workspace/item GUIDs, UPNs, secrets, or `env/.env.*.user`. Every documentation page embeds one of the official-icon diagrams in `docs/architecture/`.

## Local Sanity Checks Before Opening a PR

- Run `python samples/contoso/seed_contoso.py --verify` to confirm `evals/golden_questions.csv` matches the Contoso CSV tables.
- Validate any modified `evals/*.json` against the Evaluations CLI v1 JSON Schema (`1.11.0`).
- Build the Rayfin scorecard (`npm --prefix app run build`) after `app/` edits.
- Check that every relative link and embedded diagram in `README.md` and `docs/*.md` resolves cleanly and that zero real GUIDs or non-Contoso emails appear in the diff.
- Document notable changes in [`CHANGELOG.md`](./CHANGELOG.md).


