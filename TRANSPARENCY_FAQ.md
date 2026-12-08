# Transparency & Limitations FAQ

This Responsible AI–style transparency note explains what this Microsoft 365 Copilot Evaluations CLI + Microsoft Fabric accelerator measures, what it intentionally does **not** measure, and how to interpret results safely.

---

## 1. What does this evaluation loop measure?

- **Deterministic business-data accuracy (`numeric_match`, `forbidden_terms`):** Whether Copilot Chat or the deployed declarative agent states the expected numeric figure within tolerance and avoids decoy names or restricted figures from outside the signed-in account's scope.
- **Source and canary verification:** Whether SharePoint policy answers draw from the official governance playbook (verified by the canary mailbox `variance-desk@contoso.com`, which is absent from agent instructions) rather than draft decoys or web search.
- **LLM response quality (`Relevance`, `Coherence`, `Similarity`, `Groundedness`, `LLMRubric`, `answer_completeness`):** Built-in Evaluations CLI judges backed by Microsoft Foundry, plus optional Azure OpenAI or GitHub Copilot rubric scoring.
- **Repeatability and optional deep-dive diagnostics:** Repeat-run pass rates and threshold gates (`gate.json`) in the core scorecard, with optional `SemanticModelLogs` DAX tracing, Wilson confidence intervals, `pass^k`, paired McNemar tests, and human sign-off in [Deep dives](deep-dives/README.md).

## 2. What does it NOT replace?

Per Microsoft Learn's [Agent evaluation overview](https://learn.microsoft.com/en-us/plugins/evaluation-overview), automated evaluations do **not** replace:

- **Responsible AI reviews** for safety, bias, and ethical risks.
- **Content moderation** and **security / prompt-injection testing**.
- **Comprehensive Entra / RLS permission audits** — `forbidden_terms` is an output-level guardrail, not by itself proof of row-level security. Always verify RLS with least-privileged `Viewer` / item-`Read` test accounts (never workspace Contributors, Members, or Admins) and separate reviewer-only evaluation workspaces from test accounts.
- **Performance or user-research testing.**

## 3. Important measurement caveats

- **Groundedness evidence:** In the tested Evaluations CLI, `Groundedness` evaluates against `items[].context` whenever nonblank (falling back to `items[].expected_response` when `context` is empty). It measures faithfulness to supplied reference facts rather than live document retrieval.
- **Foundry vs. direct Azure OpenAI judges:** Microsoft Foundry cloud evaluation scores only `Relevance`, `Coherence`, `Groundedness`, and `Similarity`. `LLMRubric` and custom Prompty evaluators (`answer_completeness`) need a direct Azure OpenAI connection or the GitHub Copilot judge (`--judge-backend github-copilot`).
- **Capture provenance (`capture_mode`):** Real tenant runs are tagged `capture_mode = "live_a2a"`, while bundled offline fixtures under `samples/` are tagged `capture_mode = "synthetic_fixture"`. Always check `capture_mode` and [Tested with](docs/tested-with.md) before citing results.
- **Completeness gating:** Core reporting filters on `committed_utc IS NOT NULL` and validates runs against `run_manifest.json` so incomplete or interrupted loads never distort scorecard metrics.
- **Workspace isolation for reviewer tools:** Keep `eval_lh`, `EvalScorecard`, and the optional Rayfin reviewer app in a reviewer-only workspace that restricted test accounts cannot access.
- **Synthetic data only:** All bundled tables (`samples/contoso/`), golden questions (`evals/golden_questions.csv`), datasets (`evals/*.json`), and sample results use fictitious Contoso (`@contoso.com`) operations. Never commit real tenant IDs, workspace/item GUIDs, UPNs, secrets, or employee answers.

