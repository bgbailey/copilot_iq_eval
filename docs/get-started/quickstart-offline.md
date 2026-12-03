# Offline Quickstart (Zero Cloud Credentials)

Run an end-to-end `cfeval` evaluation, generate an HTML scorecard, and compare two simulated model configurations (`untuned` vs `tuned`) in under 60 seconds with no Microsoft 365, Azure, or Fabric credentials.

## Prerequisites

- Python `3.11+` (`3.10+` supported)
- A local clone of `copilot_iq_eval`

## 1. Install the Package

```powershell
python -m pip install -e ".[dev]"
```

## 2. Run `untuned` vs `tuned` Offline Profiles

The simulated tenant (`--mock`) models realistic answer formatting, semantic-model routing, decoy-model confusion (`untuned`), and Workspace Monitoring DAX traces:

```powershell
python -m cfeval run --mock --profile untuned --golden data/golden/contoso-smoke.yaml --run-id quickstart-untuned --no-publish
python -m cfeval run --mock --profile tuned   --golden data/golden/contoso-smoke.yaml --run-id quickstart-tuned   --no-publish
```

Each run writes structured JSONL artifacts (`EvalRun.jsonl`, `EvalQuestion.jsonl`, `EvalAsk.jsonl`, `FabricIqQuery.jsonl`, `EvalScore.jsonl`, `EvalResult.jsonl`, `EvalEvent.jsonl`) under `runs/<run-id>/`.

## 3. Generate a Self-Contained HTML Scorecard

```powershell
python -m cfeval report --run-dir runs/quickstart-tuned --baseline runs/quickstart-untuned --out runs/quickstart-tuned/report.html
```

Open `runs/quickstart-tuned/report.html` in any browser to inspect pass rates, Wilson 95% confidence intervals, paired baseline-vs-candidate McNemar comparison, routing evidence tiers, and per-question DAX traces:

![Self-contained cfeval HTML5 scorecard report](../images/cli-html-report.png)

## 4. Run a Paired Regression Comparison

```powershell
python -m cfeval compare --baseline runs/quickstart-untuned --candidate runs/quickstart-tuned
```

`compare` highlights question-level flips (`FAIL → PASS` and `PASS → FAIL`), latency deltas, and the paired McNemar `p`-value.

## 5. Run the Multi-Trial `m365-agent` Mock, Full 42-Question Benchmark, or Work IQ Suite

```powershell
# Multi-trial simulated deployed declarative agent run (m365-agent target, 3 repeats for pass^k)
python -m cfeval run --target m365-agent --mock --repeats 3 --golden data/golden/contoso-smoke.yaml --no-publish

# 42-question Fabric IQ suite across scalar, ranked_list, set, table, record, direction, citation_only, abstention
python -m cfeval run --mock --golden data/golden/contoso.yaml --no-publish

# 22-question M365 Work IQ workplace document suite
python -m cfeval run --mock --golden data/golden/contoso-work.yaml --no-publish
```

## Next Steps: 3-Stage Adoption Path ("Crawl → Walk → Run")

All four canonical notebooks reuse the exact same Contoso golden questions as you scale from offline prototyping to continuous Fabric governance:

1. **00 Offline Quickstart**: [`notebooks/00_offline_quickstart.ipynb`](../../notebooks/00_offline_quickstart.ipynb) — interactive version of this zero-credential walkthrough.
2. **Stage 1 — Basic Scheduled Q&A Automation ("Crawl")**: [`notebooks/01_stage1_basic_qa_automation.ipynb`](../../notebooks/01_stage1_basic_qa_automation.ipynb) — minimal M365 Copilot Chat baseline + Semantic Model Q&A table loop, deterministic grading, Lakehouse Delta output, and Fabric Notebook Schedule with delegated Key Vault token caveats (**zero Eventhouse or Foundry required**).
3. **Stage 2 — Semantic Model & Fabric IQ AI-Readiness Tuning ("Walk")**: [`notebooks/02_stage2_ai_readiness_tuning.ipynb`](../../notebooks/02_stage2_ai_readiness_tuning.ipynb) — `untuned` vs `tuned` (`CustomInstructions`, `VerifiedAnswers`, author-defined `Topics`, decoy quarantine), `SemanticModelLogs` DAX proof + GA Fabric IQ MCP (`X-Variants: Fabric.Routing.FabricIQ.V2`) control arm, and completeness-checked `cfeval compare` & `cfeval gate`.
4. **Stage 3 — Continuous Evaluation, Agent CLI & Full-BaaS GA Fabric Apps Scorecard ("Run")**: [`notebooks/03_stage3_continuous_eval_and_foundry.ipynb`](../../notebooks/03_stage3_continuous_eval_and_foundry.ipynb) — Eventhouse + OneLake shortcuts + `cfeval sync-sql` + Full-BaaS GA Fabric Apps scorecard (`app/`) + **Work IQ Dev Tools (`wiqd agent eval`) / `m365-agent`** interop with self-contained [`cfeval_deterministic`](../../samples/m365-copilot-eval/custom-evaluators/) + optional Foundry Judge.

Additional quickstarts:
- Score pre-captured answers without mock synthesis in [Transcript Import Quickstart](quickstart-transcript-import.md).
- Connect a live demo tenant in [Live Copilot Chat Quickstart](quickstart-live-copilot-chat.md).
- Follow the full customer walkthrough in [Run a Live Demo Walkthrough](../how-to/run-a-live-demo.md).
