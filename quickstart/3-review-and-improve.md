# Step 3: Review and improve

Land your run files in OneLake, inspect the 1-page Power BI scorecard, change one thing at a time, and rerun the same questions to verify what actually improved.

![One evaluation run, step by step](../docs/architecture/one-run.png)

## 1. Upload results to OneLake and load the core tables

`nb_load_results` / `pl_load_results` expects a complete publishable bundle produced by [`notebooks/run_eval.ipynb`](../notebooks/run_eval.ipynb) (`<target>-<access>-r<k>.json` slices + `run_manifest.json` + `gate.json`). Single ad-hoc `runevals` CLI commands without `run_manifest.json` load as incomplete and stay uncommitted (`committed_utc IS NULL`).

Fabric CLI (`fab cp`) rejects directory copies in both directions for OneLake, so copy each file explicitly — or set `PUBLISH_TO_FABRIC = True` in [`notebooks/run_eval.ipynb`](../notebooks/run_eval.ipynb) to upload all slice and sidecar files individually and trigger `pl_load_results` automatically:

```powershell
# Copy each result slice file explicitly (repeat for r2, r3, and any optional turn_timings.json)
fab cp .evals/run-001/chat-emea-r1.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/chat-emea-r1.json"
fab cp .evals/run-001/agent-emea-r1.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/agent-emea-r1.json"
fab cp .evals/run-001/chat-full_access-r1.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/chat-full_access-r1.json"
fab cp .evals/run-001/agent-full_access-r1.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/agent-full_access-r1.json"

# Copy the required run manifest and gate files
fab cp .evals/run-001/run_manifest.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/run_manifest.json"
fab cp .evals/run-001/gate.json "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/runs/run-001/gate.json"

# Trigger the post-run loader pipeline
fab job run "Contoso Eval.Workspace/pl_load_results.DataPipeline" -P run_id:string=run-001
```

The pipeline runs `nb_load_results` and populates three core Delta tables in `eval_lh`:

- `runs` — one row per run, front door (`chat` or `agent`), user role, repeat, pass/fail gate result, and `capture_mode`. Reporting filters on `committed_utc IS NOT NULL` so incomplete or interrupted loads never appear in the scorecard.
- `answers` — one row per question × user × repeat × front door, storing expected vs. actual answers, cited sources, and overall pass/fail status.
- `checks` — one row per check (`numeric_match`, `forbidden_terms`, citation/retrieval checks, and optional LLM judge scores).

## 2. Read the 1-page Power BI scorecard (`EvalScorecard`)

Open `EvalScorecard` (Direct Lake over `eval_lh`) in your reviewer-only Fabric workspace. Everything you need fits on one page:

- **Pass rate by Front Door × User:** compare `chat` vs `agent` across `full_access` and `emea`.
  - If both front doors fail the same question, fix the underlying semantic model, permissions, or SharePoint content.
  - If Copilot Chat passes and the agent fails (or vice versa), fix the agent's scoping or routing instructions.
- **Question grid (`Q01`–`Q15`):** spot steady failures, trap hits (`Sales Sandbox` or `Sales_Sandbox_Draft_FY2025.docx`), row-level security leaks, web-off control issues, or flaky questions across the three repeats.
- **Single-page failure drill-in:** click any failing question to read the expected answer, Copilot's actual answer, cited sources, and exact failed checks without leaving the page.

## 3. Change one lever at a time

Changing several layers at once hides which fix helped and which one introduced a regression. Pick **one** lever per candidate run:

| Lever | Where you change it | Problems it usually fixes |
|---|---|---|
| **Quarantine traps** | Model workspace (**Sales Sandbox**) and SharePoint library scoping | Wrong-source numbers ($11.40M draft) or draft document citations |
| **Tune Prep data for AI** | **Contoso Sales** semantic model (AI schema, synonyms, custom instructions, verified answers) | Confused measures (Net vs. Gross revenue) or missed KPIs in both Chat and the agent |
| **Refine agent routing** | `agent/basic/` instructions (routing only — never paste policy answers into instructions) | Missing SharePoint lookups, missing citations, or weak refusal wording in the agent |

Commit your change, keep the golden datasets and graders unchanged, rerun the **same** failed question, run-as user, and target under a new run ID (for example `run-002`), and reload into `eval_lh`. Compare `run-001` vs. `run-002` side by side in `EvalScorecard` to confirm the single change improved the target without regressing passing questions or introducing a permission leak.

## 4. Go deeper when you need it

When you are ready to move past the core walkthrough, explore the optional modules in [Deep dives](../deep-dives/README.md):

- **Trace the answer:** correlate Copilot turns with Fabric `SemanticModelLogs` DAX queries under each test user's identity.
- **Statistics:** repeat-run reliability (`pass^k`), Wilson confidence intervals, and paired McNemar significance testing.
- **Reviewer app:** a 2-tab Fabric Apps (`@microsoft/rayfin`) scorecard where human reviewers record sign-off notes.
- **Data agent evaluation:** test a Fabric data agent on its own with `fabric-data-agent-sdk` before testing it inside Copilot.
- **Judges & production monitoring:** calibrate LLM judges and turn Purview audit logs or Agent 365 telemetry into new golden questions.

---

**Previous:** [Step 2 — Run the evaluation](2-run.md) · [Deep dives](../deep-dives/README.md) · [Reference](../docs/reference.md)
