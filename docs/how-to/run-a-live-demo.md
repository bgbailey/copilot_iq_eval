# Run a Live Demo Walkthrough

This scripted walkthrough presents the **3-Stage Customer Maturity Narrative ("Crawl → Walk → Run")** in a demo tenant (`contoso.com`), reusing the exact same Contoso golden questions from zero-infrastructure Q&A automation through semantic model AI-readiness tuning to continuous governance in the **GA Fabric Apps (`@microsoft/rayfin`)** scorecard.

> **Workspace lifecycle guardrail**: Reuse existing Fabric workspaces, semantic models, and reports across every stage. Never delete Fabric workspaces during demo resets or teardown—control compute spend with bounded capacity leases and capacity pause when idle.

## 3-Stage Demo Progression ("Crawl → Walk → Run")

![Three-stage evaluation journey on Microsoft Fabric](../architecture/adoption-stages.png)

| Stage | Notebook | What It Proves | Infrastructure Needed |
|---|---|---|---|
| **00 Offline Quickstart** | [`notebooks/00_offline_quickstart.ipynb`](../../notebooks/00_offline_quickstart.ipynb) | Simulated `untuned` vs `tuned` grading, paired McNemar stats, and single-file HTML5 report in 60 seconds. | Local Python only (`--mock`). |
| **Stage 1 — Crawl** *(Basic Scheduled Q&A Automation)* | [`notebooks/01_stage1_basic_qa_automation.ipynb`](../../notebooks/01_stage1_basic_qa_automation.ipynb) | Simple M365 Copilot Chat + Semantic Model Q&A table loop, deterministic value/citation grading, Lakehouse Delta output, and Fabric Notebook Schedule with delegated Key Vault token caveats. | M365 Copilot test user + Lakehouse (**zero Eventhouse, zero Foundry**). |
| **Stage 2 — Walk** *(Semantic Model & Fabric IQ AI-Readiness Tuning)* | [`notebooks/02_stage2_ai_readiness_tuning.ipynb`](../../notebooks/02_stage2_ai_readiness_tuning.ipynb) | Quantifies `untuned` vs `tuned` (`CustomInstructions`, `VerifiedAnswers`, author-defined `Topics`, decoy quarantine) with `SemanticModelLogs` DAX proof, GA Fabric IQ MCP (`X-Variants: Fabric.Routing.FabricIQ.V2`) control arm, and completeness-checked `cfeval compare` & `cfeval gate`. | Stage 1 + Workspace Monitoring (`SemanticModelLogs`) + optional GA Fabric IQ MCP. |
| **Stage 3 — Run** *(Continuous Eval, Agent CLI & Full-BaaS GA Fabric Apps Scorecard)* | [`notebooks/03_stage3_continuous_eval_and_foundry.ipynb`](../../notebooks/03_stage3_continuous_eval_and_foundry.ipynb) | Publishes multi-run telemetry to Eventhouse + OneLake shortcuts + `cfeval sync-sql`, powers the Full-BaaS GA Rayfin Scorecard (`Compare` & Gate tab, `@entity` `ReviewNote` sign-offs, `UserDataFunctions` async notebook trigger & SQL sync, delegated `fabric-semanticmodel` live `referenceDax` verification), evaluates deployed declarative agents via **Work IQ Dev Tools (`wiqd agent eval`) / `--target m365-agent`** (`@microsoft/m365-copilot-eval@1.19.0`, schema `1.11.0`, self-contained [`cfeval_deterministic`](../../samples/m365-copilot-eval/custom-evaluators/)), plus optional Foundry Judge. | Stage 2 + Telemetry Eventhouse + GA Fabric Apps (`app/`) + optional Work IQ Dev Tools (`wiqd`) / Foundry project. |

> **Zero-tenant dry run**: Rehearse the entire Walk/Run diff offline in under 10 seconds using `--mock --profile untuned` and `--mock --profile tuned` before running live in your demo tenant.

## Before You Start (15 Minutes Ahead)

1. Verify your demo-tenant capacity is active and complete [Prerequisites](../get-started/prerequisites.md) (`eval.tester@contoso.com` signed in via `cfeval login`, Workspace Monitoring active for Stage 2+).
2. Seed the Contoso star schema (`samples/contoso/README.md`) or prepare your target `Core Sales` semantic model plus an uncertified `Sales Sandbox` decoy model.
3. Run preflight, trace probes, and a reference-DAX check so authentication, Eventhouse connections, and Direct Lake semantic models are warm in memory (especially right after resuming a paused demo Fabric capacity):
   ```bash
   cfeval doctor --strict --verify-tokens
   cfeval trace probe
   cfeval golden-refresh --golden data/golden/contoso-smoke.yaml
   ```
4. *(Optional, Stage 3)* If you want the hosted GA Fabric Apps scorecard to start from a clean 6-run progression history before a live walkthrough, reset the telemetry Eventhouse row data in place (preserving tables, functions, and shortcuts) and sync the Lakehouse SQL analytics endpoint:
   ```bash
   python tools/setup_demo.py --env .env --reset-baseline --apply
   ```

## Stage 1 ("Crawl"): Basic Scheduled Q&A Automation

Start with [`notebooks/01_stage1_basic_qa_automation.ipynb`](../../notebooks/01_stage1_basic_qa_automation.ipynb) for teams that want repeatable Q&A tracking without deploying an Eventhouse or Microsoft Foundry:

* Loop over the Contoso golden table against M365 Copilot Chat (`copilot-chat`, `--no-trace`), apply deterministic unit-aware `value` and `artifact` checks, and write results to a Lakehouse Delta table (`citations-only` tier).
* Attach a **Fabric Notebook Schedule** for nightly or weekly checks, noting the delegated-auth caveat: because `/beta/copilot/conversations` (`R1`/`R2`) rejects app-only service principals, scheduled automation requires managed delegated token renewal via Azure Key Vault rather than a service principal secret.

## Stage 2 ("Walk"): Semantic Model & Fabric IQ AI-Readiness Tuning

Walk through [`notebooks/02_stage2_ai_readiness_tuning.ipynb`](../../notebooks/02_stage2_ai_readiness_tuning.ipynb) (or the CLI commands below) to prove that semantic model governance measurably moves accuracy and routing.

### Step 2.1: Capture the Untuned Baseline Run

```bash
cfeval run \
  --golden data/golden/contoso-smoke.yaml \
  --run-id demo-baseline \
  --name "Demo Baseline"

cfeval report runs/demo-baseline --out runs/demo-baseline/report.html
```

Highlight three concrete failure modes in `runs/demo-baseline/report.html`:

* **Ambiguous measure selection (`value` gate `FAIL`)**: Copilot picks `Net Revenue` (`$11.95M`) when asked for total revenue (`$12.84M` gross) because neither measure has business instructions or synonyms.
* **Decoy routing (`artifact` / `model` gate `FAIL`)**: Unqualified prompts touch `Sales Sandbox` instead of `Core Sales`, exposed immediately by `SemanticModelLogs` (`RoutingEvidence = engine+citations`).
* **Missing time-intelligence context**: YoY or margin basis-point prompts fail or produce inconsistent DAX across trials.

### Step 2.2: Apply Semantic Model AI-Readiness Improvements

In Power BI / Microsoft Fabric on the `Core Sales` semantic model (see [Semantic model AI readiness](https://github.com/microsoft/skills-for-fabric/blob/main/skills/semantic-model-authoring/references/semantic-model-ai-readiness.md) and [Copilot settings for semantic models](https://learn.microsoft.com/en-us/power-bi/create-reports/copilot-semantic-models)):

1. **Author `CustomInstructions`, `VerifiedAnswers`, and model `Topics`**: Configure **Prep data for AI** with fiscal-calendar (`FY2025`) conventions and KPI definitions in `CustomInstructions`, register curated `VerifiedAnswers` for recurring executive questions, and define semantic model **Topics** so domain concepts route cleanly.
2. **Add clear measure descriptions and synonyms** distinguishing `Gross Revenue` (default top-line revenue before discounts/returns) from `Net Revenue`, and **hide technical surrogate keys and raw fact columns** so Copilot aggregates governed DAX measures.
3. **Quarantine decoys**: Mark `Core Sales` as **Certified / Promoted** and disable Copilot discovery on stale `Sales Sandbox` workspaces or models (`R10`).

### Step 2.3: Run the Tuned Candidate, MCP Control Arm, and Completeness-Checked Comparison

Re-run the identical golden suite, optionally run the **GA Fabric IQ MCP Server** (`https://fabriciq.svc.cloud.microsoft/v1/mcp/fabriciq`, `X-Variants: Fabric.Routing.FabricIQ.V2`) control arm to separate semantic-model metadata readiness from M365 Chat orchestration, and run completeness-checked comparison and gating:

```bash
cfeval run \
  --golden data/golden/contoso-smoke.yaml \
  --run-id demo-tuned \
  --name "Demo Tuned"

cfeval compare \
  --baseline runs/demo-baseline \
  --candidate runs/demo-tuned \
  --md-out runs/demo-comparison.md

cfeval gate runs/demo-tuned \
  --baseline runs/demo-baseline \
  --junit runs/demo-tuned/junit.xml \
  --summary-md runs/demo-tuned/gate-summary.md

cfeval report runs/demo-tuned --baseline runs/demo-baseline --out runs/demo-tuned/report.html
```

Walk stakeholders through `runs/demo-comparison.md` and `report.html`:

* Confirm full question-set pairing (`paired_count == N`, zero missing baseline/candidate IDs), discordant improvements (`FAIL -> PASS`) with **zero regressions** (`PASS -> FAIL = 0`), and the exact paired McNemar $p$-value.
* Inspect captured `QueryEnd` DAX in `FabricIqQuery` proving `Core Sales` executed cleanly (`DaxErrorCount == 0`) and `Sales Sandbox` was avoided.

## Stage 3 ("Run"): Continuous Evaluation & Full-BaaS GA Fabric Apps Scorecard

Open [`notebooks/03_stage3_continuous_eval_and_foundry.ipynb`](../../notebooks/03_stage3_continuous_eval_and_foundry.ipynb) to operationalize continuous evaluation across teams:

1. **Publish to Eventhouse & refresh SQL analytics endpoint**:
   ```bash
   cfeval publish runs/demo-tuned --sync-sql
   ```
   *(Or run a single-command bounded rehearsal that verifies exact seven-table Eventhouse and five-table SQL publication counts and auto-refreshes `SQL_ENDPOINT_ID` once OneLake Delta commits arrive: `python tools/rehearse_demo.py --env .env --run-id demo-live-01 --max-questions 8 --max-judge-calls 24`—budgeting up to `3 * N` judge calls.)*
2. **Walk through the GA Fabric Apps (`@microsoft/rayfin`) Scorecard**:
   * **Overview & Runs tabs**: Multi-run pass-rate trends, Wilson 95% CIs, observed all-attempt pass rate vs `pass^k`, and routing matrices backed by the read-only `fabric-sqlanalytics` connector.
   * **Compare & Gate tab**: Completeness-checked baseline-vs-candidate diffs and release gate thresholds.
   * **Questions tab**: Live `referenceDax` verification via the delegated `fabric-semanticmodel` (`executeQuery`, viewer SSO/RLS) connector and persistent `@entity()` `ReviewNote` reviewer sign-offs (`@role` policy enforced).
   * **Server-side actions (`UserDataFunctions`)**: Trigger async `RunNotebook` evaluation refreshes and SQL endpoint `refreshMetadata` directly from the app (`AudienceType.Fabric` / `ctx.Tokens.Fabric`).
3. **Deployed Declarative Agents (`m365-agent`) & Optional Foundry Judge**: Evaluate published declarative agents by agent ID per access-level test account via **Work IQ Dev Tools (`wiqd agent eval`)** or pinned **`@microsoft/m365-copilot-eval@1.19.0`** (`cfeval run --target m365-agent`, valid v1 schema `1.11.0`, self-contained [`cfeval_deterministic`](../../samples/m365-copilot-eval/custom-evaluators/)), or enable calibrated Layer 5 `--option foundry` scoring (`Cohen's kappa >= 0.70`). (Note: `copilot-chat` remains available as a Microsoft 365 Copilot Chat baseline; it does not reach deployed declarative agents.)

![Multi-run baseline-to-tuned progression in the scorecard Runs view](../images/scorecard-runs.png)

## Related Pages

* [First Live Run](../get-started/first-live-run.md)
* [Compare Runs and Gate CI](./compare-runs-and-gate-ci.md)
* [Deploy the Scorecard App](./deploy-the-scorecard-app.md)
* [Use with the Evaluations CLI](./use-with-the-evaluations-cli.md)
