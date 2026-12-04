# Stage 3 — LLM Judges and Quality Gates

Stage 3 layers **LLM-as-judge quality signals** on top of Stage 2's deterministic checks (`evaluators_mode: "extend"`), routes grading to your own **Microsoft Foundry** project (`--judge-backend azure`), adds an optional `.prompty` completeness rubric, and enforces a pass-rate gate with `--threshold 0.85`.

![One evaluation cycle, step by step](architecture/evaluation-loop.png)

## 1. Choose the Judge Backend

| Judge Backend | CLI Flag | Where Prompts & Answers Go | Recommended Use |
|---|---|---|---|
| **Microsoft Foundry / Azure OpenAI** | `--judge-backend azure` | Your **demo Azure subscription** (Foundry project with GPT-5 series model) | **Recommended** for real tenants, Stage 3+, and any release gate |
| **GitHub Copilot** *(default in `wiqd`)* | `--judge-backend github-copilot` | GitHub Copilot judge service (via `gh auth login`) | Stage 1 synthetic Contoso trials only |

## 2. Configure Microsoft Foundry and Local Environment Variables

1. In your **demo Azure subscription**, create or reuse a **Microsoft Foundry** project with a **GPT-5 series** model deployment.
2. Assign your signed-in workstation account the **Azure AI Developer** (or **Azure AI User** / Foundry User) RBAC role on the Foundry project.
3. Sign in from PowerShell:

   ```powershell
   az login
   ```

4. Add your judge settings to gitignored `env/.env.dev.user` (modeled on [`env/.env.dev.example`](../env/.env.dev.example) — **never commit** `.env.*.user`):

   ```dotenv
   # Built-in LLM evaluators (Relevance, Coherence, Similarity, Groundedness) via Microsoft Foundry
   AZURE_AI_PROJECT_ENDPOINT=https://<foundry-resource>.services.ai.azure.com/api/projects/<project-name>
   AZURE_AI_MODEL_NAME=<gpt-5-deployment-name>
   ```

### Important Caveat for Custom `.prompty` Evaluators (`answer_completeness`)

Built-in LLM evaluators (`Relevance`, `Coherence`, `Similarity`, `Groundedness`) work with the two Foundry project variables above. **Custom `.prompty` evaluators** — including [`custom-evaluators/answer_completeness/answer_completeness.py`](../custom-evaluators/answer_completeness/answer_completeness.py) and [`answer_completeness.prompty`](../custom-evaluators/answer_completeness/answer_completeness.prompty) — additionally require **Azure OpenAI connection variables**:

```dotenv
# Required when running custom .prompty evaluators such as answer_completeness
AZURE_AI_OPENAI_ENDPOINT=https://<openai-resource>.openai.azure.com/
AZURE_AI_API_VERSION=2024-12-01-preview
AZURE_AI_MODEL_NAME=<deployment-name>
```

If you only configure `AZURE_AI_PROJECT_ENDPOINT` and `AZURE_AI_MODEL_NAME`, built-in LLM evaluators run normally while `answer_completeness` returns `{"error": "INCONCLUSIVE: answer_completeness requires Azure OpenAI model_config ..."}` cleanly until the Azure OpenAI variables are configured (or omit `answer_completeness` from the item's `evaluators` map).

## 3. Inspect `evals/prompts.judged.json` and What Each Grader Proves

[`evals/prompts.judged.json`](../evals/prompts.judged.json) uses `"schemaVersion": "1.11.0"`, top-level `"default_evaluators": { "Relevance": {}, "Coherence": {}, "Similarity": {} }`, and item-level `"evaluators_mode": "extend"` so the built-in LLM graders run **alongside** `Groundedness`, deterministic correctness checks, and `answer_completeness`:

| Grader | Type | What It Checks | What It Does **Not** Prove |
|---|---|---|---|
| `numeric_match` | Code (`custom-evaluators/numeric_match/`) | Exact/tolerant match of signed, scaled (`K`/`M`/`B`), currency, and `%` numbers against truth DAX | Prose clarity or whether the stated scope/period is explained |
| `forbidden_terms` | Code (`custom-evaluators/forbidden_terms/`) | Output-level guardrail catching forbidden strings and format-normalized restricted values | Engine-side RLS enforcement or certified model routing (combine with `Viewer` accounts + Stage 4 DAX trace) |
| `Relevance` | Built-in LLM | Whether the response directly addresses the user's prompt | Numeric accuracy |
| `Coherence` | Built-in LLM | Logical structure and readability of the prose | Factual grounding |
| `Similarity` | Built-in LLM | Semantic alignment between the agent's answer and `expected_response` | Exact digit precision (use `numeric_match` for numbers) |
| `Groundedness` | Built-in LLM | Support of claims against the provided evidence *(see caveat below)* | Direct verification of live DAX/document retrieval |
| `answer_completeness` | Custom `.prompty` (`custom-evaluators/answer_completeness/`, threshold `4`/5) | Whether the response explicitly states the measure, fiscal period, access/regional scope, and numeric figure | Requires Azure OpenAI env vars (`AZURE_AI_OPENAI_ENDPOINT`, `AZURE_AI_API_VERSION`, `AZURE_AI_MODEL_NAME`) |

> **Groundedness evidence caveat:** Current Evaluations CLI runners pass `expected_response` as the Groundedness evidence input — **not** the item's `context` field and **not** the rows or documents retrieved by the agent. Always write verified facts (measure, figure, fiscal period, and regional scope) directly into `expected_response` so `Groundedness` measures faithful alignment with verified truth.

## 4. Run with `--judge-backend azure` and `--threshold 0.85`

```powershell
wiqd agent eval --path . --agent-id "T_<agent-id>" -c evals/prompts.judged.json --env dev `
  --account tester.full@contoso.com --judge-backend azure --threshold 0.85 `
  -o .evals/run-002/full-r1.json
```

### How `--threshold 0.85` Is Calculated

- `--threshold 0.85` aligns with Microsoft Learn's `80–90%` quality bar and computes **passed items divided by total items** (`passed_items / total_items >= 0.85`).
- Each test case ends with an explicit item status: `pass`, `fail`, `partial`, or `error`.
- Only `pass` items increment the numerator; `partial` and `error` items (such as `INCONCLUSIVE` numeric checks or transient judge errors) are preserved cleanly and cause the gate to fail if too many items degrade.
- Exit code `0` means the run met `>= 85%` item pass rate; exit code `1` fails a release gate cleanly.

## 5. Re-Score Saved Answers Offline with `runevals --evaluate-only`

When you iterate on a `.prompty` rubric or test a newer judge model, you do **not** need to re-invoke the deployed agent, spend extra Copilot credits, or sign in as the test accounts again. Re-score saved responses directly with standalone `runevals`:

```powershell
npx -y --package @microsoft/m365-copilot-eval@latest runevals `
  --evaluate-only `
  --prompts-file .evals/run-002/full-r1.json `
  --output .evals/run-002/full-r1-rescore.html
```

This replays only the local code graders and configured Azure LLM judges against the captured responses.

**Previous:** [Stage 2 — Correct Answers](stage-2-correct-answers.md) · **Next:** [Stage 4 — Fabric Loop](stage-4-fabric-loop.md)
