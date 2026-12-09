# Tested with

All exact tool versions, schema pins, platform findings, and verification statuses live here so the rest of the documentation stays concise and easy to refresh each month.

**Last verified:** `2026-12-09`

## 1. Tested versions

| Component | Tested version | Notes |
|---|---|---|
| M365 Copilot Evaluations CLI (`@microsoft/m365-copilot-eval`) | `2.0.0-preview2` (`@preview`) | Sole evaluation runner (`runevals`) for both Declarative Agent and Copilot Chat targets. `2.0.0-preview2` is the CLI version; `2.1.0` is the dataset `schemaVersion` (`schema/v2/eval-document.schema.json`), not the CLI version. |
| Node.js | `26.13.0` (minimum `24.12.0`) | Runtime for `runevals` and the optional reviewer app build; check Microsoft's CLI v2 upgrade guide for the latest minimum. |
| Python | `3.12` | Used for Contoso seed generators, custom evaluators, zero-tenant Q12 replay (`scripts/show_q12.py`), contract tests (`tests/`), and the workstation runner notebook. |
| Microsoft Fabric Apps (`@microsoft/rayfin`) | `1.36.2` | Used only by the optional 2-tab reviewer app under `deep-dives/reviewer-app/`. |
| Skills for Fabric (`microsoft/skills-for-fabric`) | `v0.3.23` (`648d308`) | Maintainer reference patterns for semantic models, Spark, Lakehouse, and Eventhouse items (upstream changelog lists `0.3.24`, not yet verified here; customers do not need maintainer tooling). |
| Microsoft Foundry judge | `gpt-5-mini` (`2025-08-07`) | Used with `--judge-backend azure` for built-in judges and Prompty rubrics. |

## 2. Install and verify `runevals`

Windows (PowerShell 7), macOS, or Linux:

```powershell
npm install -g @microsoft/m365-copilot-eval@preview
runevals accept-eula
runevals --version
```

Installing either npm tag replaces the global `runevals` executable. Confirm `runevals --version` reports major version `2` (or run `pwsh -File scripts/preflight.ps1` on Windows).

## 3. CLI v2 verification matrix (`V1`–`V5`, checked `2026-12-08`)

| ID | Behavior checked | Status | Finding and repo design |
|---|---|---|---|
| `V1` | Chat `diagnostics.tool_calls` and retrieval output for built-in Fabric IQ | **Pending live tenant consent** | Chat datasets (`prompts.*.chat.json`) keep `ToolCall*` checks off and score on answers, leaks, citations, and judges until live Chat tool telemetry is observed. |
| `V2` | `runevals` v2 non-TTY JSONL turn logs | **Verified in CLI source** | `console_diagnostics.py` emits JSONL directly on non-TTY stdout. If turn logs are absent in a run, DAX correlation is marked `"unavailable"`. |
| `V3` | `runevals` v2 `--threshold` flag | **Verified absent** | `runevals --help` has no `--threshold` option. The pass/fail gate is computed from results JSON into `gate.json` by `notebooks/run_eval.ipynb` and loaded into Fabric. |
| `V4` | `--account` switching and interactive sign-in | **Pending live multi-user confirmation** | Manual pre-sign-in per test account (`tester.full@contoso.com` and `tester.emea@contoso.com`) is documented in [Step 1 — Set up](../quickstart/1-setup.md). |
| `V5` | Exact `runevals --version` and accepted `schemaVersion` | **Verified** | `runevals --version` reports `2.0.0-preview2` and accepts `schemaVersion: "2.1.0"` (`schema/v2/eval-document.schema.json`). |

## 4. Additional verified platform findings (`2026-12-08`)

1. **`Groundedness` evidence source (`2.0.0-preview2`):** `Groundedness` evaluates against `items[].context` whenever nonblank, falling back to `items[].expected_response` when `context` is empty. Supplying authoritative facts in `context` tests reference faithfulness, not live retrieval.
2. **`custom-evaluators/` folder name is hardcoded:** `runevals` discovers custom code evaluators and `.prompty` rubrics specifically under `custom-evaluators/`. Do not rename the directory.
3. **`RetrievalResult.expected_items` (`ExtractJudge`) on GPT-5 (`2.0.0-preview2`):** `ExtractJudge` still passes legacy `max_tokens` to GPT-5 judge deployments. On GPT-5 judges, use count-only `RetrievalResult` (`min_expected_count: 1`) paired with `Groundedness` (`context`), `LLMRubric`, and `required_terms` / `forbidden_terms`.
4. **Microsoft Foundry vs. direct Azure OpenAI judging:** Microsoft Foundry cloud evaluation scores only the four built-in metrics (`Relevance`, `Coherence`, `Groundedness`, `Similarity`). `LLMRubric` and custom Prompty evaluators (`answer_completeness`) need a direct Azure OpenAI connection or the GitHub Copilot judge (`--judge-backend github-copilot`).

## 5. Live demo-tenant verification status (`2026-12-09`)

> **Offline green vs. live tenant green:** All offline checks (`scripts/validate_repo.py`, `samples/contoso/seed_contoso.py --verify`, `tests/test_eval_contract.py`, `scripts/show_q12.py`, and `EvalScorecard.pbip` validation) pass in CI. Live M365 Copilot A2A validation (`V1`, `V4`, and a scrubbed `live_a2a` cohort) remains open pending tenant-admin WorkIQ Client App consent and an authorized operator run; see [Release checklist](release-checklist.md) for owner-by-owner handoff steps.

| Capability | Status | Evidence / notes |
|---|---|---|
| Offline contract regressions, schema v2.1.0, seed integrity, and Q12 replay | **Verified in CI** | Executable `tests/test_eval_contract.py`, `scripts/validate_repo.py`, `seed_contoso.py --verify`, and `scripts/show_q12.py` pass without credentials. |
| Contoso star schema, DAX truth builds (`nb_build_datasets`), and SharePoint canary playbook publishing | **Verified live** | Verified in our demo tenant via SemPy DAX execution and SharePoint upload. |
| Fabric Lakehouse 3-table core (`runs`, `answers`, `checks`) & 5-table deep-dive loads | **Verified live** | Verified in `eval_lh` with `committed_utc` gating and idempotent upserts. |
| Direct Lake Power BI report (`EvalScorecard`) & 2-tab Rayfin reviewer app deployment | **Verified live** | Verified live in the reviewer-only Fabric workspace. |
| Microsoft Foundry `gpt-5-mini` built-in judges & custom `.prompty` rubric (`--evaluate-only`) | **Verified live** | Verified against demo Azure Foundry project with Entra auth (`az login`). |
| Live end-to-end M365 A2A Copilot Chat & Declarative Agent captures (`capture_mode = "live_a2a"`) | **Pending live tenant run** | Awaits **Tenant Admin** approval of the WorkIQ Client App, **Authorized Operator** 1-prompt Q12 smoke + full 180-prompt run, and **Independent Reviewer** clean-checkout check. All committed captures under `samples/` are honestly labeled `capture_mode = "synthetic_fixture"`. |
