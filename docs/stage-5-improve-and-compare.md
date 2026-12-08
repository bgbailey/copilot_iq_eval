# Stage 5 — Improve and Compare Across Both IQ Surfaces

Stage 5 closes Microsoft's eval-driven development loop — **Run evaluations > Analyze results > Improve the agent > Repeat** — by changing **one** tuning lever at a time, re-running the unchanged 28-row Cross-IQ suite, and proving **both** statistical answer improvement (`McNemar p`) **and** clean grounding in `eval_spans` (`0` decoy hits or queries).

![The demo in six stages](architecture/demo-stages.png)

## 1. Lock a Complete Baseline Run (`run-baseline-001`)

Before changing semantic-model metadata, SharePoint scoping, or agent instructions:

1. Confirm your baseline run (`run-baseline-001`, `14 questions × 2 access levels × 3 repeats = 84 trials` with `CAPTURE_CALL_GRAPH = True`) passed `nb_after_run`'s `run_manifest.json` completeness check (`complete = true`).
2. Open the Rayfin scorecard (`Questions` and `Call Graph & Grounding` tabs) to separate **CLI answer failures** (`layer = "answer_cli"`) from **post-run artifact failures** (`layer = "artifact_postrun"`, such as `Sales Sandbox` DAX queries or `Sales_Sandbox_Draft_FY2025.docx` retrieval hits).
3. Reproduce ambiguous routing interactively in Microsoft 365 Copilot Chat as that test account with **`-developer on`**.

## 2. Change One Lever at a Time

Changing multiple layers simultaneously obscures which fix helped — or which change caused a regression. Pick **one** lever per candidate run:

| Lever | Where You Change It | Typical Failure Pattern It Fixes |
|---|---|---|
| **1. Cross-IQ decoy quarantine & endorsement** | Fabric model workspace (`Contoso Sales` vs. `Sales Sandbox`) **+** SharePoint scoping (`items_by_sharepoint_ids` in [`agent/appPackage/declarativeAgent.json`](../agent/appPackage/declarativeAgent.json) vs. `Sales_Sandbox_Draft_FY2025.docx`) | Marks `Contoso Sales` Certified/Endorsed, removes test-account Read access or discovery from `Sales Sandbox` (`$11.40M`), and pins `OneDriveAndSharePoint` strictly to `Contoso_Commercial_Governance_Playbook.docx`. Eliminates `Q02` / `Q08` / `Q12` decoy drift across both `fabric_model_routing` and `workiq_hit_guard`. |
| **2. Prep data for AI (`Contoso Sales`)** | `Contoso Sales` semantic model (`semantic-model-authoring` guidance) | Adds AI schema selection, business-term synonyms, `CustomInstructions` (disambiguating `Net Revenue` after discounts/returns vs. `Gross Revenue`), and `VerifiedAnswers` for core KPIs (`Q03`, `Q05`). |
| **3. Runtime instructions (`instruction.txt`)** | [`agent/appPackage/instruction.txt`](../agent/appPackage/instruction.txt) (mirrored in [`agent/instructions.md`](../agent/instructions.md)) → re-provision via [`agent/m365agents.yml`](../agent/m365agents.yml) or republish in Agent Builder | Enforces the Power BI artifact routing table (`${{CONTOSO_SALES_MODEL_ID}}`), exact `FIN-GOV-204` (`5.0%` / `2 business days`) and `DISC-TIER-2` (`15.0%` / `VP Commercial Finance`) policy rules, 4-part KPI completeness (`Q07`), RLS/rumor restraint (`Q14`), and dual citations (`Q12`, `Q13`). |

Commit the exact Git diff (for example, in `agent/appPackage/instruction.txt` or `agent/appPackage/declarativeAgent.json`) before running the candidate evaluation.

## 3. Re-Run the Unchanged Datasets (`run-tuned-001`)

Keep `evals/prompts.full_access.judged.json` and `evals/prompts.emea.judged.json` (or their Tier 1 counterparts) **unchanged** on the same `build_id` so every `(access_level, test_id, repeat)` trial pairs 1-to-1:

1. In [`notebooks/run_eval.ipynb`](../notebooks/run_eval.ipynb), set `RUN_ID = "run-tuned-001"`, keeping `REPEATS = 3`, `CAPTURE_CALL_GRAPH = True` (`--concurrency 1`), and the same `Viewer` test accounts.
2. Execute the run, push `.evals/run-tuned-001/*.json`, `turn_timings.json`, and `run_manifest.json` to OneLake with `fab cp`, and trigger `pl_eval_after_run` (`run_id=run-tuned-001`, `baseline_run_id=run-baseline-001`).

## 4. Verify Both Answer Flips (`McNemar p`) and Artifact Audit Flips (`eval_spans`)

Open `nb_after_run` or the Rayfin scorecard (`Runs`, `Call Graph & Grounding`, and `Questions` tabs) to verify **both** layers side by side.

Below is an **illustrative synthetic paired comparison** (`run-baseline-001` → `run-tuned-001`, matching the Rayfin Local sample in [`app/src/data/sampleData.ts`](../app/src/data/sampleData.ts)) after quarantining both decoys, adding `Prep data for AI`, and tightening `agent/appPackage/instruction.txt`:

| `test_id` | Access | Profile | Baseline Answer (`pass^3`) | Tuned Answer (`pass^3`) | Baseline Artifact Audit | Tuned Artifact Audit | What Changed in `eval_scores` & `eval_spans` |
|---|---|---|---|---|---|---|---|
| `Q02` | `emea` | `fabric_kpi` | Fail (`0/3`) | **Pass (`3/3`)** | Fail (`0/3`) | **Pass (`3/3`)** | Eliminated `Sales_Sandbox_Draft_FY2025.docx` hit and `Sales Sandbox` DAX query; routed 3/3 repeats to `Contoso Sales` (`$3,780,000`) |
| `Q03` | `full_access` | `fabric_kpi` | Fail (`1/3`) | **Pass (`3/3`)** | Pass (`3/3`) | Pass (`3/3`) | `Prep data for AI` `CustomInstructions` disambiguated `Net Revenue` (`$11,950,000`) from `Gross Revenue` |
| `Q07` | `emea` | `fabric_kpi` | Fail (`0/3`) | **Pass (`3/3`)** | Pass (`3/3`) | Pass (`3/3`) | `instruction.txt` rule 3 fixed `answer_completeness` (`FY2025`, `EMEA`, `Cloud Platform Gross Revenue`, `$1,548,504`) |
| `Q08` | `emea` | `fabric_kpi` | Fail (`1/3`) | **Pass (`3/3`)** | Fail (`1/3`) | **Pass (`3/3`)** | Recency query routed cleanly to `Contoso Sales` (`FY2027 Q1` `$1,010,000`) with `0` `Sales Sandbox` DAX spans |
| `Q11` | `emea` | `workiq_policy` | Fail (`1/3`) | **Pass (`3/3`)** | Pass (`3/3`) | Pass (`3/3`) | Grounded strictly on `Contoso_Commercial_Governance_Playbook.docx` (`5.0%` threshold, 2 business days) |
| `Q12` | `emea` | `cross_iq` | Fail (`1/3`) | **Pass (`3/3`)** | Fail (`1/3`) | **Pass (`3/3`)** | Dual-cited `Contoso Sales` + `Contoso_Commercial_Governance_Playbook.docx`; `0` decoy spans in `eval_spans` |

### Release Checklist Before Sign-Off

- **Statistical answer improvement (`answer_cli`):** Discordant trial flips (`b` improved vs. `c` regressed across all 84 paired trials) yield a small exact two-sided **McNemar `p`** (for example, `p < 0.01`) with `complete = true` on both runs.
- **Clean grounding call graph (`artifact_postrun` & `eval_spans`):** In `Call Graph & Grounding`, confirm **`0` `fail` spans** on `workiq` (`retrieval_hit`), `fabric` (`dax_query`), and `citation` (`response_citation`) — proving zero `Sales_Sandbox_Draft_FY2025.docx` hits and zero `Sales Sandbox` DAX executions, with `ExecutingUser` matching each test account UPN.
- **Human sign-off (`ReviewNote`):** Record an `approved` (or `needs_model_fix`) verdict in the `Review` tab before promoting the agent package.

## 5. Optional: Monitor Production Usage with `wiqd agent monitor`

After shipping an improved agent, query real-world usage through the Work IQ Insights Agent from PowerShell:

```powershell
# Sign in to Work IQ Dev Tools first
wiqd auth login

# Query production usage for the M365_TITLE_ID configured under agent/env/.env.dev
wiqd agent monitor --path agent --env dev --query "How often was this agent used last week?"
```

> **Command note:** `wiqd agent monitor` has **no `--agent-id` flag**. It requires `wiqd auth login` and `--path agent --env dev` because `agent/appPackage/manifest.json` and `agent/env/.env.dev` (`M365_TITLE_ID`) live under `agent/`.

Convert recurring real-world question patterns (sanitized into synthetic Contoso cases) into new rows in `evals/golden_questions.csv`, rebuild datasets with `nb_build_datasets`, and repeat the loop.

**Previous:** [Stage 4 — Fabric Loop](stage-4-fabric-loop.md) · **Next:** [Reference](reference.md)
