# AGENTS.md

Guidance for coding agents working in `copilot_iq_eval` (Milestone M6 — Work IQ Dev Tools evaluation demo orchestrated in Microsoft Fabric). The engineering plan is in `docs/PLAN-M6-work-iq-demo.md`. Repository rules are in `.github/copilot-instructions.md`.

The earlier `cfeval` Python package (M0–M5) is archived at git tag `v0.3-cfeval` (`git show v0.3-cfeval:<path>`).

## Principles

- **Use Microsoft's supported tools directly (D14):** `wiqd agent eval` (primary) and pinned `@microsoft/m365-copilot-eval` (`runevals`, alternative). Do not build Python wrappers, target registries, or subprocess libraries around either CLI.
- **Teaching repository rules (D25):** Do not add `tests/`, `.github/workflows/`, Dependabot, linters, pre-commit hooks, Makefiles, devcontainers, or Python packages (`src/`, `pyproject.toml`). Keep files concise and favour notebooks, datasets, small custom evaluators, and clear docs.
- **Fabric guidance (D27):** Follow the latest [`microsoft/skills-for-fabric`](https://github.com/microsoft/skills-for-fabric) patterns (`semantic-model-authoring`, `spark-cli`, `git-integration-operations-cli`, `eventhouse-cli`, `e2e-fabric-cost-estimation`). Never delete Fabric workspaces or empty existing workspace contents; pause idle dev/demo capacities under bounded leases.

## Boundaries

### Always

- Use synthetic Contoso data (`@contoso.com`) in every committed file and refer to environments as `"demo tenant"` and `"demo Azure subscription"`.
- Emit schema-valid Evaluations CLI v1 (`1.11.0`) datasets (`SingleTurnEvaluation` has `additionalProperties: false`; place `test_id`, `category`, `access_level`, and `build_id` inside `items[].extensions["com.contoso.eval"]` and labels in `items[].tags`).
- Embed an official-icon diagram from `docs/architecture/` on every documentation page.
- Check `evals/*.json` validity, custom evaluator syntax/behavior, and `app/` TypeScript build (`npm --prefix app run build`) before finishing changes.

### Never

- Read, decrypt, or inspect `~/.m365-copilot-agent-evals/token_cache.bin` or any private MSAL cache.
- Commit tenant IDs, subscription IDs, workspace/item GUIDs, real UPNs, tokens, secrets, real answers, or `env/.env.*.user` files.
- Initialize workspace-wide Fabric Git sync on a populated workspace without explicitly scoping against existing preserved items.
- Delete Fabric workspaces, lakehouses, semantic models, or Eventhouses.

