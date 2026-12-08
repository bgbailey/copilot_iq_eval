# Tested with

All exact tool versions, schema pins, platform findings, and verification statuses live here so the rest of the documentation stays concise and easy to refresh each month.

**Last verified:** `2026-12-08`

## 1. Tested versions

| Component | Tested version | Notes |
|---|---|---|
| M365 Copilot Evaluations CLI (`@microsoft/m365-copilot-eval`) | `2.0.0-preview2` (`@preview`) | Sole evaluation runner (`runevals`) for both Declarative Agent and Copilot Chat targets; accepts `schemaVersion: "2.1.0"` (`schema/v2/eval-document.schema.json`). |
| Node.js | `26.13.0` | Runtime for `runevals` and the optional reviewer app build. |
| Python | `3.12` | Used for Contoso seed generators, custom evaluators, validation script, and workstation runner notebook. |
| Microsoft Fabric Apps (`@microsoft/rayfin`) | `1.36.2` | Used only by the optional 2-tab reviewer app under `deep-dives/reviewer-app/`. |
| Skills for Fabric (`microsoft/skills-for-fabric`) | `v0.3.23` (`648d308`) | Upstream reference patterns for semantic models, Spark, Lakehouse, and Eventhouse items. |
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

## 5. Live demo-tenant verification status (`2026-12-08`)

| Capability | Status | Evidence / notes |
|---|---|---|
| Contoso star schema, DAX truth builds (`nb_build_datasets`), and SharePoint canary playbook publishing | **Verified live** | Verified in our demo tenant via SemPy DAX execution and SharePoint upload. |
| Fabric Lakehouse 3-table core (`runs`, `answers`, `checks`) & 5-table deep-dive loads | **Verified live** | Verified in `eval_lh` with `committed_utc` gating and idempotent upserts. |
| Direct Lake Power BI report (`EvalScorecard`) & 2-tab Rayfin reviewer app deployment | **Verified live** | Verified live in the reviewer-only Fabric workspace. |
| Microsoft Foundry `gpt-5-mini` built-in judges & custom `.prompty` rubric (`--evaluate-only`) | **Verified live** | Verified against demo Azure Foundry project with Entra auth (`az login`). |
| Live end-to-end M365 A2A Copilot Chat & Declarative Agent captures (`capture_mode = "live_a2a"`) | **Open** | Pending tenant-admin approval of the **Admin-approved WorkIQ Client App** per the Evaluations CLI admin instructions. All committed captures under `samples/` are transparently labeled `capture_mode = "synthetic_fixture"` until a scrubbed live capture is committed. |
