# Use with Work IQ Dev Tools & the Microsoft 365 Copilot Evaluations CLI

**Work IQ Dev Tools (`wiqd agent eval`)** and Microsoft's **Evaluations CLI (`@microsoft/m365-copilot-eval`, `runevals`)** are how `cfeval` evaluates **deployed declarative agents by agent ID as each access-level test account** (`--target m365-agent`). The Microsoft Graph Copilot Chat API (`copilot-chat`) has no agent ID parameter and measures Microsoft 365 Copilot Chat only; `wiqd` / `runevals` target the actual agent your team ships, while `cfeval` supplies ground truth per access level (`golden-refresh`), deterministic unit-aware numeric/refusal/decoy verdicts, `pass^k`, paired McNemar comparison, release gates, and `SemanticModelLogs` engine DAX evidence.

![End-to-end evaluation of a Copilot agent over Fabric IQ](../architecture/evaluation-end-to-end.png)

* **Verified upstream contract (2026-12-02)**:
  * **`@microsoft/m365-copilot-eval` v1 (`1.19.0`, npm tag `latest`)** evaluates deployed declarative agents by agent ID (`T_<name>.declarativeAgent` or `U_<guid>`) using **dataset schema `1.11.0`** (`SingleTurnEvaluation` enforces `additionalProperties: false`, with `tags` and `extensions["com.cfeval"]` echoed verbatim to results JSON).
  * **`@microsoft/m365-copilot-eval` v2 (`2.0.0-preview2`, npm tag `preview`)** introduces schema `2.0.0`, Copilot Chat / plugin evaluation (`--target m365-copilot`), and `ToolCallSelection` / `ToolCallExecution` evaluators. `cfeval` pins v1 `latest` (`1.19.0`) for deployed agents until v2 leaves preview.
  * **Work IQ Dev Tools (`wiqd`, pre-release)** wraps the managed Evaluations CLI via `wiqd agent eval` (defaulting to `--judge-backend github-copilot`) plus `wiqd agent list`, `wiqd agent show`, `wiqd agent info`, `wiqd agent monitor`, and `wiqd doctor`.
* **How one evaluation run executes step by step**:

![One evaluation run, step by step](../architecture/evaluation-run-sequence.png)

## Division of Responsibilities

| Capability | Work IQ Dev Tools (`wiqd`) & `@microsoft/m365-copilot-eval` (`1.19.0`) | `cfeval` (This Repository) |
|---|---|---|
| **Ask deployed declarative agents** | Executes prompts against a published declarative agent by agent ID (`--agent-id` / `--m365-agent-id`), scoped to each access-level test account (`--account <upn>`). | Orchestrates per-persona runs (`--target m365-agent`), records UTC call windows (`--concurrency 1` / `--one-prompt-per-call`), enforces fail-closed account checks, and budgets prompt counts via `cfeval plan`. |
| **Per-access-level ground truth** | Consumes static `expected_response` strings per dataset item. | Refreshes per-persona expected values from live `reference_dax` under each persona's delegated token (`cfeval golden-refresh`) and exports one valid `1.11.0` dataset per access level. |
| **Deterministic scoring** | Built-in prose, citation (`Citations`), retrieval (`RetrievalResult`), and string-match evaluators plus custom Python evaluators. | Self-contained `cfeval_deterministic` custom evaluator (unit/scale-aware tolerance `$12.8M` vs `12,840,000`, `abstention`, inline decoy check, `{"error": "INCONCLUSIVE: ..."}` for undecidable cases) + full multi-layer verdicts on import. |
| **Engine DAX, `pass^k`, & governance** | Writes one results JSON per run (no `SemanticModelLogs` correlation, no multi-trial `pass^k`, no paired McNemar gating). | Imports `<persona>-run<k>.json` folders, preserves CLI scores verbatim in `EvalAsk.ExternalScores`, attaches Workspace Monitoring DAX (`SemanticModelLogs`), computes per-persona `pass^k` / Wilson 95% CI / McNemar `p`, gates CI, and publishes to Eventhouse / GA Fabric Apps scorecard. |

## Prerequisites for a Live Run (Demo Tenant)

| Requirement | Details |
|---|---|
| **Copilot credits (metered billing)** | Every test prompt sent through `wiqd agent eval` or `runevals` consumes Microsoft 365 Copilot credits. A tenant admin must enable usage-based billing in **Microsoft 365 admin center > Copilot > Cost Management**. Budget prompts with `cases × repeats × access_levels` (see [Cost & Limits](../get-started/cost-and-limits.md)). |
| **Entra admin consent** | Microsoft Entra tenant admin consent for **Work IQ**. |
| **Node.js & OS sign-in** | Windows workstation sign-in (other operating systems are documented by Microsoft as coming soon); **Node.js `>=24.12.0`** for standalone `runevals`, or **Node.js `>=24.15.0`** for Work IQ Dev Tools (`wiqd`). |
| **Published declarative agent ID** | Deployed agent ID (`T_<name>.declarativeAgent` or `U_<guid>`). Discover and inspect IDs with `wiqd agent list`, `wiqd agent show`, and `wiqd agent info`. |
| **Per-access-level test accounts** | Dedicated synthetic Contoso accounts (`config/personas.yaml`: `executive`, `finance_analyst`, `sales_leader`, `ops_manager`, `regional_emea`, `restricted_viewer`), added to the agent's audience and holding zero sensitive mail, chats, or files. |
| **Judge backend choice** | Use **`--judge-backend github-copilot`** (`wiqd`'s default) for deterministic-only runs (`default_evaluators: {"Citations": {}}` + `cfeval_deterministic`): it requires **zero Azure/Foundry environment variables** and never calls an LLM. Use **`--judge-backend azure`** only when you explicitly want Azure/Foundry LLM judges (`AZURE_AI_PROJECT_ENDPOINT` + `AZURE_AI_MODEL_NAME`, or `AZURE_AI_OPENAI_ENDPOINT`—validated up front by `runevals` even on deterministic suites). |
| **Optional: Workspace Monitoring** | Enable Fabric Workspace Monitoring (`SemanticModelLogs`) on the semantic model's workspace to collect engine DAX proof. |

Verify your local toolchain and discover deployed agent IDs first:

```powershell
wiqd doctor
wiqd agent list
wiqd agent show --agent-id "T_contoso-sales.declarativeAgent"
```

## Option 1: Integrated `cfeval run --target m365-agent` (Recommended)

`m365-agent` drives either **Work IQ Dev Tools (`wiqd agent eval`)** or pinned standalone **`runevals`** (`CFEVAL_EVALS_CLI_DRIVER=auto|wiqd|runevals`; `auto` prefers `wiqd` when installed on `PATH`, else runs `npx -y --package @microsoft/m365-copilot-eval@1.19.0 runevals`).

### Offline Dry Run (Zero Credentials, Zero Copilot Credits)

Test the entire multi-trial pipeline—including per-persona HTML reporting, `pass^k`, and release gates—offline before touching a demo tenant:

```powershell
python -m cfeval run `
  --target m365-agent `
  --mock `
  --repeats 3 `
  --golden data/golden/contoso-smoke.yaml `
  --run-id demo-agent-mock `
  --no-publish

python -m cfeval report runs/demo-agent-mock --out runs/demo-agent-mock/report.html
```

### Live Demo-Tenant Run

1. Set `CFEVAL_M365_AGENT_ID="T_contoso-sales.declarativeAgent"` (and optional `CFEVAL_EVALS_CLI_DRIVER=auto` / `CFEVAL_EVALS_CLI_VERSION=1.19.0`) in `.env`.
2. Preview the exact Copilot credit prompt budget before sending a single prompt:
   ```powershell
   python -m cfeval plan --target m365-agent --golden data/golden/contoso-smoke.yaml --repeats 3
   ```
3. Run per-persona evaluations with sequential execution (`--concurrency 1` by default inside `m365-agent`) or isolated single-prompt DAX windows (`--one-prompt-per-call`):
   ```powershell
   # Standard batch run per persona (fast; shared batch window sets CorrelationConfidence=low on DAX traces)
   python -m cfeval run --target m365-agent --golden data/golden/contoso-smoke.yaml --repeats 3 --no-publish

   # High-confidence Workspace Monitoring DAX correlation (one CLI call per prompt)
   python -m cfeval run --target m365-agent --golden data/golden/contoso-smoke.yaml --repeats 3 --one-prompt-per-call --no-publish
   ```

> **Fail-closed account scoping**: `m365-agent` passes `--account <upn>` for each persona (scoping MSAL cache lookup and pre-filling WAM `login_hint`), verifies the signed-in account before running, records the verified `TestUser` on every `EvalAsk`, and stops with operator instructions if the active account does not match—it never switches accounts silently.

## Option 2: Manual / CI Round-Trip (`export` → `wiqd` / `runevals` → `import`)

Use this workflow when your CI pipeline or evaluation project runs `wiqd agent eval` or `runevals` directly and hands the saved JSON files to `cfeval` for deterministic grading, `pass^k`, and reporting.

### 1. Export Per-Persona v1 (`1.11.0`) Datasets & Self-Contained Evaluator

```powershell
python -m cfeval golden export `
  --golden data/golden/contoso-smoke.yaml `
  --format m365-copilot-eval `
  --split-personas `
  --evaluator-dir custom-evaluators `
  --out evals/
```

What this writes:

* **`evals/evals.<persona>.json`** (one file per `snake_case` persona: `executive`, `finance_analyst`, `sales_leader`, `ops_manager`, `regional_emea`, `restricted_viewer`):
  * Valid **`schemaVersion: "1.11.0"`** complying strictly with `additionalProperties: false` on `SingleTurnEvaluation` (`tags` + `extensions["com.cfeval"]` carry `case_id`, `category`, and `persona` cleanly through to results JSON).
  * `default_evaluators: {"Citations": {}}` plus per-item `evaluators: {"cfeval_deterministic": {"threshold": 1, "options": {...}}}` so zero LLM judges run by default.
* **`custom-evaluators/cfeval_deterministic/`** (copied from wheel package resources, zero `pip install` into the CLI's managed Python):
  * `cfeval_deterministic.py` loads sibling `cfeval_scorers.py` via `Path(__file__).resolve().parent` + `importlib.util` (because upstream `discovery.py` loads custom evaluators by path without adding their directory to `sys.path`).
  * Returns `{"score": 1.0, "reason": ...}`, `{"score": 0.0, "reason": ...}`, or `{"error": "INCONCLUSIVE: ..."}` when undecidable (so inconclusive cases never silently pass or fail at threshold `1`).

### 2. Execute Prompts via Work IQ Dev Tools (`wiqd`) or Pinned `runevals`

Run each persona file `k` times (`<persona>-run1.json`, `<persona>-run2.json`, `<persona>-run3.json`) under that persona's test account:

```powershell
# Guided primary: Work IQ Dev Tools (defaults to --judge-backend github-copilot; zero Azure env vars)
wiqd agent eval --path . --agent-id "T_contoso-sales.declarativeAgent" `
  -c evals/evals.finance_analyst.json --account eval.finance@contoso.com `
  --concurrency 1 --output results/finance_analyst-run1.json --env dev

# Pinned standalone alternative: npx runevals (explicit --judge-backend github-copilot avoids Azure env checks)
npx -y --package @microsoft/m365-copilot-eval@1.19.0 runevals `
  --prompts-file evals/evals.finance_analyst.json `
  --m365-agent-id "T_contoso-sales.declarativeAgent" `
  --judge-backend github-copilot `
  --concurrency 1 `
  --output results/finance_analyst-run1.json
```

> **Why `--concurrency 1`?** Upstream `runevals` defaults to concurrency `5`. Passing `--concurrency 1` sends prompts sequentially to reduce Graph/Fabric throttling and keep Workspace Monitoring windows predictable.

### 3. Import All Results Files into `cfeval`

Point `--from-m365-copilot-eval` at the entire `results/` folder (`<persona>-run<k>.json`) or a single file:

```powershell
python -m cfeval run `
  --from-m365-copilot-eval results/ `
  --golden data/golden/contoso-smoke.yaml `
  --run-id from-m365-eval `
  --no-publish

python -m cfeval report runs/from-m365-eval --out runs/from-m365-eval/report.html
python -m cfeval gate runs/from-m365-eval --junit runs/from-m365-eval/junit.xml --summary-md runs/from-m365-eval/summary.md
```

How `cfeval` preserves evidence integrity on import:

* **Verbatim external scores**: Upstream CLI evaluator scores (such as `Citations` and `cfeval_deterministic`) are stored untouched in `EvalAsk.ExternalScores` and displayed beside `cfeval` verdicts in the HTML report.
* **Citations vs. retrieval hits**: Upstream `result_writer.py` omits top-level `citations`; `cfeval` inspects inline answer links and preserves `scores.citations`, while keeping retrieval hits (`retrieval_results` / `RetrievalResult`) strictly separate so un-cited retrieval chunks never pass the citation gate.
* **Evaluator errors vs. agent errors**: Upstream `evaluatorsFailed` (including `{"error": "INCONCLUSIVE: ..."}` from `cfeval_deterministic`) is tracked separately from agent acquisition errors so an undecidable evaluator does not masquerade as an agent outage.
* **Timestamp & DAX correlation honesty**: Because `result_writer.py` omits per-prompt timestamps, imported multi-prompt batches without per-prompt windows set `CorrelationConfidence = low` and leave per-ask `ModelScore = INCONCLUSIVE`. Use `cfeval run --target m365-agent --one-prompt-per-call` when strict `engine+citations` DAX proof is required.

## Closing the Production Feedback Loop (`wiqd agent monitor`)

After deploying your declarative agent, inspect user thumbs-down feedback and failure patterns with Work IQ Dev Tools:

```powershell
wiqd agent monitor --agent-id "T_contoso-sales.declarativeAgent"
```

Combine those findings with reviewed prompts from Microsoft Purview (DSPM for AI, eDiscovery) and sanitize them into synthetic Contoso golden cases (see [Grow the Set from Production](./author-a-golden-set.md#grow-the-set-from-production)).

## Related Pages

* [Plan M5 — Work IQ Dev Tools & Evaluations CLI Integration](../PLAN-M5-evaluations-cli.md)
* [Cost and Operational Limits (Copilot Credits & Prompt Budgeting)](../get-started/cost-and-limits.md)
* [Platform Status](../reference/platform-status.md)
* [Author a Golden Set](./author-a-golden-set.md)
* [Compare Runs and Gate CI](./compare-runs-and-gate-ci.md)
