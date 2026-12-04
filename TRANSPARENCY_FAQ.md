# Transparency & Limitations FAQ

This Responsible AI–style transparency note explains what this Work IQ Dev Tools + Microsoft Fabric evaluation demo measures, what it intentionally does **not** measure, and how to interpret results safely.

---

## 1. What does this evaluation loop measure?

- **Deterministic business-data accuracy (`numeric_match`, `forbidden_terms`):** Whether the deployed declarative agent states the expected numeric figure within tolerance (normalized for sign, scale suffixes, and percentages, rejecting target/quota figures cited as actuals) and avoids decoy names or restricted figures from outside the signed-in account's scope.
- **LLM response quality (`Relevance`, `Coherence`, `Similarity`, `Groundedness`, `answer_completeness`):** Built-in Evaluations CLI graders backed by a Microsoft Foundry GPT-5 judge (plus optional Azure OpenAI `.prompty` rubric scoring).
- **Repeatability & statistical comparison (`nb_after_run`, Rayfin scorecard):** Per-access-level pass rate, 95% Wilson confidence intervals, `pass^3` reliability across three repeats, and completeness-checked paired exact McNemar comparisons between baseline and candidate runs.
- **Optional engine DAX proof (`kql/dax_by_test_account.kql`):** Independent `SemanticModelLogs` verification of which semantic model and DAX query ran under each test account when Workspace Monitoring is enabled and `--concurrency 1` is used.

## 2. What does it NOT replace?

Per Microsoft Learn's [Agent evaluation overview](https://learn.microsoft.com/en-us/plugins/evaluation-overview), automated evaluations do **not** replace:

- **Responsible AI reviews** for safety, bias, and ethical risks.
- **Content moderation** and **security / prompt-injection testing**.
- **Comprehensive Entra / RLS permission audits** — `forbidden_terms` is an output-level guardrail, not by itself proof of row-level security. Always verify RLS with least-privileged `Viewer` / item-`Read` test accounts (never workspace Contributors, Members, or Admins) and separate reviewer-only evaluation workspaces from test accounts.
- **Performance or user-research testing.**

## 3. Important measurement caveats

- **Groundedness evidence:** Current Evaluations CLI runners pass `expected_response` as Groundedness evidence rather than the documents retrieved by the agent. Put verified facts into `expected_response` when enabling `Groundedness`.
- **Custom `.prompty` judges:** Foundry project variables (`AZURE_AI_PROJECT_ENDPOINT`, `AZURE_AI_MODEL_NAME`) run built-in LLM evaluators, while custom `.prompty` evaluators (`answer_completeness`) additionally require Azure OpenAI connection settings (`AZURE_AI_OPENAI_ENDPOINT`, `AZURE_AI_API_VERSION`).
- **Completeness gating:** `nb_after_run` validates every run against `run_manifest.json` (`expected_accounts`, `expected_repeats`, `expected_tests`) and marks incomplete or mismatched runs `complete = false`, blocking `pass^3` and McNemar significance claims until a complete run is ingested.
- **Workspace isolation for the Rayfin scorecard:** Because the `evals` SQL connector uses application authentication to display cross-access-level results, keep `eval_lh` and the Rayfin scorecard in a reviewer-only workspace that test accounts cannot access.
- **Synthetic data only:** All bundled tables (`samples/contoso/`), golden questions (`evals/golden_questions.csv`), datasets (`evals/*.json`), and sample results (`samples/results.sample.json`) use fictitious Contoso (`@contoso.com`) operations. Never commit real tenant IDs, workspace/item GUIDs, UPNs, secrets, or employee answers.

