# Copilot × IQ Evaluation Harness (`cfeval`)

Reproducible evaluation harness for **deployed Microsoft 365 Copilot declarative agents** (via **Work IQ Dev Tools `wiqd`** & **`@microsoft/m365-copilot-eval`**), **Fabric IQ** semantic models, **Work IQ** workplace grounding, **Fabric IQ MCP** (GA), **Microsoft 365 Copilot Chat** (baseline), and **imported transcripts**.

`cfeval` sends versioned golden test sets (`version: 2`) per access-level test account, grades answers with deterministic unit-aware and structured assertions (`scalar`, `ranked_list`, `set`, `table`, `record`, `direction`, `citation_only`, `abstention`), correlates Fabric Workspace Monitoring (`SemanticModelLogs`) engine DAX queries, computes multi-trial reliability (`pass@1`, observed all-attempt pass rate, `pass^k`, Wilson 95% CI, completeness-checked paired McNemar `p`), and emits HTML/JUnit/JSONL scorecards plus idempotent Fabric Eventhouse telemetry.

![End-to-end evaluation of a Copilot agent over Fabric IQ](docs/architecture/evaluation-end-to-end.png)

> Community accelerator released under the [MIT License](LICENSE). Provided as-is; not an official Microsoft product. Review [Platform Status](docs/reference/platform-status.md), [Cost & Limits](docs/get-started/cost-and-limits.md), [Threat Model](docs/responsible-use/threat-model.md), and [Transparency FAQ](TRANSPARENCY_FAQ.md) before running in a live demo tenant. Never delete Fabric workspaces during demo or test cleanup—pause capacities via bounded leases instead.

## 60-Second Offline Quickstart (Zero Cloud Credentials)

```bash
python -m pip install -e ".[dev]"

# 1. Run untuned vs tuned simulated baselines on the 8-case Contoso smoke suite
python -m cfeval run --mock --profile untuned --golden data/golden/contoso-smoke.yaml --run-id demo-untuned --no-publish
python -m cfeval run --mock --profile tuned   --golden data/golden/contoso-smoke.yaml --run-id demo-tuned   --no-publish

# 2. Compare paired runs (completeness-checked discordant pairs, Wilson 95% CIs, exact McNemar p-value) & render HTML report
python -m cfeval compare --baseline runs/demo-untuned --candidate runs/demo-tuned
python -m cfeval report --run-dir runs/demo-tuned --baseline runs/demo-untuned --out runs/demo-tuned/report.html

# 3. Score a pre-captured JSONL transcript offline
python -m cfeval run --target transcript-import --transcript samples/contoso/transcript_sample.jsonl --golden data/golden/contoso-smoke.yaml --no-publish

# 4. Simulate a multi-trial deployed declarative agent run (m365-agent target, 3 repeats)
python -m cfeval run --target m365-agent --mock --repeats 3 --golden data/golden/contoso-smoke.yaml --no-publish
```

## 3-Stage Adoption Path ("Crawl → Walk → Run")

Reuse the same Contoso golden questions across three independent maturity stages (start offline, adopt only what you need):

![Three-stage evaluation journey on Microsoft Fabric](docs/architecture/adoption-stages.png)

| Stage | Canonical Notebook | What You Run & Prove |
|---|---|---|
| **00 Offline Quickstart** | [`notebooks/00_offline_quickstart.ipynb`](notebooks/00_offline_quickstart.ipynb) | Zero-credential simulated `untuned` vs `tuned` run, paired statistics, and self-contained HTML5 scorecard. |
| **Stage 1 — Crawl** *(Basic Scheduled Q&A Automation)* | [`notebooks/01_stage1_basic_qa_automation.ipynb`](notebooks/01_stage1_basic_qa_automation.ipynb) | Simple M365 Copilot Chat baseline + Semantic Model Q&A table loop, deterministic grading, Lakehouse Delta output, and Fabric Notebook Schedule with delegated Key Vault token caveats (**zero Eventhouse or Foundry required**). |
| **Stage 2 — Walk** *(AI-Readiness Tuning)* | [`notebooks/02_stage2_ai_readiness_tuning.ipynb`](notebooks/02_stage2_ai_readiness_tuning.ipynb) | `untuned` vs `tuned` with `CustomInstructions`, `VerifiedAnswers`, author-defined `Topics`, and decoy quarantine; `SemanticModelLogs` DAX proof + GA Fabric IQ MCP (`X-Variants: Fabric.Routing.FabricIQ.V2`) control arm; completeness-checked `cfeval compare` & `cfeval gate`. |
| **Stage 3 — Run** *(Continuous Eval, Agent CLI & GA Fabric Apps Scorecard)* | [`notebooks/03_stage3_continuous_eval_and_foundry.ipynb`](notebooks/03_stage3_continuous_eval_and_foundry.ipynb) | Eventhouse + OneLake shortcuts + `cfeval sync-sql` + Full-BaaS **GA Fabric Apps (`@microsoft/rayfin`)** scorecard (`Compare` & Gate tab, `@entity` `ReviewNote` sign-offs, `UserDataFunctions` async notebook trigger & SQL sync, delegated `fabric-semanticmodel` live `referenceDax` verification) + **Work IQ Dev Tools (`wiqd agent eval`) / `m365-agent`** interop with self-contained [`cfeval_deterministic`](samples/m365-copilot-eval/custom-evaluators/) + optional Foundry Judge. |

## Scorecard & HTML Report Preview

Every run emits a zero-dependency single-file HTML5 scorecard (`cfeval report`), and the optional **GA Fabric Apps (Rayfin) scorecard** (`app/`) provides full-BaaS multi-run trends, paired `Compare` & Gate diffs, `@entity` `ReviewNote` sign-offs, `UserDataFunctions` triggers, and live delegated `referenceDax` verification:

![Scorecard Overview — pass-rate trend, verdicts by run, failure reasons, and semantic model routing matrix](docs/images/scorecard-overview.png)

<details>
<summary><strong>More screenshots: Compare &amp; Gate Tab, Question &amp; Live DAX Inspector, and CLI HTML5 Report</strong></summary>

### Baseline vs. Candidate Compare, Release Gate &amp; Sign-Off (`Compare` tab)

![Scorecard Compare — completeness-checked baseline vs. candidate diff, McNemar p-value, release gate, and ReviewNote sign-off](docs/images/scorecard-compare.png)

### Question, Citation, Live Reference DAX &amp; Remediation Inspector (`Questions` tab)

![Scorecard Questions — per-question verdicts, Copilot answer and 'why' explanation, timeline, captured DAX, live reference DAX verification, and remediation notes](docs/images/scorecard-questions.png)

### Self-Contained CLI HTML5 Scorecard (`cfeval report --baseline ...`)

![CLI HTML5 evaluation report with Wilson 95% CI, paired McNemar comparison, and expandable DAX preview](docs/images/cli-html-report.png)

See all scorecard tabs and GA BaaS setup in [`app/README.md`](app/README.md) and [Deploy the Scorecard App](docs/how-to/deploy-the-scorecard-app.md).

</details>

## How This Relates to Microsoft's Evaluation Tools

| Tool / Capability | Primary Role | How `cfeval` Fits In |
|---|---|---|
| **Work IQ Dev Tools (`wiqd agent eval`) & `@microsoft/m365-copilot-eval` (`runevals` v1 `latest`)** | **How `cfeval` asks deployed declarative agents** by agent ID as each access-level test account (`--target m365-agent`), plus `wiqd agent list/show/info/monitor` and built-in prose/citation evaluators. | `cfeval` supplies what the CLI does not: **per-access-level ground truth** (`golden-refresh`), **deterministic unit-aware numeric/refusal/decoy verdicts** (both via the self-contained `cfeval_deterministic` drop-in and on multi-file import), **`pass^k`**, **paired McNemar comparison**, **release gates**, and **`SemanticModelLogs` DAX engine evidence** ([guide](docs/how-to/use-with-the-evaluations-cli.md)). |
| **Fabric Data Agent Evaluation SDK** *(Preview)* | Notebook SDK (`fabric-data-agent-sdk`) for standalone Fabric Data Agents (default Advanced NL2SQL, 1,000-row preview, Agent Builder, native App Insights / Foundry traces). | Evaluates cross-model **M365 Copilot + Fabric IQ** routing, correlates `SemanticModelLogs` DAX, and optionally wraps `fabric-data-agent` as a `Target`. |
| **Microsoft Foundry Evaluations & Agents** *(GA / Custom Code & `fabric_iq_preview` Preview)* | Cloud evaluation portal, agent evaluators, LLM judges, and Foundry Agents' `fabric_iq_preview` tool via OneLake discovery. | Exports pure-stdlib (<256 KB) custom code scorers and optional calibrated Layer 5 judge workflows (`--option foundry`). |

## Platform Status (Last Verified: 2026-12-02)

| Dependency / Surface | Status | Evidence & Constraints |
|---|---|---|
| **`@microsoft/m365-copilot-eval` v1 (`1.19.0`, `latest`) & v2 (`2.0.0-preview2`, `preview`)** | **v1 `latest` / v2 `preview`** | **v1 (`1.19.0`, schema `1.11.0`)** evaluates deployed declarative agents by agent ID (`--target m365-agent`); **v2 (`2.0.0-preview2`, schema `2.0.0`)** adds Copilot Chat / plugins and `ToolCallSelection` / `ToolCallExecution` evaluators. |
| **Work IQ Dev Tools (`wiqd`)** | **Pre-release** | Wraps the managed Evaluations CLI via `wiqd agent eval` (default `--judge-backend github-copilot`, zero Azure env vars for deterministic runs) plus `wiqd agent list/show/info/monitor` and `wiqd doctor` (Node.js `>=24.15.0`). |
| **M365 Copilot Chat API (`/beta/copilot/conversations`) & Work IQ Chat REST** | **Preview** *(Baseline only)* | **Copilot Chat baseline only** (no agent ID parameter—does not reach declarative agents). Delegated user auth only; use a dedicated synthetic test account, never an employee mailbox. |
| **Fabric IQ in M365 Copilot Chat** & **Power BI Semantic Models** | **GA** | Enforces user RLS/OLS; semantic models support `CustomInstructions`, `VerifiedAnswers`, and author-defined `Topics` (part of the 6-item Fabric IQ workload). |
| **Fabric IQ MCP Server** (`fabriciq.svc.cloud.microsoft/v1/mcp/fabriciq`) | **GA** | Streamable HTTP + Entra delegated OAuth (`Item.Read.All`, `Item.Execute.All`; no workspace role/Build needed), `X-Variants: Fabric.Routing.FabricIQ.V2`, 6 tools; **no NL answering endpoint** (calling agent orchestrates discovery & DAX). |
| **Microsoft Fabric Apps & Rayfin (`@microsoft/rayfin`, `app/`)** | **GA** | Nov 2026 GA; full BaaS (`fabric-sqlanalytics`, delegated `fabric-semanticmodel` SSO/RLS, `@entity`/`@role` Data models, `UserDataFunctions`, OneLake `Storage`, Power BI Pro workspace support with limits, Data Agent connector). |
| **Fabric Workspace Monitoring (`SemanticModelLogs`) & Eventhouse** | **GA** | Enables `engine+citations` DAX verification; consumes Fabric capacity CU; 30-day default log retention. |

Full citation matrix (`R1`–`R17`) and 6-item Fabric IQ workload breakdown: [Platform Status](docs/reference/platform-status.md). Vocabulary mapping: [Glossary](docs/reference/glossary.md).

## Documentation Map

* **Get Started**: [Prerequisites](docs/get-started/prerequisites.md) · [Offline Quickstart](docs/get-started/quickstart-offline.md) · [First Live Run](docs/get-started/first-live-run.md) · [Cost & Limits](docs/get-started/cost-and-limits.md) · [Transcript Import](docs/get-started/quickstart-transcript-import.md)
* **Concepts**: [How It Works](docs/concepts/how-it-works.md) · [Evidence & Verdicts](docs/concepts/evidence-and-verdicts.md) · [Metrics & Statistics](docs/concepts/metrics.md) · [Limitations](docs/concepts/limitations.md)
* **How-To Guides**: [Author a Golden Set](docs/how-to/author-a-golden-set.md) · [Capture Engine DAX](docs/how-to/capture-dax.md) · [Calibrate the Judge](docs/how-to/calibrate-the-judge.md) · [Compare Runs & Gate CI](docs/how-to/compare-runs-and-gate-ci.md) · [Use with Evaluations CLI](docs/how-to/use-with-the-evaluations-cli.md) · [Add a Target](docs/how-to/add-a-target.md) · [Run a Live Demo](docs/how-to/run-a-live-demo.md) · [Deploy Scorecard App](docs/how-to/deploy-the-scorecard-app.md) · [Troubleshoot](docs/how-to/troubleshoot.md)
* **Reference**: [Reference Index](docs/reference/README.md) · [CLI](docs/reference/cli.md) · [Exit Codes](docs/reference/exit-codes.md) · [Configuration](docs/reference/configuration.md) · [Golden Schema](docs/reference/golden-schema.md) · [Telemetry Schema](docs/reference/telemetry-schema.md) · [Platform Status](docs/reference/platform-status.md) · [Glossary](docs/reference/glossary.md)
* **Responsible Use & Governance**: [Threat Model](docs/responsible-use/threat-model.md) · [Transparency FAQ](TRANSPARENCY_FAQ.md) · [ADRs](docs/decisions/0004-eventhouse-telemetry-store.md) · [M5 Plan](docs/PLAN-M5-evaluations-cli.md) · [Readiness Checklist](docs/validation/public-readiness-checklist.md) · [Security](SECURITY.md) · [Support](SUPPORT.md) · [Contributing](CONTRIBUTING.md)
* **Synthetic Sample Kits**: [`data/golden/`](data/golden/README.md) (`42` Fabric IQ + `22` Work IQ cases) · [`samples/contoso/`](samples/contoso/README.md) · [`samples/work-iq/`](samples/work-iq/README.md) · [`app/`](app/README.md)

## Trademarks

Microsoft, Microsoft 365, Copilot, Microsoft Fabric, Power BI, and Azure are trademarks of the Microsoft group of companies. Contoso (`@contoso.com`) is a fictional organization used exclusively for synthetic evaluation data.

