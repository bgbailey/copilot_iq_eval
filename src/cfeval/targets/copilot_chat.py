"""Pluggable target wrapping Microsoft 365 Copilot Chat (`CopilotChatClient` or `MockCopilotChat`)."""

from __future__ import annotations

from typing import Any

from ..chat import AskResult
from ..trace import FabricQuery


class CopilotChatTarget:
    """Copilot Chat baseline (preview API). Does not reach declarative agents."""

    name: str = "copilot-chat"
    surface: str = "copilot-chat-api"
    supports_engine_trace: bool = True
    experimental: bool = False

    def __init__(
        self,
        chat_client: Any = None,
        *,
        persona: str = "",
        monitoring: Any = None,
    ) -> None:
        self.chat_client = chat_client
        self.persona = persona.strip()
        self.monitoring = monitoring
        self.last_prompt: str = ""

    def ask(
        self,
        question: str | Any,
        explain_mode: str = "followup",
        *,
        attempt: int = 1,
        persona: str = "",
    ) -> AskResult:
        if self.chat_client is None:
            raise RuntimeError("CopilotChatTarget requires an initialized chat_client.")

        raw_prompt = str(getattr(question, "question", question) or "")
        outbound = raw_prompt
        self.last_prompt = raw_prompt
        res: AskResult = self.chat_client.ask(outbound, explain_mode)
        return res

    def recorded_queries(self) -> list[FabricQuery]:
        return []
