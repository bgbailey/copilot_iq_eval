# Judges: Code Checks, Foundry Judges, and Human Calibration

Deterministic code checks catch exact numeric errors and forbidden leaks for zero token cost, while LLM judges catch framing omissions and subtle policy hallucinations that code cannot spot. This guide covers the two core judge modes, the GitHub Copilot trial judge footnote, custom `.prompty` rubrics, and a 20-answer human calibration checklist.

See [docs/tested-with.md](../../docs/tested-with.md) for tested CLI and model versions.

## 1. Two Core Judge Modes

| Mode | How You Run It | What It Grades | Cost and Governance |
|---|---|---|---|
| **Code checks only** | `runevals` with `evaluators_mode: "replace"` (`numeric_match`, `forbidden_terms`, `Citations`) plus post-run `source_audit` checks. | Exact or tolerant KPI values, forbidden strings or leaked cross-region values, citation presence, and certified vs. decoy source provenance. | Zero LLM judge token cost; fast and deterministic; ideal for every local edit and CI smoke check. Misses terse answers and fluent policy hallucinations that avoid forbidden words. |
| **Code checks + Microsoft Foundry judge** | `runevals --judge-backend azure --env dev` with `evaluators_mode: "extend"` (`Relevance`, `Coherence`, `Similarity`, `context`-backed `Groundedness`, `LLMRubric`, and `answer_completeness`). | Everything in code-only mode, plus claim-by-claim grounding against verified `context`, multi-part rubric assertions, and answer completeness. | Runs inside your demo Azure subscription with Entra RBAC (`az login`), Azure data boundary, and a pinned judge deployment (for example, `gpt-5-mini`). |

### Important Microsoft Foundry Cloud Evaluation Scope Note

When configuring `--judge-backend azure`, separate what Microsoft Foundry cloud evaluation runs from what runs against a direct Azure OpenAI endpoint:

- **Microsoft Foundry cloud evaluation (`AZURE_AI_PROJECT_ENDPOINT`)** scores only the four built-in metrics: `Relevance`, `Coherence`, `Groundedness`, and `Similarity`.
- **`LLMRubric` and custom Prompty evaluators (`answer_completeness`)** require either a direct Azure OpenAI connection (`AZURE_AI_OPENAI_ENDPOINT` and `AZURE_AI_API_VERSION` alongside `AZURE_AI_MODEL_NAME`) or the GitHub Copilot trial judge.

Set both sets of variables in your gitignored `env/.env.dev` when running the full Microsoft Foundry judged suite so built-in evaluators, `LLMRubric`, and `answer_completeness.prompty` all execute cleanly under your Azure data boundary.

## 2. Footnote: GitHub Copilot Trial Judge (`--judge-backend github-copilot`)

If you want to experiment with LLM grading on synthetic Contoso questions before provisioning Azure resources, `runevals --judge-backend github-copilot` uses your signed-in GitHub CLI (`gh auth login`) entitlement with zero Azure setup.

Treat `--judge-backend github-copilot` as a **developer trial path**, not a release gate, for two reasons:

- **`model=auto` drift:** By default the GitHub Copilot backend routes through `model=auto`, meaning the underlying judge model can change between runs and shift pass rates even when your Copilot agent did not change.
- **No governed Azure `.prompty` pinning:** While CLI v2 portable judge injection can invoke `answer_completeness` during ad-hoc trials, legacy Prompty flows do not run on GitHub Copilot and you do not get pinned Azure OpenAI deployments, Entra RBAC, or Azure data-boundary guarantees. Use `--judge-backend azure` with a pinned deployment and direct Azure OpenAI endpoint whenever custom `.prompty` rubrics gate releases.

## 3. Custom `.prompty` Rubrics (`answer_completeness.prompty`)

The repository includes `custom-evaluators/answer_completeness/answer_completeness.prompty` to catch terse answers (such as `"$1,548,504 [1]"`) that pass `numeric_match` yet omit the metric name, fiscal period, or regional scope.

Keep `parameters: {}` empty in the `.prompty` header for GPT-5 model compatibility: GPT-5 reasoning deployments reject legacy sampling parameters such as `temperature` or `max_tokens` when sent in chat requests.

```yaml
---
name: answer_completeness
description: Scores whether a business-data answer states the measure, period, scope, and numeric figure (1-5).
model:
  api: chat
  parameters: {}
inputs:
  user_prompt:
    type: string
  response:
    type: string
  expected_response:
    type: string
---
```

Design tips when authoring your own `.prompty` rubric:

- Require strict JSON output with a bounded integer score and a one-sentence reason so failures are auditable in the `checks` table.
- Anchor every integer level (`1` through `5`) with concrete pass/fail criteria instead of vague adjectives like "good" or "helpful".
- Return an explicit error (`INCONCLUSIVE`) when the judge output cannot be parsed rather than defaulting to `0` or `1`.

## 4. Practical 20-Answer Human Calibration Checklist

Never turn an LLM judge into a release gate until you measure how closely it agrees with domain reviewers. Run this 20-answer calibration loop before locking thresholds:

1. **Assemble 20 representative answers** covering clear passes, subtle numeric or period mismatches, terse-but-accurate replies, fluent policy hallucinations, and out-of-scope refusals.
2. **Grade blind with two human reviewers** using the written rubric alone, without showing any LLM scores.
3. **Resolve human disagreements first** and rewrite ambiguous rubric clauses until both reviewers agree on the pass/fail line for all 20 answers.
4. **Score the exact same 20 answers with your pinned Foundry judge** using `runevals --evaluate-only <captured-file> --judge-backend azure --env dev` so calibration consumes zero Copilot prompt credits.
5. **Measure agreement and error asymmetry:** Record overall pass/fail agreement alongside false-pass count (judge passed an answer humans failed) and false-fail count (judge failed an answer humans passed).
6. **Lock thresholds before gating:** Aim for at least 85% to 90% pass/fail agreement and near-zero false passes on row-level security and policy compliance items before agreeing on per-evaluator thresholds (such as `Groundedness >= 4`, `answer_completeness >= 4`) and the run-level gate threshold (`0.85` computed into `gate.json`).
7. **Re-calibrate on any change:** Repeat this 20-answer check whenever you edit a `.prompty` file, upgrade the pinned judge deployment, or add a new category of golden questions.
