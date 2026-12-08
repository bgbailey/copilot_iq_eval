# Copilot × IQ Evaluation Accelerator

Evaluate a deployed **Cross-IQ Microsoft 365 Copilot declarative agent** (`Contoso Commercial Insights`, [`agent/appPackage/`](agent/appPackage/)) grounded across **Work IQ SharePoint** (`Contoso_Commercial_Governance_Playbook.docx` vs. decoy `Sales_Sandbox_Draft_FY2025.docx`) and **Fabric IQ** (`fabricaihub/integrations/m365` dynamic MCP `AskPowerBI` over certified `Contoso Sales` vs. decoy `Sales Sandbox`). The accelerator uses one Microsoft-supported path: **Work IQ Dev Tools** (`@microsoft/wiqd@1.2.0-preview.1`), **Evaluations CLI v2** (`@microsoft/m365-copilot-eval@2.0.0-preview2`, `schemaVersion: "2.1.0"`), a **3-tier judge progression** (`$0` Deterministic → GitHub Copilot Judge → Azure / Microsoft Foundry), and **Microsoft Fabric** orchestration (`eval_lh` with `eval_spans` Call Graph + a 4-tab **Fabric Apps / Rayfin** scorecard).

The accelerator applies Microsoft's eval-driven development loop — **Run evaluations > Analyze results > Improve the agent > Repeat** — to a 28-row `Perceive-Reason-Act` (PRA) golden suite (`Q01`–`Q14` across `full_access` and `emea` row-level security roles) using synthetic Contoso (`@contoso.com`) data.

![Evaluate a Copilot agent with Work IQ Dev Tools, orchestrated in Microsoft Fabric](docs/architecture/architecture.png)

> Community teaching accelerator released under the [MIT License](LICENSE). Provided as-is; not an official Microsoft product. All data, accounts, and prompts depict synthetic Contoso (`@contoso.com`) scenarios for a demo tenant and demo Azure subscription. Never delete Fabric workspaces during cleanup — pause idle capacities under bounded leases instead.
>
> Looking for the earlier M0–M5 Python evaluation harness (`cfeval`)? It is archived at git tag [`v0.3-cfeval`](https://github.com/bgbailey/copilot_iq_eval/releases/tag/v0.3-cfeval) (`git show v0.3-cfeval:<path>`).

## Architecture Highlights

- **Cross-IQ Declarative Agent ([`agent/appPackage/`](agent/appPackage/) & [`agent/m365agents.yml`](agent/m365agents.yml)):** Source-controlled Declarative Agent `v1.9` package (alongside a no-code Agent Builder option) combining **Work IQ SharePoint** (`OneDriveAndSharePoint` scoped to `Contoso_Commercial_Governance_Playbook.docx` policies `FIN-GOV-204` & `DISC-TIER-2` vs. uncertified decoy `Sales_Sandbox_Draft_FY2025.docx`) and **Fabric IQ** (`https://api.fabric.microsoft.com/v1/mcp/fabricaihub/integrations/m365` dynamic MCP `AskPowerBI` over certified `Contoso Sales` vs. stale `$11.40M` decoy `Sales Sandbox`).
- **Evaluations CLI v2 (`@microsoft/m365-copilot-eval@2.0.0-preview2`, `schemaVersion: "2.1.0"`):** PRA (`Perceive-Reason-Act`) test sets under [`evals/`](evals/) opting into `diagnostics.retrieval_executions` and `diagnostics.tool_calls` (including captured MCP `inputs.arguments`), `context`-backed `Groundedness`, weighted `LLMRubric` assertions, and automatic `M365_COPILOT_EVAL_PATH` / `~/.wiqd/eval-versions/` resolution.
- **3-Tier Evaluation Progression (Without Azure/Foundry vs. With Azure/Foundry):**
  - **Tier 1 — Deterministic & Telemetry (`$0` LLM judge cost):** `numeric_match`, `forbidden_terms`, `Citations`, `RetrievalQuery`, count-only `RetrievalResult`, `ToolCallSelection`, and `ToolCallExecution`.
  - **Tier 2 — GitHub Copilot Judge (`--judge-backend github-copilot`, no Azure setup):** Adds built-in `Relevance`, `Coherence`, `Similarity`, `context`-backed `Groundedness`, `LLMRubric`, and `RetrievalResult` extract entailment for zero-Azure developer workflows.
  - **Tier 3 — Azure / Microsoft Foundry (`--judge-backend azure`):** Unlocks custom `.prompty` `answer_completeness`, tenant Entra RBAC & Azure data boundary, pinned judge deployment (`gpt-5-mini`), and Foundry cloud evaluation runs — replayable side by side with `runevals --evaluate-only` on the frozen EMEA cohort in [`samples/captured/`](samples/captured/).
- **End-to-End Call Graph & DAX Correlation (`eval_spans` + 4-Tab Rayfin Scorecard):** Workstation sidecar client-clock turn windows (`turn_timings.json`) correlate with Fabric Workspace Monitoring `SemanticModelLogs` (`correlation_status`, interval-unioned `attributed_fabric_dax_ms` vs. `non_dax_turn_elapsed_ms`, and separate VertiPaq `fabric_cpu_ms`), preserving **CLI Answer Verdicts (`answer_cli`)** strictly separate from **Post-Run Artifact Audit Verdicts (`artifact_postrun`)** across the 4-tab scorecard (`Runs`, `Call Graph & Grounding`, `Questions`, `Review`).

## Demo Stages

Each stage adds one capability while reusing the same deployed Cross-IQ agent (`T_CONTOSO_COMMERCIAL_INSIGHTS`), least-privileged test accounts, and 28-row Contoso PRA golden dataset (see [Reference](docs/reference.md)):

| Stage | Guide | Runs On | What You Run | What You Get |
|---|---|---|---|---|
| **0 · Deploy** | [Stage 0: Deploy](docs/stage-0-deploy.md) | Fabric, M365 admin, workstation | `Contoso Sales` (RLS `FullAccess` & `EMEA`) + `Sales Sandbox` decoy, SharePoint playbook & draft `.docx`, `agent/appPackage/` (or Agent Builder), `Enable-WorkIQToolsForTenant.ps1`, CLI v2 (`~/.wiqd/eval-versions/`) | Agent Title ID (`T_CONTOSO_COMMERCIAL_INSIGHTS`), signed-in `Viewer` test accounts, clean `wiqd doctor` |
| **1 · First Evaluation** | [Stage 1: First Evaluation](docs/stage-1-first-evaluation.md) | Workstation | `wiqd agent eval` on `evals/starter.json` (`schemaVersion: "2.1.0"`, 5 Cross-IQ PRA items) with default `Relevance` & `Coherence` | First HTML scorecard and understanding of PRA + opt-in `diagnostics` |
| **2 · Correct Answers** | [Stage 2: Correct Answers](docs/stage-2-correct-answers.md) | Workstation, local notebook | 28-row `evals/golden_questions.csv` (`Q01`–`Q14` × 2 roles), Tier 1 deterministic + telemetry checks (`$0` judge cost) across 3 repeats via `notebooks/run_eval.ipynb` | Per-access pass rate, captured A2A `diagnostics`, and sidecar `turn_timings.json` |
| **3 · LLM Judges** | [Stage 3: LLM Judges](docs/stage-3-llm-judges.md) | Workstation, GitHub Copilot or Azure | Tier 1 (`$0`) vs. Tier 2 (`github-copilot`) vs. Tier 3 (`azure` Foundry + `.prompty` `answer_completeness`), `prompts.{full_access,emea}.judged.json`, `--evaluate-only` on `samples/captured/`, `--threshold 0.85` | 3-tier catch comparison, `context`-backed `Groundedness`, and a CI-ready exit code |
| **4 · Fabric Loop** | [Stage 4: Fabric Loop](docs/stage-4-fabric-loop.md) | Fabric, workstation | `nb_build_datasets`, `fab cp` (`*.json` + `turn_timings.json`), `pl_eval_after_run` (`nb_after_run`), 5 Delta tables (`eval_spans`), `SemanticModelLogs` DAX union, 4-tab Rayfin scorecard (`app/`) | End-to-end 5-layer Call Graph, separate `answer_cli` vs. `artifact_postrun` verdicts, `pass^3`, Wilson CI, McNemar `p` |
| **5 · Improve and Compare** | [Stage 5: Improve and Compare](docs/stage-5-improve-and-compare.md) | Fabric, `agent/appPackage/` / Agent Builder | Quarantine `Sales Sandbox` & `Sales_Sandbox_Draft_FY2025.docx`, `Prep data for AI`, or tune `agent/appPackage/instruction.txt`; re-run unchanged datasets; optional `wiqd agent monitor` | Paired Answer Pass Rate flips (`McNemar p`) **and** Artifact Audit flips (`0` decoy spans in `eval_spans`) |

## Prerequisites

- **Demo tenant & Microsoft Fabric:** Two workspaces on an active capacity (F-SKU or trial) — a **model workspace** (`Contoso Models` holding `Contoso Sales` and optional `Sales Sandbox` decoy) and a **reviewer-only workspace** (`Contoso Eval` holding `eval_lh`, notebooks, pipeline, and scorecard) — plus a SharePoint library hosting the generated `.docx` corpus from [`samples/contoso/`](samples/contoso/).
- **Least-privileged test accounts:** Dedicated synthetic Contoso accounts (`tester.full@contoso.com`, `tester.emea@contoso.com`) assigned item-level **Read** / `Viewer` permissions on the semantic model and SharePoint documents (never workspace `Admin`, `Member`, or `Contributor`, which bypass RLS, and zero access to `Contoso Eval`).
- **Microsoft 365 Copilot & Work IQ admin setup:** Usage-based Copilot credits billing with a demo spending cap, tenant admin consent via `Enable-WorkIQToolsForTenant.ps1` (`ea9ffc3e-8a23-4a7d-836d-234d7c7565c1` + `WORKIQ`), and EULA acceptance.
- **LLM Judge (Stage 3 — Tier 2 or Tier 3):**
  - **Without Azure/Foundry (Tier 2):** GitHub CLI (`gh auth login --hostname github.com`) for `--judge-backend github-copilot` on synthetic Contoso trials.
  - **With Azure/Foundry (Tier 3):** A Microsoft Foundry project in your demo Azure subscription with a pinned GPT-5 deployment (`gpt-5-mini`), `Azure AI Developer` (or `Azure AI User`) RBAC, `AZURE_AI_PROJECT_ENDPOINT` + `AZURE_AI_MODEL_NAME`, plus `AZURE_AI_OPENAI_ENDPOINT` + `AZURE_AI_API_VERSION` for custom `.prompty` (`answer_completeness`) and Prompty-backed rubrics.
- **Workstation (Windows PowerShell 7):** Node.js `>=24.15`, Work IQ Dev Tools (`@microsoft/wiqd@1.2.0-preview.1`), Evaluations CLI v2 (`@microsoft/m365-copilot-eval@2.0.0-preview2` in `~/.wiqd/eval-versions/2.0.0-preview2`), Python 3.11+ with `ms-fabric-cli`, `jupyter`, and `pandas`, and Azure CLI (`az login` for Tier 3).

## Deploy

Follow [Stage 0: Deploy](docs/stage-0-deploy.md) for the complete setup:

1. **Seed the Contoso semantic model, SharePoint playbook, and decoys:** Run `python samples/contoso/seed_contoso.py --out-dir build/contoso-lakehouse-seed` (certified CSVs + `decoy_tables/fact_sales_sandbox.csv`) and `python samples/contoso/build_sharepoint_docs.py --out-dir build/contoso-sharepoint-docs` (`Contoso_Commercial_Governance_Playbook.docx` + `Sales_Sandbox_Draft_FY2025.docx`), then configure `Contoso Sales` RLS roles (`FullAccess` and `EMEA`).
2. **Deploy the Cross-IQ declarative agent:** Provision [`agent/appPackage/`](agent/appPackage/) via [`agent/m365agents.yml`](agent/m365agents.yml) (or configure the equivalent agent in Agent Builder), share with `tester.full@contoso.com` and `tester.emea@contoso.com`, and record `M365_TITLE_ID` (`T_CONTOSO_COMMERCIAL_INSIGHTS`).
3. **Configure local environment & CLI v2:** Copy [`env/.env.dev.example`](env/.env.dev.example) to gitignored `env/.env.dev` (`--env dev` loads `env/.env.dev` + optional `env/.env.local.user`), install `@microsoft/m365-copilot-eval@preview` under `~/.wiqd/eval-versions/2.0.0-preview2` (or set `M365_COPILOT_EVAL_PATH`), and verify `wiqd doctor` and `fab auth login`.
4. **Provision the Fabric loop & 4-tab scorecard (Stage 4):** Deploy only the four allowlisted items in [`fabric/`](fabric/) (`eval_lh`, `nb_build_datasets`, `nb_after_run`, `pl_eval_after_run`) into your reviewer-only workspace, then publish [`app/`](app/) ([`app/README.md`](app/README.md)) with `npx rayfin up`.

## Run

Run `wiqd agent eval` / `runevals` from PowerShell or orchestrate multi-account repeats and `turn_timings.json` capture in [`notebooks/run_eval.ipynb`](notebooks/run_eval.ipynb):

```powershell
# Point wiqd at Evaluations CLI v2 (2.0.0-preview2, schemaVersion 2.1.0)
$env:M365_COPILOT_EVAL_PATH = "$HOME\.wiqd\eval-versions\2.0.0-preview2\node_modules\.bin\runevals.cmd"

# Stage 1 — Cross-IQ starter evaluation (5 PRA items; default Relevance & Coherence)
wiqd agent eval --path . --agent-id "T_CONTOSO_COMMERCIAL_INSIGHTS" -c evals/starter.json --env dev `
  --account tester.full@contoso.com -o .evals/stage1-full.html

# Stage 2 — Tier 1 deterministic + telemetry checks ($0 judge cost; --concurrency 1 for DAX correlation)
wiqd agent eval --path . --agent-id "T_CONTOSO_COMMERCIAL_INSIGHTS" -c evals/prompts.emea.json --env dev `
  --account tester.emea@contoso.com --concurrency 1 -o .evals/run-001/emea-r1.json

# Stage 3 (Tier 2, no Azure) — GitHub Copilot judge on EMEA Cross-IQ suite
wiqd agent eval --path . --agent-id "T_CONTOSO_COMMERCIAL_INSIGHTS" -c evals/prompts.emea.judged.json --env dev `
  --account tester.emea@contoso.com --judge-backend github-copilot --threshold 0.85 `
  -o .evals/run-002/emea-r1.json

# Stage 3 (Tier 3, Azure / Microsoft Foundry) — GPT-5 judge + custom .prompty answer_completeness
wiqd agent eval --path . --agent-id "T_CONTOSO_COMMERCIAL_INSIGHTS" -c evals/prompts.emea.judged.json --env dev `
  --account tester.emea@contoso.com --judge-backend azure --threshold 0.85 `
  -o .evals/run-003/emea-r1.json

# Stage 3 (Offline 3-Tier Demo) — Re-score frozen EMEA responses with 0 Copilot credits
npx -y --package @microsoft/m365-copilot-eval@2.0.0-preview2 runevals `
  --evaluate-only samples/captured/emea-captured-tier3-foundry.json --judge-backend azure --env dev `
  --output .evals/captured-tier3.html

# Stage 4 — Upload results + sidecars to OneLake and trigger post-run Call Graph & DAX analytics
fab cp .evals/run-001/emea-r1.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/emea-r1.json"
fab cp .evals/run-001/turn_timings.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/turn_timings.json"
fab cp .evals/run-001/run_manifest.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/run_manifest.json"
fab job run "Contoso Eval.Workspace/pl_eval_after_run.DataPipeline" -P run_id:string=run-001
```

## Costs and Limits

- **Copilot credits:** Every live evaluated prompt invokes the deployed declarative agent and bills usage-based Copilot credits:

  ```text
  prompts_per_cycle = 14 questions × 2 access_levels × 3 repeats = 84 prompts/cycle
  ```

  Offline replay (`runevals --evaluate-only`) bills **`0` Copilot prompts**. Set a spending cap in the Microsoft 365 admin center before running multi-repeat loops.
- **3-Tier LLM judge cost:** Tier 1 (`evaluators_mode: "replace"`) incurs **`$0` LLM judge cost**. Tier 2 (`--judge-backend github-copilot`) uses your GitHub Copilot judge entitlement without Azure setup. Tier 3 (`--judge-backend azure`) bills tokens to your demo Azure subscription's Foundry / Azure OpenAI deployment.
- **Fabric capacity cost:** Pause idle F-SKU capacities under bounded leases when not running notebooks or viewing the scorecard — **never delete Fabric workspaces**.
- **Key platform limits:**
  - Evaluations run from a signed-in workstation because the CLI authenticates test accounts through the OS auth broker.
  - CLI v2 (`2.1.0`) `Groundedness` evaluates against nonblank `items[].context` (falling back to `expected_response` when `context` is empty), and `diagnostics` (`retrieval_executions`, `tool_calls`) are opt-in — emitted only when `Retrieval*` or `ToolCall*` evaluators resolve.
  - Custom `.prompty` evaluators (`answer_completeness`) and Prompty-backed rubrics on `--judge-backend azure` require `AZURE_AI_OPENAI_ENDPOINT`, `AZURE_AI_API_VERSION`, and `AZURE_AI_MODEL_NAME` alongside Foundry project variables.
  - `SemanticModelLogs` has no Copilot A2A conversation ID; `nb_after_run` performs honest windowed correlation (`--concurrency 1`, `turn_timings.json`) using clipped interval-union DAX wall time (`attributed_fabric_dax_ms`), separate VertiPaq CPU time (`fabric_cpu_ms`), and explicit `ambiguous_overlap` refusal when windows collide.

See [Reference](docs/reference.md) for CLI v2 (`2.1.0`) wire-vs-saved diagnostics, the 5-table `eval_lh` schema, prompt budgets, and platform status (`2026-12-07`).

## Responsible AI

- **Synthetic data only:** Every dataset, CSV, `.docx` generator, and captured sample uses fictitious Contoso (`@contoso.com`) records (`T_CONTOSO_COMMERCIAL_INSIGHTS`, `00000000-0000-0000-0000-000000000101`). Never commit real customer prompts, answers, tenant IDs, subscription IDs, GUIDs, `env/.env.dev`, or `.env.*.user` files.
- **Identity and credential hygiene:** Select test accounts exclusively with `--account <upn>`. Never inspect, open, or decrypt `~/.m365-copilot-agent-evals/token_cache.bin` or any private MSAL cache.
- **Separate Answer vs. Artifact Verdicts:** `forbidden_terms` is an **output-level guardrail**, not standalone proof of RLS or certified routing. `nb_after_run` keeps CLI answer scores (`layer = "answer_cli"`) strictly separate from post-run SharePoint URL, retrieval-hit, semantic-model routing, and `ExecutingUser` DAX checks (`layer = "artifact_postrun"`, [`kql/dax_by_test_account.kql`](kql/dax_by_test_account.kql)).
- **Human-in-the-loop review:** Automated code, telemetry, and LLM graders accelerate iteration, while human reviewers inspect the 5-layer Call Graph and record sign-off verdicts (`ReviewNote`) in the Rayfin scorecard's `Review` tab.

Review [TRANSPARENCY_FAQ.md](TRANSPARENCY_FAQ.md) and [SECURITY.md](SECURITY.md) before running evaluations in a shared environment.

## Archived Harness (`v0.3-cfeval`)

The previous M0–M5 Python evaluation harness (`cfeval`), including the Copilot Chat API baseline target, Fabric IQ MCP control arm, Eventhouse telemetry store, and unit/contract test suite, is preserved read-only at git tag [`v0.3-cfeval`](https://github.com/bgbailey/copilot_iq_eval/releases/tag/v0.3-cfeval) (commit `c5c13f2`). Inspect any archived file without switching branches:

```powershell
git show v0.3-cfeval:<path>
```

## Trademarks

This project may contain trademarks or logos for projects, products, or services. Authorized use of Microsoft trademarks or logos is subject to and must follow [Microsoft's Trademark & Brand Guidelines](https://www.microsoft.com/legal/intellectualproperty/trademarks/usage/general). Microsoft, Microsoft 365, Copilot, SharePoint, Microsoft Fabric, Power BI, Microsoft Entra, Microsoft Foundry, and Azure are trademarks of the Microsoft group of companies. Contoso (`@contoso.com`) is a fictional organization used exclusively for synthetic evaluation data.

## Support

See [SUPPORT.md](SUPPORT.md) for self-service diagnostics and issue reporting, [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidelines, [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) for community standards, and [LICENSE](LICENSE) for license terms.


