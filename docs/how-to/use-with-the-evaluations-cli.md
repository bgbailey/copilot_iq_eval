# Use with the Microsoft 365 Copilot Evaluations CLI

`cfeval` is designed to **complement**—not replace—Microsoft's official [`@microsoft/m365-copilot-eval`](https://github.com/microsoft/m365-copilot-eval) CLI (`runevals`, `1.19.0`) and **Work IQ Dev Tools** (preview; see [Evaluations CLI overview](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/evaluations-cli-overview) and [Evaluators reference](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/evaluations-cli-evaluators)).

* **Pinned interoperability contract**: `cfeval`'s exporter, importer, and custom evaluator wrapper target **`@microsoft/m365-copilot-eval` `1.19.0` (v2 preview, schema `2.0`, including `ToolCallSelection` and `ToolCallExecution`)** while also accepting legacy v1 (`runevals`) result payloads during import (`src/cfeval/interop.py`).
* **Where this fits in the 3-Stage path**: Teams in **Stage 3 ("Run")** ([`notebooks/03_stage3_continuous_eval_and_foundry.ipynb`](../../notebooks/03_stage3_continuous_eval_and_foundry.ipynb)) combine `cfeval` with `@microsoft/m365-copilot-eval` either via round-trip export/import or by dropping [`samples/m365-copilot-eval/custom-evaluators/`](../../samples/m365-copilot-eval/custom-evaluators/) directly into `runevals`.

## When to Use Each Tool

| Capability | `@microsoft/m365-copilot-eval` (`1.19.0`) & Work IQ Dev Tools (Preview) | `cfeval` (This Repository) |
|---|---|---|
| **Primary focus** | Evaluating custom declarative/custom-engine M365 Copilot agents and broad prompt batches with built-in prose, citation, `ToolCallSelection`, and `ToolCallExecution` evaluators (and Work IQ Chat REST at `https://workiq.svc.cloud.microsoft/rest/beta/conversations`, `WorkIQAgent.Ask`). | Verifying **Fabric IQ numerical accuracy, display rounding, decoy avoidance, and engine DAX execution** alongside Work IQ workplace citations. |
| **Execution runner** | Node-based `runevals` batch runner against Copilot Chat and declarative agents. | Python `Target` runner (`copilot-chat`, GA `fabric-iq-mcp`, `fabric-data-agent`, `transcript-import`, `mock`) with post-run KQL trace correlation. |
| **Scoring strengths** | Built-in prose similarity, groundedness, citation presence, and v2 tool-call evaluators (`ToolCallSelection`, `ToolCallExecution`). | Unit/scale-aware numeric tolerance (`$12.8M` vs `12,840,000`), structured table/rank/set checks, `SemanticModelLogs` DAX verification, observed all-attempt pass rate, `pass^k`, Wilson 95% CI, and completeness-checked paired McNemar $p$-values. |
| **Best combined workflow** | Drop [`samples/m365-copilot-eval/custom-evaluators/`](../../samples/m365-copilot-eval/custom-evaluators/) into `runevals`, or round-trip `evals.json` / `results.json` with `cfeval`. | Use directly end to end whenever you need Workspace Monitoring DAX correlation (`engine+citations`), GA Fabric Apps scorecard publishing, or multi-trial `pass^k` gating. |

See [Glossary and Microsoft Vocabulary Mapping](../reference/glossary.md) for how `cfeval` fields map to Microsoft's evaluation terminology.

## Option A: Drop-In `custom-evaluators/` Wrapper Inside `runevals` (Stage 3)

If your team already standardizes on `runevals` (`@microsoft/m365-copilot-eval` `1.19.0`), drop the bundled custom evaluator wrapper from [`samples/m365-copilot-eval/custom-evaluators/`](../../samples/m365-copilot-eval/custom-evaluators/) into your `m365-copilot-eval` project:

* Delegates numeric tolerance (`rel_tol`, `abs_tol`, `display_tol`), structured case types (`ranked_list`, `set`, `table`, `record`, `direction`, `abstention`), and decoy-citation checks to `cfeval`'s deterministic scorers right alongside built-in `ToolCallSelection` / `ToolCallExecution` graders.
* Keeps your golden YAML (`data/golden/contoso-smoke.yaml` / `contoso.yaml`) as the single source of truth across Stages 1–3.

## Option B: Round-Trip Export & Import Workflow

### 1. Export a Golden Suite to `@microsoft/m365-copilot-eval` Format

Convert any `cfeval` v2 YAML golden suite into an `@microsoft/m365-copilot-eval` schema `2.0` evaluation input file:

```bash
cfeval golden export \
  --golden data/golden/contoso-smoke.yaml \
  --format m365-copilot-eval \
  --out evals.json
```

Each golden question's `id`, `question` (`prompt`), expected reference summary, and metadata tags are emitted in the v2 preview JSON structure expected by `runevals`.

### 2. Execute Prompts with `@microsoft/m365-copilot-eval`

Run `runevals` in your isolated demo tenant (`eval.tester@contoso.com`) according to the [Evaluations CLI documentation](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/evaluations-cli-overview) to produce `results.json`.

### 3. Import Results into `cfeval` for Deterministic Grading

Score the `runevals` output against your original YAML golden suite (`expected` scalars, `rel_tol`/`display_tol`, `expected_artifact`, `decoys`, `abstention` rules) and emit standard `cfeval` artifacts:

```bash
cfeval run \
  --target import \
  --from-m365-copilot-eval results.json \
  --golden data/golden/contoso-smoke.yaml \
  --run-id from-m365-eval \
  --no-publish
```

Then generate reports or enforce completeness-checked CI gates identically to native runs:

```bash
cfeval report runs/from-m365-eval --out report.html
cfeval gate runs/from-m365-eval --junit junit.xml --summary-md summary.md
```

> **Evidence tier note**: Imported `runevals` JSON carries answer text and Graph citations (`RoutingEvidence = citations-only`). If Fabric Workspace Monitoring was active during the `runevals` execution window and turn timestamps are present in `results.json`, pass `--trace` (with `.env` monitoring KQL settings) or run `cfeval rescore` to attach `SemanticModelLogs` DAX evidence.

## Related Pages

* [Glossary and Microsoft Vocabulary Mapping](../reference/glossary.md)
* [Platform Status](../reference/platform-status.md)
* [Compare Runs and Gate CI](./compare-runs-and-gate-ci.md)
* [Run a Live Demo Walkthrough](./run-a-live-demo.md)
