# Stage 5 — Improve and Compare

Stage 5 closes Microsoft's eval-driven development loop — **Run evaluations > Analyze results > Improve the agent > Repeat** — by changing **one** tuning lever at a time, re-running the exact same datasets, and checking whether the improvement is statistically meaningful rather than random variation.

![The demo in six stages](architecture/demo-stages.png)

## 1. Lock a Complete Baseline Run

Before changing the semantic model or agent instructions:

1. Confirm your baseline run (`run-001`, 3 repeats across `full_access` and `emea`) passed `nb_after_run`'s manifest completeness check in Stage 4.
2. Open the Rayfin scorecard (`Questions` view) and list the failing or flaky (`pass^3 = 0`) test cases.
3. For any question where the agent routed to the wrong model, dropped a filter, or misread a measure name, reproduce it interactively in Microsoft 365 Copilot Chat as that test account with **`-developer on`** to see the exact grounding and orchestration trace.

## 2. Change One Lever at a Time

Changing multiple layers simultaneously makes it impossible to know which fix helped — or which change introduced a regression. Pick **one** lever per candidate run:

| Lever | Where You Change It | Typical Failure Pattern It Fixes |
|---|---|---|
| **1. Prep data for AI** | `Contoso Sales` semantic model (following `semantic-model-authoring` guidance) | Add AI schema selection, business-term synonyms (e.g., mapping "top-line sales" → `Gross Revenue`), `CustomInstructions`, and `VerifiedAnswers` for core KPIs. Fixes wrong measure selection and inconsistent aggregations. |
| **2. Agent instructions** | [`agent/instructions.md`](../agent/instructions.md) → paste & republish in Agent Builder | Require the agent to state the measure, fiscal period, regional scope, and exact unit, and to refuse cleanly when a user asks about regions outside their access scope. Fixes `answer_completeness` and scope ambiguity. |
| **3. Endorsement & decoy quarantine** | Fabric workspace (`Contoso Sales` vs. `Sales Sandbox`) | Mark `Contoso Sales` as Certified/Endorsed and remove or restrict the stale `Sales Sandbox` decoy model from discovery. Fixes decoy-model drift and FY2024 vs. FY2025 mismatches. |

Commit your change to Git (for example, the diff in `agent/instructions.md`) before running the candidate evaluation so the improvement is traceable.

## 3. Re-Run the Unchanged Datasets

Keep `evals/prompts.full_access.json`, `evals/prompts.emea.json`, and `evals/prompts.judged.json` **unchanged** (same `build_id`) so every question forms an exact paired comparison:

1. In `notebooks/run_eval.ipynb`, bump `RUN_ID = "run-002"` (keeping `REPEATS = 3` and the same `Viewer` test accounts).
2. Run the evaluation loop, push `.evals/run-002/*.json` and `run_manifest.json` with `fab cp`, and trigger `pl_eval_after_run` (`run_id=run-002`).

## 4. Read Before-and-After Flips and McNemar's Exact p-Value

Open `nb_after_run` (or the Rayfin scorecard's `Runs` and `Questions` views) to compare `run-001` (baseline) against `run-002` (candidate).

Below is an **illustrative synthetic example** of a paired per-question flip table after adding Prep data for AI metadata (`CustomInstructions` + `VerifiedAnswers`) to `Contoso Sales` (figures are illustrative demo output to show how to read the table):

| `test_id` | Access Level | Prompt Summary | `run-001` (`pass^3`) | `run-002` (`pass^3`) | Flip | Diagnosis |
|---|---|---|---|---|---|---|
| `Q01` | `full_access` | FY2025 gross revenue | Pass (3/3) | Pass (3/3) | Unchanged | Stable across both runs |
| `Q01` | `emea` | FY2025 gross revenue | Pass (3/3) | Pass (3/3) | Unchanged | EMEA RLS (`$3.78M`) preserved |
| `Q03` | `full_access` | FY2025 net revenue | Fail (1/3) | Pass (3/3) | **Fixed (`b`)** | Previously returned gross revenue on 2/3 repeats; `CustomInstructions` disambiguated Net vs. Gross |
| `Q05` | `emea` | FY2025 gross margin % | Fail (0/3) | Pass (3/3) | **Fixed (`b`)** | Verified answer clarified `DIVIDE(gross_profit, gross_revenue)` (`42.0%`) |
| `Q10` | `full_access` | Q3 QoQ revenue growth % | Fail (1/3) | Pass (3/3) | **Fixed (`b`)** | Period-over-period definition stabilized |
| `Q17` | `full_access` | EMEA FY2025 gross revenue | Pass (3/3) | Fail (2/3) | **Regressed (`c`)** | One repeat omitted the `$` unit; investigate before shipping |

### How to Interpret the Summary Statistics

- **Discordant pairs (`b` vs. `c`):** `b` counts paired items that flipped `fail → pass` (fixed); `c` counts items that flipped `pass → fail` (regressed). Exact two-sided **McNemar's p-value** tests whether `b` vs. `c` is unlikely to be chance alone (smaller `p`, typically `< 0.05`, signals a statistically meaningful shift).
- **Completeness gate:** `nb_after_run` refuses to compute `pass^3` or McNemar's p-value if either run failed its `run_manifest.json` completeness check — never compare a partial run against a complete baseline.
- **Test-set sizing:** A 20-question suite (`20–50` core tier) catches large regressions quickly, but its Wilson 95% confidence intervals remain wide. As your agent matures, expand `evals/golden_questions.csv` to `50–100` domain/edge cases and `100+` production regression cases targeting Microsoft Learn's `80–90%` quality bar.
- **Human sign-off:** Inspect any regression (`c`) in the Rayfin scorecard's `Questions` tab and record an explicit approval or hold verdict in `Review` (`ReviewNote`).

## 5. Optional: Monitor Production Usage with `wiqd agent monitor`

After shipping an improved agent, you can ask the Work IQ Insights Agent about real-world usage from PowerShell:

```powershell
# Sign in to Work IQ Dev Tools first
wiqd auth login

# Query production usage for the M365_TITLE_ID configured in env/.env.dev
wiqd agent monitor --path . --env dev --query "How often was this agent used last week?"
```

> **Command note:** `wiqd agent monitor` has **no `--agent-id` flag**. It requires `wiqd auth login` and automatically reads `M365_TITLE_ID` from `env/.env.dev`.

Turn recurring real-world user questions or failure patterns (rewritten into synthetic Contoso cases) into new rows in `evals/golden_questions.csv`, rebuild datasets with `nb_build_datasets`, and start the next iteration of the loop.

**Previous:** [Stage 4 — Fabric Loop](stage-4-fabric-loop.md) · **Next:** [Reference](reference.md)
