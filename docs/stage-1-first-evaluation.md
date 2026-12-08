# Stage 1 — First Evaluation (Schema v2 `2.1.0` & PRA)

Stage 1 proves the end-to-end path from your workstation to the deployed Cross-IQ declarative agent (`Contoso Commercial Insights`) with a five-question **Perceive-Reason-Act (PRA)** starter test set ([`evals/starter.json`](../evals/starter.json), `schemaVersion: "2.1.0"`) and the Evaluations CLI's default LLM graders (`Relevance` and `Coherence`).

![The demo in six stages](architecture/demo-stages.png)

## How Eval-Driven Development & PRA Map to This Demo

Microsoft's [Agent evaluation overview](https://learn.microsoft.com/en-us/plugins/evaluation-overview) and Work IQ Dev Tools organize agent evaluation around a four-step loop — **Run evaluations > Analyze results > Improve the agent > Repeat** — structured with **Perceive-Reason-Act (PRA)** coverage:

| Concept / PRA Dimension | In This Accelerator |
|---|---|
| **Perceive (Grounding)** | Retrieving authoritative facts from **Work IQ SharePoint** (`Contoso_Commercial_Governance_Playbook.docx`, `Q11`) and **Fabric IQ** (`Contoso Sales`, `Q01`/`Q03`/`Q08`) while ignoring decoys (`Sales_Sandbox_Draft_FY2025.docx`, `Sales Sandbox`). |
| **Reason (Policy & Scope)** | Comparing actual variances/discounts against governance thresholds (`6.2% > 5.0%` under `FIN-GOV-204` in `Q12`; `18% > 15.0%` under `DISC-TIER-2` in `Q13`), separating Net vs. Gross, and enforcing RLS / forecast restraint (`Q14`). |
| **Act (Tools & Output)** | Selecting and executing the Fabric IQ MCP tool (`fabriciq_AskPowerBI` allowed via `default_allowed_tools`) under the signed-in user's RLS identity and emitting complete, dual-cited responses. |
| **Test set (`schemaVersion: "2.1.0"`)** | A CLI v2 JSON document under [`evals/`](../evals/) (`$schema` `.../schema/v2/eval-document.schema.json`) carrying `prompt`, `expected_response`, `context`, `tags`, and `extensions["com.contoso.eval"]`. |
| **Quality signal** | Numeric scores, `pass`/`fail`/`partial`/`error` item statuses, and pass rates (`80–90%` target bar as suites grow from `20–50` core cases to `50–100` domain/edge cases and `100+` production regression tests). |

## 1. Review `evals/starter.json` (Schema v2 — `2.1.0`)

[`evals/starter.json`](../evals/starter.json) contains five synthetic Contoso Cross-IQ prompts (`Q01`, `Q03`, `Q08`, `Q11`, and `Q12`) formatted for `@microsoft/m365-copilot-eval@2.0.0-preview2`:

- **`schemaVersion: "2.1.0"` & `default_allowed_tools`:** Declares `"schemaVersion": "2.1.0"` and `"default_allowed_tools": ["fabriciq_AskPowerBI"]` so the CLI authorizes non-interactive execution of the Fabric IQ dynamic MCP tool (`AskPowerBI`) during A2A turns. (Run `runevals --list-tools "T_CONTOSO_COMMERCIAL_INSIGHTS"` anytime to inspect a deployed agent's `allowed_tools` identifiers and tool-call evaluator identities.)
- **Verified `context` alongside `expected_response`:** Every item includes an authoritative `context` string (for example, certified `Contoso Sales` figures and `Contoso_Commercial_Governance_Playbook.docx` policy clauses) ready for `context`-backed `Groundedness` in Stage 3.
- **Strict item schema (`additionalProperties: false`):** Stable join keys (`test_id`, `category`, `question_profile`, `access_level`, `build_id`, `expected_model`, `expected_doc_slug`, `forbidden_doc_slugs`, `expected_tool`) live inside `items[].extensions["com.contoso.eval"]`, and grouping labels (`["test_id:Q12", "category:cross_iq", "profile:cross_iq", "access:full_access"]`) live in `items[].tags` — both echo verbatim into the results JSON.

### Why `diagnostics` Are Opt-In in CLI v2

In `@microsoft/m365-copilot-eval@2.0.0-preview2`, persisted `items[].diagnostics` (`retrieval_executions` and `tool_calls`) is **opt-in**:

- `diagnostics.retrieval_executions` is attached **only** when `RetrievalQuery` or `RetrievalResult` resolves on that item.
- `diagnostics.tool_calls` is attached **only** when `ToolCallSelection` or `ToolCallExecution` resolves on that item (and `EVALS_SUPPRESS_DIAGNOSTICS` is unset).

Because `evals/starter.json` omits `evaluators` so only the CLI's default `Relevance` and `Coherence` graders run, Stage 1 keeps the output lightweight. [Stage 2](stage-2-correct-answers.md) opts into `Retrieval*` and `ToolCall*` evaluators to capture full SharePoint retrieval hits and MCP `inputs.arguments` telemetry at `$0` LLM judge cost.

## 2. Run Your First Evaluation with `wiqd agent eval`

Point `M365_COPILOT_EVAL_PATH` at your CLI v2 (`2.0.0-preview2`) binary from Stage 0 and replace `T_CONTOSO_COMMERCIAL_INSIGHTS` with your deployed Title ID (or let `--env dev` read `M365_TITLE_ID`):

```powershell
$env:M365_COPILOT_EVAL_PATH = "$HOME\.wiqd\eval-versions\2.0.0-preview2\node_modules\.bin\runevals.cmd"
```

### Option A — Stage 1 Synthetic Trial Judge (GitHub Copilot Default, No Azure Setup)

`wiqd agent eval` defaults to `--judge-backend github-copilot` (requires `gh auth login --hostname github.com`). Use this default for synthetic Contoso trials when you want zero Azure setup:

```powershell
# Run as the FullAccess Viewer test account
wiqd agent eval --path . --agent-id "T_CONTOSO_COMMERCIAL_INSIGHTS" -c evals/starter.json --env dev `
  --account tester.full@contoso.com -o .evals/stage1-full.html

# Repeat as the EMEA Viewer test account
wiqd agent eval --path . --agent-id "T_CONTOSO_COMMERCIAL_INSIGHTS" -c evals/starter.json --env dev `
  --account tester.emea@contoso.com -o .evals/stage1-emea.html
```

### Option B — Azure / Microsoft Foundry Judge (`--judge-backend azure`)

To keep prompts and responses inside your demo Azure subscription's data boundary from day one (full Tier 3 setup is covered in [Stage 3](stage-3-llm-judges.md)):

```powershell
wiqd agent eval --path . --agent-id "T_CONTOSO_COMMERCIAL_INSIGHTS" -c evals/starter.json --env dev `
  --account tester.full@contoso.com --judge-backend azure -o .evals/stage1-full.html
```

### Option C — Standalone Evaluations CLI v2 (`runevals`)

If you prefer calling `@microsoft/m365-copilot-eval@2.0.0-preview2` directly without `wiqd`:

```powershell
npx -y --package @microsoft/m365-copilot-eval@2.0.0-preview2 runevals `
  --prompts-file evals/starter.json `
  --m365-agent-id "T_CONTOSO_COMMERCIAL_INSIGHTS" `
  --judge-backend github-copilot `
  --account tester.full@contoso.com `
  --output .evals/stage1-full.html
```

On the first run for each `--account <upn>`, complete the OS authentication broker prompt for that synthetic test user. Subsequent runs reuse that account's session automatically — never read or inspect `~/.m365-copilot-agent-evals/token_cache.bin`.

## 3. Understand Exit Codes and Item Statuses

| Exit Code / Status | Meaning |
|---|---|
| **Exit `0`** | Evaluation completed and met `--threshold` (if supplied). |
| **Exit `1`** | Evaluation completed, but overall item pass rate fell below `--threshold` (or an assertion gate failed). |
| **Non-zero error** | CLI invocation, schema validation, authentication, or judge connection error (inspect stderr and re-run `wiqd doctor`). |
| **Item `status`** | Each test case finishes as `pass`, `fail`, `partial`, or `error`. Only `pass` counts toward a `--threshold` pass rate. |

## 4. Read the HTML Scorecard

Open `.evals/stage1-full.html` and `.evals/stage1-emea.html` in your browser and inspect four things:

1. **Cross-IQ reachability (`Q01`, `Q03`, `Q08`, `Q11`, `Q12`):** Confirm all five starter items — Fabric KPIs, SharePoint policy `FIN-GOV-204`, and the Cross-IQ synthesis item `Q12` — returned non-empty responses without transport or tool-consent `error` states.
2. **Dual-source citations:** Verify KPI answers cite `Contoso Sales`, `Q11` cites `Contoso_Commercial_Governance_Playbook.docx`, and `Q12` cites **both** (rather than `Sales Sandbox` or `Sales_Sandbox_Draft_FY2025.docx`).
3. **Access-level contrast:** Compare FY2025 Gross Revenue returned to `tester.full@contoso.com` (`$12,840,000` / `$12.84M`) against `tester.emea@contoso.com` (`$3,780,000` / `$3.78M`), while both accounts escalate a `6.2%` regional variance to the Regional Finance Desk within 2 business days under `FIN-GOV-204`.
4. **Limits of default graders:** `Relevance` and `Coherence` confirm fluent, on-topic prose — **not** exact numbers, RLS non-leakage, SharePoint retrieval queries, or `AskPowerBI` execution. Stage 2 adds Tier 1 deterministic + telemetry checks for all four.

## 5. Credits per Run and Debugging with Developer Mode

- **Stage 1 prompt budget:** `5 questions × 2 accounts × 1 repeat = 10 Copilot prompts` billed against your demo tenant's usage-based Copilot credits policy.
- **Debugging unexpected answers (`-developer on`):** When a starter prompt misses `Contoso Sales` or `Contoso_Commercial_Governance_Playbook.docx`, open Microsoft 365 Copilot Chat signed in as that test account and send `-developer on` before re-asking the prompt to inspect live SharePoint retrieval queries and `fabriciq` MCP tool selection.

**Previous:** [Stage 0 — Deploy](stage-0-deploy.md) · **Next:** [Stage 2 — Correct Answers](stage-2-correct-answers.md)
