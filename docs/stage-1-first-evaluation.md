# Stage 1 — First Evaluation

Stage 1 proves the end-to-end path from your workstation to the deployed Agent Builder agent with a five-question starter **test set** (`evals/starter.json`) and the Evaluations CLI's default LLM graders (`Relevance` and `Coherence`).

![The demo in six stages](architecture/demo-stages.png)

## How Eval-Driven Development Maps to This Demo

Microsoft's [Agent evaluation overview](https://learn.microsoft.com/en-us/plugins/evaluation-overview) organizes evaluation around a four-step loop — **Run evaluations > Analyze results > Improve the agent > Repeat** — using consistent building blocks:

| Concept | In This Accelerator |
|---|---|
| **Test set** | A schema-valid v1 (`1.11.0`) JSON file under [`evals/`](../evals/) (starting with `evals/starter.json`). |
| **Test case** | One item in `items[]` containing a **prompt**, optional `expected_response`, metadata (`extensions["com.contoso.eval"]`, `tags`), and evaluator settings. |
| **Grounding data** | The `Contoso Sales` Fabric semantic model connected to the declarative agent in Agent Builder. |
| **Assertion & grader** | Built-in or custom checks (Stage 1: default `Relevance` and `Coherence`; Stage 2: deterministic code graders; Stage 3: Foundry LLM judges). |
| **Quality signal** | Numeric scores, pass/fail/partial/error item statuses, and pass rates (`80–90%` baseline bar as suites grow from `20–50` core cases to `50–100` domain/edge cases and `100+` production regression tests). |

## 1. Review `evals/starter.json` (Schema v1 — `1.11.0`)

[`evals/starter.json`](../evals/starter.json) contains five synthetic Contoso commercial prompts formatted for Evaluations CLI schema v1:

- **Verified schema pin (`1.11.0`):** `wiqd@1.2.0-alpha.20261125.1` pins `@microsoft/m365-copilot-eval@1.18.0` (schema `1.10.0`), while npm `latest` is `1.19.0` (schema `1.11.0`). Setting `"schemaVersion": "1.11.0"` runs cleanly on **both** versions with zero `.bak` auto-migration files.
- **Strict item schema (`additionalProperties: false`):** Both `1.18.0` and `1.19.0` reject top-level `testId` or `category` properties on `SingleTurnEvaluation`. Stable join keys (`test_id`, `category`, `access_level`, `build_id`) live in `items[].extensions["com.contoso.eval"]`, and grouping labels (such as `["test_id:Q01", "category:revenue", "access:full_access"]`) live in `items[].tags` — both are echoed verbatim into the results JSON.

## 2. Run Your First Evaluation with `wiqd agent eval`

Replace `T_<agent-id>` with the Title ID from Stage 0 (or let `--env dev` resolve `M365_TITLE_ID` from `env/.env.dev`):

### Option A — Stage 1 Synthetic Trial Judge (GitHub Copilot Default)

`wiqd agent eval` defaults to `--judge-backend github-copilot` (requires `gh auth login --hostname github.com`). Use this default **only** for Stage 1 trials with synthetic Contoso data:

```powershell
# Run as the FullAccess Viewer test account
wiqd agent eval --path . --agent-id "T_<agent-id>" -c evals/starter.json --env dev `
  --account tester.full@contoso.com -o .evals/stage1-full.html

# Repeat as the EMEA Viewer test account
wiqd agent eval --path . --agent-id "T_<agent-id>" -c evals/starter.json --env dev `
  --account tester.emea@contoso.com -o .evals/stage1-emea.html
```

### Option B — Microsoft Foundry Judge (`--judge-backend azure`)

For real or production-like tenants, route LLM grading to your own Azure subscription from day one (full Foundry setup is covered in [Stage 3](stage-3-llm-judges.md)):

```powershell
wiqd agent eval --path . --agent-id "T_<agent-id>" -c evals/starter.json --env dev `
  --account tester.full@contoso.com --judge-backend azure -o .evals/stage1-full.html
```

### Option C — Standalone Evaluations CLI (`runevals`)

If you prefer calling `@microsoft/m365-copilot-eval` directly without `wiqd`:

```powershell
npx -y --package @microsoft/m365-copilot-eval@latest runevals `
  --prompts-file evals/starter.json `
  --m365-agent-id "T_<agent-id>" `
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

1. **Overall pass rate and item statuses:** Confirm all five test cases reached the declarative agent and returned non-empty responses without transport or timeout `error` states.
2. **Citations and grounding:** Verify the responses reference `Contoso Sales` (rather than generic knowledge or an uncertified decoy model).
3. **Access-level contrast:** Compare the revenue figures returned to `tester.full@contoso.com` (`$12.84M` FY2025 Gross Revenue) against `tester.emea@contoso.com` (`$3.78M` EMEA FY2025 Gross Revenue).
4. **Limits of default graders:** `Relevance` and `Coherence` confirm that the agent answered the question fluently, **not** that the numbers match the semantic model or that restricted regions stayed hidden. Stage 2 adds deterministic code checks for those guarantees.

## 5. Credits per Run and Debugging with Developer Mode

- **Stage 1 prompt budget:** `5 questions × 2 accounts × 1 repeat = 10 Copilot prompts` billed against your demo tenant's usage-based Copilot credits policy.
- **Debugging unexpected answers (`-developer on`):** When a starter prompt misses `Contoso Sales`, returns an abstention, or routes to the wrong knowledge source, open Microsoft 365 Copilot Chat signed in as that test account and send `-developer on` before re-asking the prompt. Developer mode exposes the agent's orchestration, grounding source selection, and tool/knowledge routing so you can diagnose whether the fix belongs in the semantic model or in `agent/instructions.md`.

**Previous:** [Stage 0 — Deploy](stage-0-deploy.md) · **Next:** [Stage 2 — Correct Answers](stage-2-correct-answers.md)
