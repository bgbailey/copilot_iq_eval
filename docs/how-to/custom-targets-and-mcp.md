# How to Evaluate Custom Targets and MCP Servers

`cfeval` is not restricted to Microsoft 365 Copilot Chat. You can evaluate any Model Context Protocol (MCP) server, Fabric Data Agent, or custom internal assistant using the exact same golden suites and statistical reports.

## 1. Evaluate the GA Fabric IQ MCP Server or Custom MCP Servers (`--target mcp-agent`)

The **Fabric IQ MCP Server** (`https://fabriciq.svc.cloud.microsoft/v1/mcp/fabriciq`; private link `https://api.fabric.microsoft.com/v1/mcp/fabriciq`) is **Generally Available (GA)** over Streamable HTTP with Entra delegated OAuth (`Item.Read.All`, `Item.Execute.All`; no workspace role or Build permission required) and contract header `X-Variants: Fabric.Routing.FabricIQ.V2`.

It exposes **6 tools** (`DiscoverArtifacts`, `ResolveFabricItem`, `GetReportMetadata`, `GetSemanticModelSchema`, `ValueSearch`, `ExecuteQuery`, `maxRows` default `250` / embedded CSV for large results) and does **not** expose an NL answering endpoint—the calling agent orchestrates discovery, reads `CustomInstructions`, `VerifiedAnswers`, and author-defined `Topics`, and generates DAX. Stage 2 (`notebooks/02_stage2_ai_readiness_tuning.ipynb`) uses it as a control arm alongside M365 Copilot Chat.

The `mcp-agent` target runs an OpenAI-compatible tool-calling loop against GA Fabric IQ MCP (or any stdio / Streamable HTTP MCP server, including Fabric Ontology V2 item-scoped `ask_ontology`) and records structured `tool_call` evidence:

```powershell
python -m pip install -e ".[mcp]"

$env:CFEVAL_MCP_SERVER_COMMAND = "python -m my_bi_mcp_server"
$env:CFEVAL_JUDGE_ENDPOINT = "https://my-aoai.openai.azure.com"
$env:CFEVAL_JUDGE_DEPLOYMENT = "gpt-4o"

python -m cfeval run `
  --target mcp-agent `
  --golden data/golden/contoso-smoke.yaml `
  --run-id mcp-eval-01 `
  --no-publish
```

Every MCP tool invocation is captured into the turn's `artifacts` / `tool_calls` list with `routing_evidence_tier = "tool_call"`, allowing `artifact` gates to verify that the agent called the expected tool and dataset.

## 2. Evaluate a Fabric Data Agent (`--target fabric-data-agent`) or Foundry `fabric_iq_preview`

Test a Fabric Data Agent endpoint directly (now featuring default Advanced NL2SQL, 1,000-row preview, M365 Copilot Agent Builder integration, and native Application Insights / Microsoft Foundry Observability traces) before exposing it through M365 Copilot Chat or Microsoft Foundry Agents' `fabric_iq_preview` tool via OneLake endpoint discovery:

```powershell
python -m cfeval run `
  --target fabric-data-agent `
  --golden data/golden/contoso.yaml `
  --run-id data-agent-01
```

## 3. Implement a Custom Python `EvalTarget`

To wrap an internal REST assistant, LangGraph/Semantic Kernel workflow, or custom SDK, implement the 20-line `EvalTarget` protocol from `src/cfeval/interfaces.py`:

```python
from cfeval.interfaces import EvalTarget, GoldenQuestion, TargetTurn


class InternalAssistantTarget:
    name = "internal-assistant"
    evidence_tier = "citations-only"

    def ask_turn(
        self,
        question: GoldenQuestion,
        *,
        ask_why: bool = False,
        why_prompt: str | None = None,
    ) -> TargetTurn:
        # Call your internal endpoint here
        payload = call_my_assistant(prompt=question.question)
        return TargetTurn(
            question=question.question,
            answer_text=payload["answer"],
            attributions=[{"name": src["title"], "url": src["url"]} for src in payload.get("sources", [])],
            conversation_id=payload["session_id"],
            latency_ms=payload["elapsed_ms"],
            raw=payload,
        )
```

Pass your `EvalTarget` instance directly to `EvalHarness` in Python or register it in `src/cfeval/targets/`.
