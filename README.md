# Copilot × IQ Evaluation Accelerator

Evaluate a deployed **Microsoft 365 Copilot declarative agent** grounded in a **Microsoft Fabric semantic model** using one Microsoft-supported path: **Work IQ Dev Tools** (`wiqd agent eval`), the **Microsoft 365 Copilot Evaluations CLI** (`@microsoft/m365-copilot-eval`), **Microsoft Foundry** judges, and **Microsoft Fabric** orchestration (one Lakehouse, two notebooks, one Data Pipeline, and a **Fabric Apps / Rayfin** scorecard).

The accelerator applies Microsoft's eval-driven development loop — **Run evaluations > Analyze results > Improve the agent > Repeat** — to synthetic Contoso (`@contoso.com`) business questions across multiple row-level security (RLS) access levels.

![Evaluate a Copilot agent with Work IQ Dev Tools, orchestrated in Microsoft Fabric](docs/architecture/architecture.png)

> Community teaching accelerator released under the [MIT License](LICENSE). Provided as-is; not an official Microsoft product. All data, accounts, and prompts depict synthetic Contoso (`@contoso.com`) scenarios for a demo tenant and demo Azure subscription. Never delete Fabric workspaces during cleanup — pause idle capacities under bounded leases instead.
>
> Looking for the earlier M0–M5 Python evaluation harness (`cfeval`)? It is archived at git tag [`v0.3-cfeval`](https://github.com/bgbailey/copilot_iq_eval/releases/tag/v0.3-cfeval) (`git show v0.3-cfeval:<path>`).

## Demo Stages

Each stage adds one capability while reusing the same deployed agent, least-privileged test accounts, and Contoso golden questions (see [Plan M6](docs/PLAN-M6-work-iq-demo.md) and [Reference](docs/reference.md)):

| Stage | Guide | Runs On | What You Run | What You Get |
|---|---|---|---|---|
| **0 · Deploy** | [Stage 0: Deploy](docs/stage-0-deploy.md) | Fabric, Microsoft 365 admin, workstation | Contoso semantic model with `FullAccess` & `EMEA` RLS roles, Agent Builder agent, least-privileged `Viewer` test accounts, Copilot credits, Work IQ admin consent, CLI tools | Agent Title ID (`T_...`), signed-in test accounts, clean `wiqd doctor` |
| **1 · First Evaluation** | [Stage 1: First Evaluation](docs/stage-1-first-evaluation.md) | Workstation | `wiqd agent eval` on `evals/starter.json` (`schemaVersion` `1.11.0`) with default `Relevance` and `Coherence` graders | First HTML scorecard from the Evaluations CLI |
| **2 · Correct Answers** | [Stage 2: Correct Answers](docs/stage-2-correct-answers.md) | Workstation, local notebook | Per-access-level datasets with code-only `numeric_match` and `forbidden_terms` graders across 3 repeats via `notebooks/run_eval.ipynb` | Deterministic pass rate per access level with zero judge token cost |
| **3 · LLM Judges** | [Stage 3: LLM Judges](docs/stage-3-llm-judges.md) | Workstation, Azure | Microsoft Foundry judge (`--judge-backend azure`), `Similarity`, `Groundedness`, optional `.prompty` rubric, and `--threshold 0.85` gate | Quality signals alongside numeric correctness and a CI-ready exit code |
| **4 · Fabric Loop** | [Stage 4: Fabric Loop](docs/stage-4-fabric-loop.md) | Fabric, workstation | `nb_build_datasets`, OneLake results upload (`fab cp`), `pl_eval_after_run` (`nb_after_run`), GA Fabric Apps / Rayfin scorecard (`app/`), optional DAX trace | Versioned ground truth, Delta history, `pass^3`, Wilson 95% CI, McNemar comparison, reviewer notes |
| **5 · Improve and Compare** | [Stage 5: Improve and Compare](docs/stage-5-improve-and-compare.md) | Fabric, Agent Builder | Change one lever (Prep data for AI, `agent/instructions.md`, or decoy quarantine), re-run unchanged datasets, compare flips, optional `wiqd agent monitor` | Per-question before-and-after proof that a change improved reliability |

## Prerequisites

- **Demo tenant & Microsoft Fabric:** A Fabric workspace (for example, `Contoso Eval`) on an active capacity (F-SKU or trial), Lakehouse `eval_lh`, and the synthetic Contoso star schema seeded from [`samples/contoso/`](samples/contoso/).
- **Least-privileged test accounts:** Dedicated synthetic Contoso accounts (`tester.full@contoso.com`, `tester.emea@contoso.com`) assigned **Viewer** / Read-only permissions on the workspace and semantic model. RLS does **not** apply to workspace `Admin`, `Member`, or `Contributor` roles.
- **Microsoft 365 Copilot & Work IQ admin setup:** Usage-based Copilot credits billing with a demo spending policy, tenant admin consent for the Work IQ Dev Tools Entra client app (`WORKIQ`), and EULA acceptance.
- **Microsoft Foundry (Stage 3+):** A Foundry project in your demo Azure subscription with a GPT-5 series deployment and `Azure AI Developer` (or `Azure AI User`) RBAC access. Custom `.prompty` evaluators (`answer_completeness`) additionally require Azure OpenAI endpoint variables (`AZURE_AI_OPENAI_ENDPOINT`, `AZURE_AI_API_VERSION`, `AZURE_AI_MODEL_NAME`).
- **Workstation (Windows PowerShell 7):** Node.js `>=24.15`, Work IQ Dev Tools (`wiqd`), Python 3.11+ with `ms-fabric-cli`, `jupyter`, and `pandas`, Azure CLI (`az login` for Stage 3+), and optionally GitHub CLI (`gh auth login --hostname github.com`) if using the Stage 1 GitHub Copilot trial judge.

## Deploy

Follow [Stage 0: Deploy](docs/stage-0-deploy.md) for the full checklist:

1. **Seed the Contoso semantic model:** Export [`samples/contoso/`](samples/contoso/) into `eval_lh`, load `dim_region`, `dim_product`, `dim_date`, and `fact_sales_summary` to Delta tables, author the relationships and core DAX measures, and configure RLS roles `FullAccess` (`AllRegions`) and `EMEA` (`RegionScope`).
2. **Create and share the declarative agent:** In Microsoft 365 Copilot Agent Builder, connect `Contoso Sales`, paste the instructions from [`agent/instructions.md`](agent/instructions.md), share with the `Viewer` test accounts, and record the Title ID (`T_...`) from the Share link.
3. **Configure local environment variables:** Copy [`env/.env.dev.example`](env/.env.dev.example) to gitignored `env/.env.dev.user` (plus local `env/.env.dev` for `M365_TITLE_ID`) and verify `wiqd doctor` and `fab auth login`.
4. **Provision the Fabric loop (Stage 4):** Import the sanitized definitions from [`fabric/`](fabric/) (`eval_lh`, `nb_build_datasets`, `nb_after_run`, `pl_eval_after_run`) without running an unscoped workspace Git sync on populated workspaces, then deploy the GA Fabric Apps scorecard in [`app/`](app/) ([`app/README.md`](app/README.md)) with `npx rayfin up` (see [Stage 4](docs/stage-4-fabric-loop.md)).

## Run

Run `wiqd agent eval` directly from PowerShell or orchestrate multi-account repeats from [`notebooks/`](notebooks/) (`notebooks/run_eval.ipynb`):

```powershell
# Stage 1 — Starter evaluation (default Relevance and Coherence graders)
wiqd agent eval --path . --agent-id "T_<agent-id>" -c evals/starter.json --env dev `
  --account tester.full@contoso.com -o .evals/stage1-full.html

# Stage 2 — Code-only correctness & guardrail checks (per access level and repeat)
wiqd agent eval --path . --agent-id "T_<agent-id>" -c evals/prompts.emea.json --env dev `
  --account tester.emea@contoso.com -o .evals/run-001/emea-r1.json

# Stage 3 — Microsoft Foundry LLM judges with an 85% item pass-rate gate
wiqd agent eval --path . --agent-id "T_<agent-id>" -c evals/prompts.judged.json --env dev `
  --account tester.full@contoso.com --judge-backend azure --threshold 0.85 `
  -o .evals/run-002/full-r1.json

# Standalone Evaluations CLI alternative (pinned npm package)
npx -y --package @microsoft/m365-copilot-eval@latest runevals --prompts-file evals/starter.json `
  --m365-agent-id "T_<agent-id>" --account tester.full@contoso.com --output .evals/stage1-full.html

# Stage 4 — Upload results to OneLake and trigger Fabric analytics
fab cp .evals/run-001/emea-r1.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/emea-r1.json"
fab job run "Contoso Eval.Workspace/pl_eval_after_run.DataPipeline" -P run_id:string=run-001
```

## Costs and Limits

- **Copilot credits:** Every evaluated prompt invokes the deployed declarative agent and consumes usage-based Copilot credits:

  ```text
  prompts_per_cycle = questions × access_levels × repeats
  ```

  For example, 20 questions × 2 access levels × 3 repeats = **120 agent prompts** per full comparison cycle. Set a spending cap in the Microsoft 365 admin center before running multi-repeat loops.
- **LLM judge cost:** Stage 2 (`evaluators_mode: "replace"` with code-only graders) incurs **zero** LLM judge cost. Stage 3 bills token usage to your demo Azure subscription's Foundry / Azure OpenAI deployment.
- **Fabric capacity cost:** Pause idle F-SKU capacities under bounded leases when not running notebooks or viewing the scorecard — **never delete Fabric workspaces**.
- **Key platform limits:**
  - Evaluations run from a signed-in workstation because the CLI authenticates test accounts through the OS auth broker.
  - Current Evaluations CLI runners pass `expected_response` as the evidence input to `Groundedness` (not retrieved documents); include verified ground-truth facts in `expected_response`.
  - Custom `.prompty` evaluators (`answer_completeness`) require Azure OpenAI connection variables (`AZURE_AI_OPENAI_ENDPOINT`, `AZURE_AI_API_VERSION`, `AZURE_AI_MODEL_NAME`); Foundry project variables alone run built-in evaluators only.
  - `--threshold 0.85` evaluates **passed items / total items** (preserving `pass`, `fail`, `partial`, and `error` item states).

See [Reference](docs/reference.md) for dataset schema v1 (`1.11.0`) details, Delta table schemas, platform status dates, and full Microsoft Learn links.

## Responsible AI

- **Synthetic data only:** Every dataset, CSV, and sample result uses fictitious Contoso (`@contoso.com`) records. Never commit real customer prompts, answers, tenant IDs, subscription IDs, GUIDs, or `.env.*.user` files.
- **Identity and credential hygiene:** Select test accounts exclusively with `--account <upn>`. Never inspect, open, or decrypt `~/.m365-copilot-agent-evals/token_cache.bin` or any private MSAL cache.
- **Honest security claims:** `forbidden_terms` is an **output-level guardrail**, not standalone proof of RLS or semantic-model routing. Prove RLS using distinct least-privileged `Viewer` test accounts and, when needed, correlate engine DAX queries in Fabric Workspace Monitoring (`kql/dax_by_test_account.kql` with `--concurrency 1`).
- **Human-in-the-loop review:** Automated code and LLM graders accelerate iteration, while human reviewers inspect edge cases and record sign-off verdicts in the Rayfin scorecard's `Review` view.

Review [TRANSPARENCY_FAQ.md](TRANSPARENCY_FAQ.md) and [SECURITY.md](SECURITY.md) before running evaluations in a shared environment.

## Archived Harness (`v0.3-cfeval`)

The previous M0–M5 Python evaluation harness (`cfeval`), including the Copilot Chat API baseline target, Fabric IQ MCP control arm, Eventhouse telemetry store, and unit/contract test suite, is preserved read-only at git tag [`v0.3-cfeval`](https://github.com/bgbailey/copilot_iq_eval/releases/tag/v0.3-cfeval) (commit `c5c13f2`). Inspect any archived file without switching branches:

```powershell
git show v0.3-cfeval:<path>
```

## Trademarks

This project may contain trademarks or logos for projects, products, or services. Authorized use of Microsoft trademarks or logos is subject to and must follow [Microsoft's Trademark & Brand Guidelines](https://www.microsoft.com/legal/intellectualproperty/trademarks/usage/general). Microsoft, Microsoft 365, Copilot, Microsoft Fabric, Power BI, Microsoft Entra, Microsoft Foundry, and Azure are trademarks of the Microsoft group of companies. Contoso (`@contoso.com`) is a fictional organization used exclusively for synthetic evaluation data.

## Support

See [SUPPORT.md](SUPPORT.md) for self-service diagnostics and issue reporting, [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidelines, [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) for community standards, and [LICENSE](LICENSE) for license terms.


