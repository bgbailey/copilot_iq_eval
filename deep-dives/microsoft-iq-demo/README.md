# Microsoft IQ Demo: Fabric IQ, Work IQ and Web IQ in Microsoft 365 Copilot

A 25-minute, iterative demo that shows what Microsoft IQ means in practice. One conversation in Microsoft 365 Copilot goes from a KPI, to a root cause, to a policy, to an action, using three kinds of intelligence:

- **Fabric IQ:** certified Power BI semantic models (`Sales Analytics`, `Finance`, `Service Operations`) with row-level security.
- **Work IQ:** documents in SharePoint (an operating plan, a reliability standard, review notes, and the Commercial Governance Playbook).
- **Web IQ:** Copilot's web grounding for public context.

The emphasis is Fabric data: five Fabric turns come first, and the other IQs join one at a time. Everything here was rehearsed live on the reference demo tenant; the expected numbers below come from the certified models.

> **Worked example, not a portable seed.** The numbers and region names (East, West, Central, International; categories Bikes, Components, Accessories, Clothing, Services; FY2023 to FY2027) come from the reference demo models, not from `samples/contoso/tables`. If your models differ, regenerate the expected values with the DAX in [Ground truth](#ground-truth) and adjust the plan targets in `samples/contoso/build_demo_docs.py`.

## Contents of this folder

| File | Purpose |
|---|---|
| [`prompts.json`](prompts.json) | Every prompt, expected result, and talk track (single source of truth) |
| [`build_prompt_deck.py`](build_prompt_deck.py) | Builds a click-to-copy presenter page from `prompts.json` |
| [`show_dax_trace.py`](show_dax_trace.py) | Proof page: the DAX Copilot ran, per model, as the signed-in user |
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

### The three documents

They extend the playbook story without repeating its canary facts (the 5.0% variance rule and the escalation mailbox stay only in the playbook, so the playbook remains the single source for them).

| Document | What it holds |
|---|---|
| `Contoso_FY2027_Q1_Regional_Operating_Plan.docx` | Quarterly gross revenue plan by region (total $3,735,000), an 8.0% operating margin floor, and the International assumption of a 12% Bikes recovery |
| `Contoso_Service_Reliability_Standard.docx` | OPS-REL-101: more than 6 Sev1 incidents in a region in a quarter needs a reliability review within 5 business days. OPS-REL-102: a Tier 1 service with more than 5 Sev1 incidents in a year needs an executive sponsor |
| `Contoso_FY2027_Q1_Commercial_Review_Notes.docx` | Why the quarter looked the way it did: a Central dealer promotion, EMEA distributors clearing stock, West Returns Portal instability, and actions |

## The story in one line

*The total landed on plan (+0.39%), but that hid a Central surge (+7.75% vs plan) and an International miss (-9.29% vs plan, Bikes down, margin under the floor), plus a West reliability breach.*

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
- **Foundry IQ** is not covered; see [what's next](../README.md).
