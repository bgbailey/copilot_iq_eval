# Evaluate Microsoft 365 Copilot answers grounded in Fabric IQ and Work IQ

When someone asks Microsoft 365 Copilot *"What was EMEA revenue last year, and does the variance need escalating?"*, the answer draws on two places: a number from a Power BI semantic model (Fabric IQ) and a rule from a policy document in SharePoint (Work IQ). This repo shows how to test answers like that end to end, the way your users get them.

It works the same way for **Copilot Chat** and for a **declarative agent**. The core walkthrough takes about 15 minutes once setup is complete.

> Community accelerator, provided as-is. Not a Microsoft product. All data is fictional (Contoso).

![The approach](docs/architecture/approach.png)

## Our point of view

**Evaluate the answer the user actually gets, as the user who gets it.**

- **Test through the real front door.** Send questions to Copilot Chat or the published agent, not to a model endpoint. You are testing the grounding, the routing, and the permissions, not just the model.
- **Test as each kind of user.** Row-level security means two people can get two different correct answers to the same question. Showing a number to someone who shouldn't see it counts as a failure, even when the number is right.
- **Take the right answer from the data.** Expected numbers are calculated from the certified semantic model, so the test stays in step with the data.
- **Check the source, not just the wording.** A correct-looking number from the sandbox model or a draft document is still wrong.
- **Run cheap checks first.** Code checks catch most problems for free. Use an LLM judge for the rest, and a person to sign off.
- **Repeat, then compare.** Copilot doesn't give identical answers every time. Run each question a few times, change one thing, then run it again.

## Chat vs. agent

Running the same questions through both front doors answers two separate questions:

- **Copilot Chat** shows how ready your semantic model, row-level security, and SharePoint library are today with no custom agent.
- **Declarative agent** shows what scoping and routing instructions add on top.

## What's in the demo

Contoso has:

- one certified **Contoso Sales** semantic model with two security roles (`FullAccess` for all regions, and `EMEA` for EMEA only);
- an uncertified **Sales Sandbox** model with stale numbers, planted as a trap;
- a **Commercial Governance Playbook** in SharePoint with a unique canary mailbox (`variance-desk@contoso.com`), plus a draft document with out-of-date figures, also a trap;
- two test users, one per role.

The **15 golden questions** (`Q01`–`Q15`: 14 core questions plus 1 web-grounding-off control) cover single numbers, routing between similar models, SharePoint canary policy lookup, questions that need both sources, and questions Copilot should decline.

## Quickstart

| Step | What you do | What you see |
|---|---|---|
| **1. Set up** ([guide](quickstart/1-setup.md)) | Load the Contoso model and playbook, create two test users, publish the agent, install `runevals` | Both users get the right revenue figure when they ask Copilot |
| **2. Run** ([guide](quickstart/2-run.md)) | Run the golden questions through Copilot Chat and through the agent, as each user | A pass/fail result for every question, user, and front door |
| **3. Review and improve** ([guide](quickstart/3-review-and-improve.md)) | Open the Power BI scorecard, fix one thing (for example, hide the sandbox model), then run again | Which questions changed, and why |

```powershell
# Ask the golden questions through the declarative agent, as the EMEA test user
runevals --env agent --m365-agent-id "<your-agent-id>" --account tester.emea@contoso.com --judge-backend azure --prompts-file evals/prompts.emea.agent.json --output .evals/run-001/agent-emea-r1.json --concurrency 1

# Same questions through Copilot Chat (ensure NO dotenv file in the repo root or env/ defines M365_AGENT_ID, AGENT_ID, or M365_TITLE_ID)
runevals --env chat --account tester.emea@contoso.com --judge-backend azure --prompts-file evals/prompts.emea.chat.json --output .evals/run-001/chat-emea-r1.json --concurrency 1

# Re-score saved answers offline (zero Copilot credits)
runevals --evaluate-only .evals/run-001/agent-emea-r1.json --judge-backend azure --output .evals/run-001/agent-emea-r1-rescored.json
```

> **Chat dotenv warning & publishable bundles:** `runevals` auto-loads `.env.local.user` and `.env` (as well as `env/.env.local*`) even under `--env chat`. Before running Chat directly from the CLI, make sure **no** dotenv file in the repo root or `env/` defines `M365_AGENT_ID`, `AGENT_ID`, or `M365_TITLE_ID`. Single ad-hoc CLI commands also omit `run_manifest.json` and load as incomplete in `nb_load_results` / `pl_load_results` — use [`notebooks/run_eval.ipynb`](notebooks/run_eval.ipynb) to check all dotenv layers upfront and produce the complete publishable bundle (`<target>-<access>-r<k>.json` + `run_manifest.json` + `gate.json`).

## How a question gets scored

| Check | Question it answers | Cost |
|---|---|---|
| Number check | Did the answer state the right figure for this user? | Free (code) |
| Leak check | Did it mention a region or figure this user shouldn't see? | Free (code) |
| Source check | Did it cite the certified model and the official playbook, not the traps? | Free (from run diagnostics) |
| Quality judge | Is the answer relevant, grounded, and complete? | LLM tokens (Azure / Foundry) |
| Human review | Would we ship this answer? | Reviewer time |

Custom code checks and the completeness rubric live in `custom-evaluators/` (required by `runevals`). Microsoft Foundry cloud evaluation scores only `Relevance`, `Coherence`, `Groundedness`, and `Similarity`; `LLMRubric` and custom Prompty evaluators (`answer_completeness`) need a direct Azure OpenAI connection or the GitHub Copilot judge (`--judge-backend github-copilot`).

## What this covers

| Source | Covered | Notes |
|---|---|---|
| Fabric IQ (Power BI semantic models) | Yes | Through Copilot Chat and the agent's native `Fabric` capability |
| Work IQ (SharePoint) | Yes | Policy questions with a canary fact found only in the playbook |
| Web grounding | As a control | One control question checks the answer came from tenant data, not the web |
| Foundry IQ | Not yet | See [what's next](deep-dives/README.md) |

## Going deeper (optional)

Explore the optional modules in [Deep dives](deep-dives/README.md) and the technical [Reference](docs/reference.md):

- **Trace the answer.** Match each Copilot turn to the DAX query that ran under the test user's identity.
- **Statistics.** Repeat-run reliability and before/after significance testing.
- **Reviewer app.** A 2-tab Fabric app where reviewers sign off results.
- **Data agent evaluation.** Test a Fabric data agent on its own before testing it inside Copilot.
- **Production monitoring.** Turn Purview audit records and agent telemetry into new test questions.

## What you need

- A demo Microsoft 365 tenant with **Microsoft 365 Copilot Premium** for agent and Copilot Chat test users, metered Copilot credits switched on, and a spending cap
- An **Admin-approved WorkIQ Client App** configured per the Evaluations CLI admin instructions
- A Fabric capacity (trial is fine) and permission to create two workspaces
- Two test users with **Viewer** access only (admin, member, and contributor roles bypass row-level security)
- Node.js, the Microsoft 365 Copilot Evaluations CLI (`@microsoft/m365-copilot-eval@preview`), and Python — exact tested versions are in [Tested with](docs/tested-with.md)
- Optional: a Microsoft Foundry project (and Azure OpenAI connection for custom rubrics) for the LLM judge

**Cost:** one full run is 15 questions × 2 users × 3 repeats = 90 prompts per target per run (180 prompts when running both Copilot Chat and the agent). Re-scoring saved answers uses zero Copilot credits; code checks are free, while an Azure/Foundry LLM judge still bills judge tokens.

## Responsible use

- Use synthetic or approved test data only. Never commit tenant IDs, real user names, or real answers.
- Automated checks don't replace a Responsible AI review, security testing, or a permissions audit. See [TRANSPARENCY_FAQ.md](TRANSPARENCY_FAQ.md).

## Contributing and support

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) and [SUPPORT.md](SUPPORT.md).

Earlier milestones are archived read-only at git tags `v0.4-m7` and `v0.3-cfeval`.

MIT licence. Microsoft, Microsoft 365, Copilot, Microsoft Fabric, Power BI, and SharePoint are trademarks of the Microsoft group of companies.
