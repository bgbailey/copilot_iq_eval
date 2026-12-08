# Evaluate a Microsoft Fabric Data Agent Standalone

When a blended Microsoft 365 Copilot answer returns a wrong figure, the bug can live in Microsoft 365 orchestration, SharePoint retrieval, agent instructions, or the underlying Microsoft Fabric Data Agent query layer. Evaluating your Fabric Data Agent as a standalone component first isolates data-layer accuracy before you spend Microsoft 365 Copilot credits testing the blended end-to-end answer.

See [docs/tested-with.md](../../docs/tested-with.md) for tested SDK and platform versions.

## 1. Standalone Component Evaluation with `fabric-data-agent-sdk` (Preview)

The Microsoft Fabric Data Agent Python SDK (`fabric-data-agent-sdk`, Preview) provides `evaluate_data_agent`, `get_evaluation_summary`, and `get_evaluation_details` inside a Fabric notebook.

### Prerequisites

- A paid Fabric capacity (F2 or higher) or Power BI Premium capacity (P1 or higher) with Microsoft Fabric enabled.
- Fabric Data Agent tenant settings enabled for AI processing.
- Read access to your underlying Fabric data sources (such as the certified `Contoso Sales` semantic model, lakehouse, warehouse, or KQL database).
- A published Fabric Data Agent (`production` or `sandbox` stage).

### Step-by-Step Notebook Example (Synthetic Contoso)

1. Install the SDK inside a Microsoft Fabric notebook:

```python
%pip install -U fabric-data-agent-sdk
```

2. Build a ground-truth `pandas.DataFrame` (or load a CSV from your Lakehouse) with `question` and `expected_answer` columns:

```python
import pandas as pd

df = pd.DataFrame(
    columns=["question", "expected_answer"],
    data=[
        ["What was gross revenue in FY2025?", "$12,840,000 ($12.84M)"],
        ["What was net revenue in FY2025 after discounts and returns?", "$11,950,000 ($11.95M)"],
        ["How many units did we sell in Q2 FY2025?", "48,210 units"],
        ["What was Cloud Platform gross revenue in FY2025?", "$5,260,000 ($5.26M)"],
    ],
)
```

3. Run `evaluate_data_agent` against your published Fabric Data Agent. The SDK creates two Delta tables in your default Lakehouse: `<table_name>` for summary outcomes and `<table_name>_steps` for step-by-step execution reasoning.

```python
from fabric.dataagent.evaluation import (
    evaluate_data_agent,
    get_evaluation_details,
    get_evaluation_summary,
)

table_name = "contoso_data_agent_eval"

evaluation_id = evaluate_data_agent(
    df,
    data_agent_name="Contoso Sales Data Agent",
    workspace_name="Contoso Models",
    table_name=table_name,
    data_agent_stage="production",
)
print(f"Evaluation run ID: {evaluation_id}")

summary_df = get_evaluation_summary(table_name)
display(summary_df)

# Set get_all_rows=False to focus on failures first
details_df = get_evaluation_details(
    evaluation_id,
    table_name,
    get_all_rows=False,
    verbose=True,
)
display(details_df)
```

4. Optionally supply a domain-specific `critic_prompt` when you want stricter numeric or unit matching. Your prompt must include the `{query}`, `{expected_answer}`, and `{actual_answer}` placeholders:

```python
critic_prompt = """
Compare the expected answer and actual answer for a Contoso business KPI question.
Reply 'yes' only if the numeric figure, unit, and fiscal period match.

Query: {query}
Expected Answer: {expected_answer}
Actual Answer: {actual_answer}
"""

evaluation_id = evaluate_data_agent(
    df,
    data_agent_name="Contoso Sales Data Agent",
    table_name=table_name,
    critic_prompt=critic_prompt,
)
```

### Boundaries to Keep in Mind

- **Notebook identity vs. least-privileged RLS:** `evaluate_data_agent` runs under the signed-in notebook user's permissions, and evaluation thread links (`message_url`) are visible only to the user who ran the evaluation.
- **No SharePoint or Microsoft 365 Copilot synthesis:** Standalone Data Agent evaluation proves NL2DAX, NL2SQL, or NL2KQL accuracy inside Fabric, but it does not test Work IQ SharePoint grounding, Cross-IQ policy reasoning, or Microsoft 365 Copilot Chat orchestration.
- **Pair component and end-to-end tests:** Fix data-agent schema selection, verified queries, and instructions here first, then run `runevals` end to end through Microsoft 365 Copilot with least-privileged `Viewer` accounts (`tester.full@contoso.com` and `tester.emea@contoso.com`).

## 2. When to Use Copilot Studio Agent Evaluation (GA)

Microsoft Copilot Studio includes a built-in **Evaluate** tab (General Availability) for agents built and managed inside Copilot Studio.

- **Use Copilot Studio Agent Evaluation** when your agent is authored in Microsoft Copilot Studio and you want portal-native test sets, built-in quality or comparison graders, and pre-publish batch testing inside Copilot Studio.
- **Do not rely on Copilot Studio Agent Evaluation for standalone Fabric Data Agents:** Copilot Studio Agent Evaluation tests Copilot Studio agents and does not cover standalone Microsoft Fabric Data Agents (use `fabric-data-agent-sdk` for that layer) or replace `runevals` for Microsoft 365 Copilot Chat and declarative agents.

| Evaluation Layer | Best-Fit Tool | Status | What It Proves |
|---|---|---|---|
| Fabric Data Agent (NL2DAX / NL2SQL / NL2KQL) | `fabric-data-agent-sdk` (`evaluate_data_agent`) | Preview | Standalone data-source routing and query accuracy inside Fabric. |
| Copilot Studio Agent | Copilot Studio **Evaluate** tab | GA | Pre-publish quality of agents authored in Copilot Studio. |
| Blended Microsoft 365 Copilot (`chat` and declarative `agent`) | `runevals` (`@microsoft/m365-copilot-eval@preview`) | Preview | End-to-end Work IQ + Fabric IQ answers, citations, and least-privileged RLS behavior. |
