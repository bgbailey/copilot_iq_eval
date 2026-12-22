# Evaluate Microsoft 365 Copilot answers grounded in Fabric IQ and Work IQ

When someone asks Microsoft 365 Copilot *"What was EMEA revenue last year, and does the variance need escalating?"*, the answer draws on two places: a number from a Power BI semantic model (Fabric IQ) and a rule from a policy document in SharePoint (Work IQ). This repo shows how to test answers like that end to end, the way your users get them.

It works the same way for **Copilot Chat** and for a **declarative agent**, using one runner (`runevals`, Microsoft 365 Copilot Evaluations CLI v2).

> Community accelerator, provided as-is. Not a Microsoft product. All data is fictional (Contoso).

Presenting rather than evaluating? The [Microsoft IQ demo script](microsoft-iq-demo/DEMO-SCRIPT.md) is a separate 20-minute walkthrough of Fabric IQ, Work IQ, Web IQ and the creator experience, on the same demo assets.

![The approach](docs/architecture/approach.png)

## Two ways in

### 1. Try Q12 — no tenant (under 15 minutes)

Run one command from the repository root using only Python's standard library — **no login, no package install, no Azure resources, and zero Copilot credits**:

```powershell
python scripts/show_q12.py
```

The script reads two **synthetic, unscored** EMEA fixtures (`samples/captured/chat-emea-fixture.json` and `samples/captured/agent-emea-fixture.json`) plus `evals/golden_questions.csv`, selects **Q12** by `test_id` and role (`emea`), and runs the repo's deterministic code checks as an **offline replay**:

| Prepared EMEA answer (synthetic fixture) | What you see from `show_q12.py` |
|---|---|
| **Copilot Chat** | **$3.78M: right. Policy: wrong.** Five business days, no escalation mailbox. Model link; no playbook citation. |
| **Declarative agent** | **$3.78M: right. Policy: right.** Two business days, correct mailbox (`variance-desk@contoso.com`), playbook cited. *Fixture evidence only.* |

> **Comparing targets vs. proving a fix:** Chat vs. Declarative Agent illustrates the difference between two front doors; it does not prove a fix worked. For a real before/after test, keep the **same** failed question, run-as user, and target, change one thing, and rerun with the same data and graders.

### 2. Run it in your tenant

When you are ready to test against your own demo tenant, follow the guides in order:

| Step | What you do | Guide |
|---|---|---|
| **1. Authorize and isolate** | Tenant admin consents WorkIQ Client App; operator configures two non-admin run-as test users (**Viewer**/item Read on the model workspace only, **no access** to the separate reviewer/results workspace), verifies RLS, seeds synthetic Contoso data, and shares the agent | [Step 1 — Set up](quickstart/1-setup.md) |
| **2. Prepare the workstation** | Install `@microsoft/m365-copilot-eval@preview`, verify `runevals --version`, accept EULA, optionally run `runevals --init-only`, sign in each tester interactively, and run `scripts/preflight.ps1` | [Step 1 — Set up](quickstart/1-setup.md) |
| **3. Prove the route before spending more** | Smoke-test **one code-only Q12** (one repeat per role/target, no default model judges) to verify both identities and routes before running the full suite | [Step 2 — Run](quickstart/2-run.md) |
| **4. Wire up review** | Upload `evals/golden_questions.csv` to `Files/golden/golden_questions.csv`, bind Fabric items, run `notebooks/run_eval.ipynb` for a complete publishable bundle (`run_manifest.json` + `gate.json`), and review on the 1-page Direct Lake Power BI scorecard | [Step 3 — Review & improve](quickstart/3-review-and-improve.md) · [Fabric setup](fabric/README.md) |

## Our point of view

**Evaluate the answer the user actually gets, as the user who gets it.**

- **Test through the real front door.** Send questions to Copilot Chat or the published agent, not to a model endpoint. You are testing grounding, routing, and permissions, not just the model.
- **Test as each kind of user, separate from the reviewer.** Row-level security means two run-as users can get two different correct answers to the same question. Reviewers work in a separate Fabric results workspace that test users cannot access.
- **Never let a good average hide a permission leak.** A confirmed out-of-scope disclosure vetoes the release gate even when overall accuracy exceeds the threshold — while keeping the failed run committed and visible for diagnosis.
- **Take the right answer from the data.** Expected numbers are calculated from the certified semantic model, so the test stays in step with the data.
- **Check the source, not just the wording.** A right-looking number from the sandbox model, an unauthorized host, or a public-web control citation still fails the source audit.
- **Run cheap checks first.** Code checks catch most problems for free. Add an optional LLM judge for nuance, and a human reviewer to sign off.

## Chat vs. agent

Running the same questions through both front doors answers two separate questions:

- **Copilot Chat** shows how ready your semantic model, row-level security, and SharePoint library are today with no custom agent.
- **Declarative agent** shows what scoping and routing instructions add on top.

## What's in the demo

Contoso has:

- one certified **Contoso Sales** semantic model with two security roles (`FullAccess` for all permitted sales rows, and `EMEA` for EMEA only — both tested as non-admin Viewers);
- an uncertified **Sales Sandbox** model with stale numbers, planted as a trap;
- a **Commercial Governance Playbook** in SharePoint with a unique canary mailbox (`variance-desk@contoso.com`), plus a draft document with out-of-date figures, also a trap;
- two least-privileged run-as test users (one per role) and a separate reviewer identity for the results workspace.

The **15 golden questions** (`Q01`–`Q15`: 14 core questions plus 1 web-grounding-off control) cover single numbers, routing between similar models, SharePoint canary policy lookup, questions that need both sources, and questions Copilot should decline.

## How a question gets scored

| Check | Question it answers | Cost |
|---|---|---|
| Number check (`numeric_match`) | Did the answer state the right figure for this user? | Free (code) |
| Leak & scope veto (`forbidden_terms`) | Did it leak a restricted figure (blocks release) or cite a decoy trap? | Free (code) |
| Policy & refusal check (`required_terms`) | Did it state the right action, canary mailbox, threshold comparator, and whole-unit deadline? | Free (code) |
| Source audit (`nb_load_results`) | Did it cite an authorized certified model/playbook (and reject public-web citations on Q15)? | Free (from run diagnostics) |
| Optional quality judge | Is the answer relevant, grounded, and complete? | LLM tokens (Azure / Foundry or GitHub Copilot) |
| Human review | Would we ship this answer? | Reviewer time |

Custom code checks and the optional completeness rubric live in `custom-evaluators/` (directory name required by `runevals`). Microsoft Foundry cloud evaluation scores only `Relevance`, `Coherence`, `Groundedness`, and `Similarity`; `LLMRubric` and custom Prompty evaluators (`answer_completeness`) need a direct Azure OpenAI connection or the GitHub Copilot judge (`--judge-backend github-copilot`).

## What this covers

| Source | Covered | Notes |
|---|---|---|
| Fabric IQ (Power BI semantic models) | Yes | Through Copilot Chat and the agent's native `Fabric` capability |
| Work IQ (SharePoint) | Yes | Policy questions with a canary fact found only in the playbook |
| Web grounding | As a control | Q15 rejects public-web citations (refusal alone does not prove tenant web grounding is disabled) |
| Foundry IQ | Not yet | See [what's next](deep-dives/README.md) |

## Going deeper (optional)

Explore the optional modules in [Deep dives](deep-dives/README.md) and the technical [Reference](docs/reference.md):

- **Trace the answer.** Match each Copilot turn to the DAX query that ran under the test user's identity.
- **Combined telemetry.** Mirror Agent 365 OpenTelemetry traces into Fabric zero-copy (`Mirrored Azure Monitor` + `eval_telemetry`) and join them with `SemanticModelLogs` DAX ([guide & diagrams](deep-dives/combined-telemetry/README.md)).
- **Statistics.** Repeat-run reliability and before/after significance testing.
- **Reviewer app.** A 3-tab Fabric app (`Results`, `Telemetry`, and `Review`) where reviewers inspect traces and sign off results.
- **Data agent evaluation.** Test a Fabric data agent on its own before testing it inside Copilot.
- **Production monitoring.** Turn Purview audit records and agent telemetry into new test questions.

## What you need (for a live tenant run)

- A demo Microsoft 365 tenant with **Microsoft 365 Copilot Premium** for the two test users, metered Copilot credits switched on, and an operator-approved spending cap
- Tenant admin approval of the [WorkIQ Client App](https://github.com/microsoft/work-iq/blob/main/ADMIN-INSTRUCTIONS.md)
- A Fabric capacity (trial is fine) and permission to create two separate workspaces (model workspace vs. reviewer/results workspace)
- Two non-admin test users with **Viewer** (or item-level Read) access on the model workspace only — never workspace Admin, Member, or Contributor, and no access to the reviewer workspace
- Node.js, the Microsoft 365 Copilot Evaluations CLI (`@microsoft/m365-copilot-eval@preview`), and Python — exact minimum and tested versions live in [Tested with](docs/tested-with.md)
- Optional: a Microsoft Foundry project (and Azure OpenAI connection for custom rubrics) for LLM judges

**Prompt budget:** one full run is `15 questions × 2 users × 3 repeats = 90 prompts` per target (`180` prompts for both Chat and the agent). Budget the initial Q12 smoke test and any targeted before/after reruns separately. Offline replay (`python scripts/show_q12.py` or `runevals --evaluate-only`) uses zero Copilot credits.

## Responsible use

- Use synthetic or approved test data only. Never commit tenant IDs, real user names, or real answers.
- Automated checks don't replace a Responsible AI review, security testing, or a permissions audit. See [TRANSPARENCY_FAQ.md](TRANSPARENCY_FAQ.md).

## Contributing and support

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) and [SUPPORT.md](SUPPORT.md).

Earlier milestones are archived read-only at git tags `v0.4-m7` and `v0.3-cfeval`.

MIT licence. Microsoft, Microsoft 365, Copilot, Microsoft Fabric, Power BI, and SharePoint are trademarks of the Microsoft group of companies.
