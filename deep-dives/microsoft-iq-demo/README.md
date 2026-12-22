# Microsoft IQ Demo: Fabric IQ, Work IQ and Web IQ in Microsoft 365 Copilot

A 25-minute, iterative demo that shows what Microsoft IQ means in practice. One conversation in Microsoft 365 Copilot goes from a KPI, to a root cause, to a policy, to an action, using three kinds of intelligence:

- **Fabric IQ:** certified Power BI semantic models (`Sales Analytics`, `Finance`, `Service Operations`) with row-level security.
- **Work IQ:** documents in SharePoint (an operating plan, a reliability standard, review notes, and the Commercial Governance Playbook).
- **Web IQ:** Copilot's web grounding for public context.

An optional sixth act (about 6 minutes) puts on the builder hat: it encodes a policy as governed measures in a Fabric semantic model from a coding agent, then shows Copilot using them. An optional seventh act (about 7 minutes) puts on the creator hat: it repeats the Fabric, Work IQ and Web IQ arc as one Copilot Cowork task and ends with a finished PowerPoint.

The emphasis is Fabric data: five Fabric turns come first, and the other IQs join one at a time. Everything here was rehearsed live on the reference demo tenant; the expected numbers below come from the certified models.

> **Worked example, not a portable seed.** The numbers and region names (East, West, Central, International; categories Bikes, Components, Accessories, Clothing, Services; FY2023 to FY2027) come from the reference demo models, not from `samples/contoso/tables`. If your models differ, regenerate the expected values with the DAX in [Ground truth](#ground-truth) and adjust the plan targets in `samples/contoso/build_demo_docs.py`.

## Contents of this folder

| File | Purpose |
|---|---|
| [`prompts.json`](prompts.json) | Every prompt, expected result, and talk track (single source of truth) |
| [`build_prompt_deck.py`](build_prompt_deck.py) | Builds a click-to-copy presenter page from `prompts.json` |
| [`show_dax_trace.py`](show_dax_trace.py) | Proof page: the DAX Copilot ran, per model, as the signed-in user |
| [`authoring_mcp_bridge.py`](authoring_mcp_bridge.py) | Act 6: stdio bridge that lets Copilot CLI use the hosted Power BI authoring MCP with the Azure CLI profile you choose |
| [`authoring-mcp.example.json`](authoring-mcp.example.json) | Act 6: MCP server entry to copy and fill in (no secrets) |
| [`../../samples/contoso/build_demo_docs.py`](../../samples/contoso/build_demo_docs.py) | Builds the three Work IQ documents |

## Setup

1. Deploy the accelerator's certified models, the row-level security roles and the Commercial Governance Playbook (see [Stage 0](../../docs/stage-0-deploy.md)).
2. Build the three extra SharePoint documents and upload them to their own folder, separate from the playbook folder:

   ```powershell
   python samples/contoso/build_demo_docs.py --out samples/contoso/demo_docs
   ```

3. Wait for SharePoint to index them (it took under 30 minutes on the reference tenant), then check with Copilot: `Find the FY2027 Q1 Regional Operating Plan in SharePoint.`
4. Sign in to Copilot as a user with access to all regions. Pre-sign a second window as the East-scoped test user for the governance beat.
5. Keep the Fabric capacity running and warm: run one Fabric-backed prompt 15 minutes before you start. Fabric-backed answers take 40 to 90 seconds.
6. For Act 6 only, set up the [builder client](#builder-client-act-6).
7. For Act 7 only, give the demo users Cowork access: in the Microsoft 365 admin center go to **Copilot > Cost management > Configuration**, add an identity spending policy that selects only **Cowork** for the group of demo users, with monthly caps, and bill it to your pay-as-you-go subscription. A spending policy is what grants access; a low cap does not block it. Cowork then appears next to Chat in Copilot, and its Fabric IQ plugin is added by default.

### The three documents

They extend the playbook story without repeating its canary facts (the 5.0% variance rule and the escalation mailbox stay only in the playbook, so the playbook remains the single source for them).

| Document | What it holds |
|---|---|
| `Contoso_FY2027_Q1_Regional_Operating_Plan.docx` | Quarterly gross revenue plan by region (total $3,735,000), an 8.0% operating margin floor, and the International assumption of a 12% Bikes recovery |
| `Contoso_Service_Reliability_Standard.docx` | OPS-REL-101: more than 6 Sev1 incidents in a region in a quarter needs a reliability review within 5 business days. OPS-REL-102: a Tier 1 service with more than 5 Sev1 incidents in a year needs an executive sponsor |
| `Contoso_FY2027_Q1_Commercial_Review_Notes.docx` | Why the quarter looked the way it did: a Central dealer promotion, EMEA distributors clearing stock, West Returns Portal instability, and actions |

## Builder client (Act 6)

Act 6 uses the hosted Power BI authoring MCP server (preview, `https://api.fabric.microsoft.com/v1/mcp/powerbi/authoring`) from GitHub Copilot CLI. The server runs as the signed-in user, so that user needs **Write** permission on the semantic model (workspace Admin, Member or Contributor) and the Fabric tenant setting *Users can use the Power BI Model Context Protocol server endpoints* must be on. Copilot Cowork is not part of this act: its Fabric IQ plugin only reads, and it has no authoring connector.

1. Sign the Azure CLI into the demo admin account in its **own profile**, so it cannot fall back to another account:

   ```powershell
   $env:AZURE_CONFIG_DIR = "<profile folder>"
   az login --tenant <demo tenant ID>
   ```

2. Copy [`authoring-mcp.example.json`](authoring-mcp.example.json) outside the repo and fill in the profile folder, the admin UPN and the tenant ID. The bridge refuses to start if the profile's user or tenant does not match them.
3. Start Copilot CLI with only that server. In the same terminal, with a separate `COPILOT_HOME` if your user-level MCP configuration points at other tenants:

   ```powershell
   copilot --additional-mcp-config "@<path to your copy>" --disable-builtin-mcps
   ```

4. Do not register the hosted server and the local `@microsoft/powerbi-modeling-mcp` server together, and do not edit the same model with both.

The change is additive: two measures on the `Incident` table of `Service Operations`. Export the model definition first (Fabric `getDefinition` with TMDL) and keep it outside the repo. To reset for the next run, delete the two measures (`measure_operations` with `Delete`, or ask the agent to remove exactly those two) and confirm four measures remain: `Incidents`, `Sev1 Incidents`, `MTTR Hours`, `Impacted Customers`. The authoring MCP adds its name to the model's `PBI_ProTooling` annotation; that is harmless.

## The story in one line

*The total landed on plan (+0.39%), but that hid a Central surge (+7.75% vs plan) and an International miss (-9.29% vs plan, Bikes down, margin under the floor), plus a West reliability breach.*

## 20-minute version

A shorter cut for a business audience, framed as *the quarter beat plan, so who still needs to act?* Its prompts are in [`prompts.json`](prompts.json) under `short` and the click-to-copy deck lists them first. It reuses the Fabric, plan-versus-policy, web and Cowork steps below and drops the builder and proof acts. Rehearsed live on 2026-12-21; the web step and the app on 2026-12-22.

| Min | Part | Where | What it shows |
|---|---|---|---|
| 0-1 | S1 Open | Talk | Frame the decision; Contoso is fictional |
| 1-6 | S2 Fabric IQ | Report and model view, then Chat | The report (FY2027 Q1: $3.75M) and the certified model (star schema, described measures, security roles); then $3,749,555.57 vs $3,502,127.47 (+7.07%) from a fresh live query |
| 6-11 | S3 Work IQ + Web IQ | Chat, same thread | Plan and policy from SharePoint: Central +7.75% and International -9.29% breach the 5% rule; total +0.39%. Then public market context for International Bikes (-10.17%), weighted, with the generic web searches on screen |
| 11-15 | S4 Fabric creator | Saved answer, creator view, agent | Before: the agent guesses West and Central; the creator's plain-English rule becomes two measures; after: the same plain question returns West only, from the model |
| 15-18 | S5 Cowork builds the app | New Cowork task (start it at minute 6) | A business person describes the tracker and Cowork builds it, reading revenue live from the model and the targets from the approved plan |
| 18-20 | S6 Close | Talk | Keep the upstream platform; agree one KPI, one policy and two user profiles |

Three things the rehearsal found, all handled in the prompts:

- **A Cowork deck can become Chat's source.** After a Cowork-built deck was saved to OneDrive, the plain Act 1 question was answered from that deck, with the numbers right but no model query. Ending the prompt with *Run a fresh live query against the model, not an existing document or presentation* made Chat query the certified model and return exact values.
- **Copilot reopens in the last mode used.** Click **Chat** before the first prompt; the home page may show Cowork ("Start a task").
- **Cowork may compute a calendar deadline.** The playbook says two business days without saying when the count starts, and Cowork offered a date from quarter end. Say the rule, not a date.

### Admin change the Cowork app needs

Apps built in Cowork run on Copilot Managed Runtime, and Microsoft's default connector policy for them blocks the Power BI action that queries a semantic model. Without it, Cowork reports a data policy block and can only build a snapshot. To allow it, an administrator with **Power Platform Administrator** or **Global Administrator** opens the Microsoft 365 admin center, then **Apps** > **Settings** > **Environment groups** > the default group > **Connectors and MCP servers** > **Edit this rule** > **Power BI**, turns on **Run a query against a dataset** only, and saves twice: the actions panel, then the rule, which confirms with **Changes saved**. Check before you do it:

- Editing the rule takes it over from Microsoft, so it stops receiving automatic updates.
- It applies to apps, flows and agents built in the group's environments, not just this app.

Cowork also says other viewers need at least Viewer on the model's workspace, not only a shared model; that wasn't tested.

## Run of show

Use `python build_prompt_deck.py` for a click-to-copy page. Prompts below are exact.

| Act | Min | Prompt (short) | What to expect |
|---|---|---|---|
| **0** Open | 4 | Web IQ alone (switch Work IQ off): *What is Microsoft Fabric IQ...?* Then the trap: *What was gross revenue in FY2025?* | Public citations; then an open question that may cite the uncertified draft |
| **1** Fabric IQ | 9 | Five turns in one thread: KPI, region, category and product, operating margin (Finance), Sev1 (Service Operations) | Exact figures in [Ground truth](#ground-truth); Copilot refuses to claim causation it cannot prove |
| **2** Work IQ + Fabric IQ | 6 | Plan versus actual, then the reliability standard, then an escalation email draft | Variance table, the two policy breaches, an Outlook draft that is not sent |
| **3** Web IQ | 3 | Public bicycle market context, weighted against internal data | Public sources plus an evidence hierarchy |
| **4** Close | 2 | Three CFO recommendations, each tagged by source type | One screen |
| **5** Proof | 3 | `show_dax_trace.py`; the same question as the East-scoped user | DAX under the presenter's identity; East sees only East |
| **6** Builder hat | 6 | Agent hedges on a reliability review; Copilot CLI adds two governed measures through the authoring MCP; the agent answers from them | West is the only region needing review (8 Sev1 against a threshold of 6) |
| **7** Creator hat | 7 | One Cowork task: Fabric IQ regional revenue, then the plan and rule from SharePoint, then public context, then a four-slide PowerPoint saved to OneDrive | Same numbers as Acts 1 and 2; a finished deck with a source on every slide |

## Ground truth

Values from the certified models for FY2027 Q1 (1 July to 30 September 2026), checked with read-only DAX and matched by Copilot in rehearsal.

| Measure | Value |
|---|---|
| Gross revenue, FY2027 Q1 vs FY2026 Q1 | $3,749,555.57 vs $3,502,127.47 (+7.07%) |
| By region | Central $905,102 (+14.03%), West $1,043,844 (+7.43%), East $1,188,317 (+5.39%), International $612,292 (+0.52%) |
| International by category | Bikes $176,712 (-10.17%); Components +1.13%, Clothing +6.48%, Services +8.83%, Accessories +8.29% |
| International Bikes products | Touring 300 -37.75%, City 200 -24.34%, Mountain 100 -41.21%, Road 500 +81.65% |
| Operating margin, International | 6.2% (from 8.7%), operating profit -28.4%; Central 11.5%, East 10.9%, West 9.7% |
| Sev1 incidents | West 8, Central 5, East 2, International 2 (total 17) |
| Plan vs actual (plan from the document) | Central +7.75%, West +2.34%, East -0.97%, International -9.29%, total +0.39% (+$14,556) |
| Not rehearsed | If International hit plan, only Central is outside +/-5%. FY2026 Tier 1 services above 5 Sev1: Order Management (6) |
| Act 6: Sev1 review status, FY2027 Q1 | West 8 `Review required`; Central 5, East 2, International 2 `Within threshold` (threshold 6, policy OPS-REL-101). FY2026 Q4 for comparison: East 11 `Review required` |
| Act 7: International Bikes, FY2027 Q1 vs FY2026 Q1 | $176,712 vs $196,710 (-10.2%); the other four International categories together +5.6% ($435,580 vs $412,437). Bikes by region: Central +22.2% ($281,332 vs $230,263), West +3.0% ($301,020 vs $292,226), East -0.3% ($336,640 vs $337,758). The plan's 12% Bikes recovery implies about $220K, about $43.6K above actual (about 70% of the $62,708 shortfall) |

Verify any number with a read-only DAX query against the model, for example:

```dax
EVALUATE
SUMMARIZECOLUMNS(
    Region[Region],
    TREATAS({"FY2027 Q1"}, 'Date'[Fiscal Quarter]),
    "Gross", [Gross Revenue],
    "PY", [Gross Revenue PY],
    "YoY", [Gross Revenue YoY %]
)
```

## Tips

- **The Work IQ switch** in Copilot Chat controls whether work data is used. Off means web and model knowledge only. It is per chat and defaults to on.
- **Name the model.** `Using the certified Sales Analytics model` keeps Chat off lookalike reports. Unnamed questions can land on the uncertified draft note, which is itself the Act 0 teaching moment.
- **Latency.** Pre-run the thread in a second tab and narrate while the live one runs.
- **Variation.** Web results change day to day; the Fabric numbers do not.
- **Cleanup.** Delete the escalation email draft Copilot creates.

## Limits and honest notes

- **Chat only for the cross-IQ acts.** The `Contoso Commercial Insights` agent is scoped to the playbook by design and cannot see the three extra documents or the public web. Use it for the governance contrast, not for Acts 2 and 3.
- **Chat and row-level security.** In the 2026-12-09 evaluation run, Chat disclosed out-of-scope values for the East-scoped user in two questions. Show the East-scoped user through the agent, not Chat.
- **Documents are synthetic.** Names and notes are invented for the demo.
- **Act 6 changes a certified model.** Run it on a demo copy of the models, or reset it afterwards. The workspace name in the Act 6 builder prompt is the reference tenant's; replace it with yours.
- **Act 6 discovery.** Asked by name ("Using the Reliability Review Status measure..."), the agent used the new measure within minutes. Asked without the name, it ignored the measures for at least 25 minutes in one rehearsal (hand-written descriptions) and used them about 12 minutes after creation in another (descriptions that name the Service Reliability Standard). Use the named prompt for the live act.
- **Act 6 is a preview feature.** The hosted authoring MCP can change; it has no transactions, traces or report-page editing. In Copilot Chat, Copilot already computes ad hoc discount and return rates from raw columns, so choose a change that visibly alters the answer, like this policy rule.
- **Cowork.** Cowork access comes only from a Copilot spending policy that selects Cowork (Microsoft 365 admin center, Copilot, Cost management). Once enabled, its default Fabric IQ plugin answered a read-only regional revenue question on the certified report in 27 seconds, with numbers that match the model. The plugin is read-only and Cowork has no authoring connector, so Act 6 stays in Copilot CLI. Learn says Fabric IQ in Cowork does not cite the source report; the rehearsal answer named the report and workspace in its text, so check numbers in the report. Web claims do carry clickable citations.
- **Act 7 cost and timing.** Cowork bills by use. A full rehearsal of the four turns including the deck used about 4 to 6% of one user's $100 monthly cap (the credits meter went 100% to 94% for the first run and 93% to 89% for the second). Fabric, Work IQ and web turns took 26 to 60 seconds each; building the deck took about four to seven minutes (the first run also generated a cover picture). Pre-run the task and keep the finished deck, then start the live deck turn and switch to the pre-run one while it works.
- **Act 7 side effects.** The deck is saved to the user's OneDrive (delete it afterwards); nothing is sent or shared. Cowork reads the mailbox, so it may mention an unsent draft left by an earlier rehearsal; delete rehearsal drafts first. Ask for no generated imagery, or the cover picture is AI-generated (the speaker notes say so). **Saved decks stay searchable:** Chat then cites the deck instead of querying the model, and Cowork says it left the deck out only because the prompt told it to. Delete rehearsal decks before a live run, and keep the "fresh live query" wording in the prompts.
- **Act 7 identity.** Only the admin user was exercised. The East-scoped user in Cowork was not verified, and Copilot Chat leaked out-of-scope values on 2026-12-09, so check row-level security before showing it.
- **Foundry IQ** is not covered; see [what's next](../README.md).
