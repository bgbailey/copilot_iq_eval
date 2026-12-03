"""Offline unit tests for pluggable targets, target registry, and EvalHarness integration."""

from __future__ import annotations

import json
import sys
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest

from cfeval.artifacts import extract_artifacts
from cfeval.chat import AskResult, ChatTurn
from cfeval.clock import SimClock
from cfeval.golden import GoldenQuestion, load_golden
from cfeval.mock import MockCopilotChat, MockWorld
from cfeval.pipeline import EvalHarness
from cfeval.scoring import LocalBackend
from cfeval.targets import (
    CopilotChatTarget,
    FabricDataAgentTarget,
    McpReferenceTarget,
    TranscriptImportTarget,
    UnknownTargetError,
    get_target,
    list_targets,
    register_target,
)
from cfeval.trace import collect_traces

REPO_ROOT = Path(__file__).resolve().parents[2]
SAMPLE_TRANSCRIPT = REPO_ROOT / "samples" / "contoso" / "transcript_sample.jsonl"
CONTOSO_GOLDEN = REPO_ROOT / "data" / "golden" / "contoso.yaml"


def test_list_targets_and_registry_lookup() -> None:
    listed = list_targets()
    names = {item["name"] for item in listed}
    assert {"copilot-chat", "transcript-import", "mcp-agent", "fabric-data-agent"} <= names

    da_meta = next(item for item in listed if item["name"] == "fabric-data-agent")
    assert da_meta["experimental"] is True

    # Aliases resolve cleanly
    t_imp = get_target("import", records=[])
    assert isinstance(t_imp, TranscriptImportTarget)
    t_mcp = get_target("fabric-iq-mcp-reference", mock=True)
    assert isinstance(t_mcp, McpReferenceTarget)

    # Custom registration
    class _CustomTarget:
        name = "custom-test-target"
        surface = "custom"
        supports_engine_trace = False
        experimental = False

        def __init__(self, greeting: str = "hi") -> None:
            self.greeting = greeting

    register_target("custom-test-target", _CustomTarget)
    inst = get_target("custom-test-target", greeting="hello")
    assert inst.greeting == "hello"
    assert any(t["name"] == "custom-test-target" for t in list_targets())

    with pytest.raises(UnknownTargetError):
        get_target("non-existent-target-xyz")


def test_copilot_chat_target_persona_prefix_and_mock_compatibility() -> None:
    clock = SimClock()
    captured_prompts: list[str] = []

    class _SpyChatClient:
        def ask(self, prompt: str, explain_mode: str = "followup") -> AskResult:
            captured_prompts.append(prompt)
            now = clock.now()
            turn = ChatTurn(text="$12.84M", attributions=[], started=now, ended=now, latency_ms=10.0)
            return AskResult(
                question=prompt,
                conversation_id="c-1",
                answer=turn,
                http_status=200,
                started=now,
                ended=now,
            )

    live_target = CopilotChatTarget(_SpyChatClient(), persona="executive")
    res = live_target.ask("What was gross revenue in FY2025?")
    assert res.ok is True
    assert captured_prompts == ["What was gross revenue in FY2025?"]
    assert live_target.last_prompt == "What was gross revenue in FY2025?"

    # MockCopilotChat lookup never mutates prompt text even when persona is configured
    q = GoldenQuestion(
        id="Q01",
        question="What was gross revenue in FY2025?",
        expected_artifact="Sales Analytics",
        expected_value=12840000.0,
        unit="currency",
        persona="executive",
    )
    world = MockWorld(clock, [q])
    mock_target = CopilotChatTarget(MockCopilotChat(world), persona="executive")
    mock_res = mock_target.ask(q)
    assert mock_res.ok is True
    assert mock_res.answer is not None
    assert "12.8" in mock_res.answer.text
    assert mock_target.last_prompt == q.question
    assert "persona" not in mock_target.last_prompt.lower()


def test_transcript_import_target_jsonl_csv_md_and_missing_404(tmp_path: Path) -> None:
    clock = SimClock()
    questions = load_golden(CONTOSO_GOLDEN)
    target = TranscriptImportTarget(SAMPLE_TRANSCRIPT, questions=questions, clock=clock)
    assert target.name == "transcript-import"
    assert target.supports_engine_trace is False

    res_q1 = target.ask(questions[0])
    assert res_q1.ok is True
    assert res_q1.answer is not None
    assert "12.84M" in res_q1.answer.text
    arts = extract_artifacts(res_q1.answer.attributions, res_q1.answer.text)
    assert any(a["name"] == "Sales Analytics" and a["kind"] == "powerbi_report" for a in arts)
    assert len(target.recorded_queries()) == 0

    # Missing question returns AskResult with 404 and explicit message
    missing = target.ask("What is the airspeed velocity of an unladen swallow?")
    assert missing.ok is False
    assert missing.http_status == 404
    assert missing.error == "Question not found in transcript"

    # CSV format (with DAX recorded into in-memory monitoring)
    csv_path = tmp_path / "captured.csv"
    csv_path.write_text(
        "id,question,answer,citations,dax\n"
        'C01,"Total orders?","Total orders were 10,420.","Sales Analytics","EVALUATE {10420}"\n',
        encoding="utf-8",
    )
    csv_target = TranscriptImportTarget(csv_path, clock=clock)
    csv_res = csv_target.ask("Total orders?")
    assert csv_res.ok is True
    assert csv_res.answer is not None
    csv_arts = extract_artifacts(csv_res.answer.attributions, csv_res.answer.text)
    assert any(a["name"] == "Sales Analytics" for a in csv_arts)
    assert len(csv_target.recorded_queries()) == 1
    assert csv_target.recorded_queries()[0].dax == "EVALUATE {10420}"

    # Markdown table format
    md_path = tmp_path / "captured.md"
    md_path.write_text(
        "# Transcript\n\n"
        "| id | question | answer | citations |\n"
        "| --- | --- | --- | --- |\n"
        "| M01 | Net margin? | Net margin was 18.4%. | Finance Margin |\n",
        encoding="utf-8",
    )
    md_target = TranscriptImportTarget(md_path, clock=clock)
    md_res = md_target.ask("Net margin?")
    assert md_res.ok is True
    assert md_res.answer is not None
    assert "18.4%" in md_res.answer.text


def test_mcp_reference_target_mock_executor_and_harness_tool_call_evidence(tmp_path: Path) -> None:
    clock = SimClock()
    q = GoldenQuestion(
        id="Q01",
        question="What was gross revenue in FY2025 in the Sales Analytics report?",
        category="named-source",
        expected_artifact="Sales Analytics",
        expected_model="Sales Analytics",
        expected_value=12840000.0,
        unit="currency",
        reference_dax='EVALUATE ROW("Gross Revenue", 12840000)',
    )
    target = McpReferenceTarget(questions=[q], mock=True, clock=clock, test_user="eval.tester@contoso.com")
    assert target.name == "mcp-agent"
    assert target.surface == "mcp-agent"
    assert target.supports_engine_trace is True
    assert target.monitoring.watermark_seen("any-marker") is True
    assert target.monitoring.latest_timestamp() >= clock.now() + timedelta(seconds=60)

    harness = EvalHarness(
        run_id="run-mcp-01",
        run_name="mcp-offline-test",
        questions=[q],
        target=target,
        monitoring=target.monitoring,
        local_backend=LocalBackend(),
        output_dir=tmp_path,
        clock=clock,
        pause_seconds=0.0,
        trace_wait_seconds=10.0,
        trace_poll_seconds=1.0,
        trace_settle_seconds=2.0,
        test_user="eval.tester@contoso.com",
        log=lambda _m: None,
    )
    outcome = harness.run()
    assert outcome.metrics["pass"] == 1
    assert outcome.results[0]["RoutingEvidence"] == "tool_call"
    iq_rows = harness.jsonl.read("FabricIqQuery")
    assert len(iq_rows) == 1
    assert iq_rows[0]["ApplicationName"] == "MCP-PowerBI"

    asks = harness.jsonl.read("EvalAsk")
    ev = collect_traces(
        target.monitoring,
        run_id="run-mcp-01",
        asks=asks,
        user_upn="eval.tester@contoso.com",
        clock=clock,
        log=lambda _m: None,
    )
    assert ev[asks[0]["AskId"]].routing_evidence == "tool_call"


def test_mcp_reference_target_stdio_jsonrpc_subprocess() -> None:
    server_script = (
        "import json, sys\n"
        "for line in sys.stdin:\n"
        "    msg = json.loads(line)\n"
        "    if msg.get('id') == 1:\n"
        "        print(json.dumps({'jsonrpc': '2.0', 'id': 1, 'result': {'capabilities': {}}}))\n"
        "        sys.stdout.flush()\n"
        "    elif msg.get('id') == 2:\n"
        "        res = {'answer': 'Gross revenue was $12,840,000.', 'value': 12840000, 'model': 'Sales Analytics'}\n"
        "        print(json.dumps({'jsonrpc': '2.0', 'id': 2, 'result': res}))\n"
        "        sys.stdout.flush()\n"
        "        break\n"
    )
    target = McpReferenceTarget(
        mcp_server_command=[sys.executable, "-c", server_script],
        mock=False,
        test_user="eval.tester@contoso.com",
    )
    res = target.ask("What was gross revenue in FY2025?", explain_mode="off")
    assert res.ok is True
    assert res.answer is not None
    assert "$12,840,000" in res.answer.text
    assert len(target.recorded_queries()) == 1
    assert target.recorded_queries()[0].operation_id == "mcp-tool-call"


class _FakeDataAgentResponse:
    def __init__(self, payload: dict[str, Any], status_code: int = 200) -> None:
        self._payload = payload
        self.status_code = status_code
        self.text = json.dumps(payload)
        self.headers: dict[str, str] = {}

    def json(self) -> dict[str, Any]:
        return self._payload


class _FakeDataAgentSession:
    def __init__(self) -> None:
        self.requests: list[tuple[str, str, dict[str, Any]]] = []
        self._polls = 0

    def request(self, method: str, url: str, **kwargs: Any) -> _FakeDataAgentResponse:
        self.requests.append((method, url, kwargs))
        if method == "POST" and url.endswith("/threads"):
            return _FakeDataAgentResponse({"id": "thread-101"})
        if method == "POST" and url.endswith("/threads/thread-101/messages"):
            return _FakeDataAgentResponse({"id": "msg-user-1"})
        if method == "POST" and url.endswith("/threads/thread-101/runs"):
            return _FakeDataAgentResponse({"id": "run-202", "status": "in_progress"})
        if method == "GET" and url.endswith("/threads/thread-101/runs/run-202"):
            self._polls += 1
            return _FakeDataAgentResponse(
                {
                    "id": "run-202",
                    "status": "completed",
                    "model": "Sales Analytics",
                    "dax": 'EVALUATE ROW("Gross Revenue", 12840000)',
                }
            )
        if method == "GET" and url.endswith("/threads/thread-101/messages"):
            return _FakeDataAgentResponse(
                {
                    "data": [
                        {
                            "role": "assistant",
                            "content": [
                                {
                                    "type": "text",
                                    "text": {
                                        "value": "Gross revenue in FY2025 was $12,840,000.",
                                        "annotations": [
                                            {
                                                "title": "Sales Analytics",
                                                "url": "https://app.powerbi.com/groups/ws/datasets/ds-1",
                                            }
                                        ],
                                    },
                                }
                            ],
                        }
                    ]
                }
            )
        raise AssertionError(f"Unexpected call: {method} {url}")


def test_fabric_data_agent_target_mock_and_rest_lifecycle() -> None:
    clock = SimClock()
    q = GoldenQuestion(
        id="Q01",
        question="What was gross revenue in FY2025?",
        expected_artifact="Sales Analytics",
        expected_model="Sales Analytics",
        expected_value=12840000.0,
        unit="currency",
    )
    mock_da = FabricDataAgentTarget(questions=[q], mock=True, clock=clock)
    assert mock_da.experimental is True
    m_res = mock_da.ask(q)
    assert m_res.ok is True
    assert len(mock_da.recorded_queries()) == 1

    fake_sess = _FakeDataAgentSession()
    live_da = FabricDataAgentTarget(
        endpoint="http://127.0.0.1:9999/dataagent",
        token_provider=lambda: "offline-token",
        session=fake_sess,
        clock=clock,
        poll_seconds=0.5,
    )
    l_res = live_da.ask("What was gross revenue in FY2025?")
    assert l_res.ok is True
    assert l_res.answer is not None
    assert "$12,840,000" in l_res.answer.text
    assert len(live_da.recorded_queries()) == 1
    assert live_da.recorded_queries()[0].item_name == "Sales Analytics"
    assert any(
        hdrs.get("headers", {}).get("Authorization") == "Bearer offline-token" for (_m, _u, hdrs) in fake_sess.requests
    )


class _FakeMcpHttpResponse:
    def __init__(
        self,
        body: str,
        *,
        status_code: int = 200,
        headers: dict[str, str] | None = None,
    ) -> None:
        self.text = body
        self.status_code = status_code
        self.headers = headers or {"Content-Type": "application/json"}

    def json(self) -> Any:
        return json.loads(self.text)


class _FakeFabricIqMcpSession:
    def __init__(self, *, use_sse: bool = False) -> None:
        self.use_sse = use_sse
        self.requests: list[tuple[str, str, dict[str, str], dict[str, Any]]] = []

    def request(self, method: str, url: str, **kwargs: Any) -> _FakeMcpHttpResponse:
        headers = dict(kwargs.get("headers") or {})
        payload = dict(kwargs.get("json") or {})
        self.requests.append((method, url, headers, payload))
        rpc_method = payload.get("method")
        rpc_id = payload.get("id")

        if rpc_method == "notifications/initialized":
            return _FakeMcpHttpResponse("", status_code=202, headers={"Mcp-Session-Id": "mcp-sess-42"})

        if rpc_method == "initialize":
            result: dict[str, Any] = {
                "protocolVersion": "2025-03-26",
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "FabricIQ", "version": "2.0"},
            }
            resp_headers = {"Content-Type": "application/json", "Mcp-Session-Id": "mcp-sess-42"}
        elif rpc_method == "tools/list":
            result = {
                "tools": [
                    {"name": name, "description": f"Fabric IQ {name}"}
                    for name in (
                        "DiscoverArtifacts",
                        "ResolveFabricItem",
                        "GetReportMetadata",
                        "GetSemanticModelSchema",
                        "ValueSearch",
                        "ExecuteQuery",
                    )
                ]
            }
            resp_headers = {"Content-Type": "application/json"}
        elif rpc_method == "tools/call":
            params = payload.get("params") or {}
            tname = params.get("name")
            if tname == "DiscoverArtifacts":
                result = {
                    "content": [
                        {
                            "type": "text",
                            "text": json.dumps(
                                {
                                    "artifacts": [
                                        {
                                            "artifactId": "sm-guid-001",
                                            "displayName": "Sales Analytics",
                                            "itemType": "SemanticModel",
                                        }
                                    ]
                                }
                            ),
                        }
                    ],
                    "_meta": {
                        "citations": [
                            {
                                "id": "rpt-guid-001",
                                "name": "Sales Analytics",
                                "url": "https://app.powerbi.com/groups/ws-1/reports/rpt-guid-001",
                            }
                        ]
                    },
                }
            elif tname == "ExecuteQuery":
                result = {
                    "content": [{"type": "text", "text": json.dumps({"rows": [{"GrossRevenue": 12840000}]})}],
                    "isError": False,
                }
            else:
                result = {"content": [{"type": "text", "text": "{}"}]}
            resp_headers = {"Content-Type": "text/event-stream" if self.use_sse else "application/json"}
        else:
            raise AssertionError(f"Unexpected JSON-RPC method: {rpc_method}")

        rpc_reply = {"jsonrpc": "2.0", "id": rpc_id, "result": result}
        if resp_headers.get("Content-Type") == "text/event-stream":
            progress = {"jsonrpc": "2.0", "method": "notifications/progress", "params": {"progress": 50, "total": 100}}
            sse_body = (
                ": keep-alive\n\n"
                f"event: message\ndata: {json.dumps(progress)}\n\n"
                f"event: message\ndata: {json.dumps(rpc_reply)}\n\n"
            )
            return _FakeMcpHttpResponse(sse_body, status_code=200, headers=resp_headers)
        return _FakeMcpHttpResponse(json.dumps(rpc_reply), status_code=200, headers=resp_headers)


def test_fabric_iq_mcp_http_client_streamable_http_headers_sse_and_origin_validation() -> None:
    from cfeval.config import HttpStatusError
    from cfeval.targets.mcp_reference import (
        FABRIC_IQ_MCP_PRIVATE_LINK_ENDPOINT,
        FABRIC_IQ_MCP_PUBLIC_ENDPOINT,
        FABRIC_IQ_MCP_TOOLS,
        FABRIC_IQ_MCP_VARIANTS_V2,
        FabricIqMcpHttpClient,
        _validate_mcp_endpoint,
    )

    # Rejects insecure HTTP, disallowed hosts, and embedded credentials without leaking secrets
    with pytest.raises(ValueError, match="HTTPS"):
        FabricIqMcpHttpClient("http://fabriciq.svc.cloud.microsoft/v1/mcp/fabriciq")
    with pytest.raises(ValueError, match="allowed HTTPS origin"):
        FabricIqMcpHttpClient("https://evil.example.com/v1/mcp/fabriciq")
    with pytest.raises(ValueError) as cred_exc:
        _validate_mcp_endpoint("https://user:secret@fabriciq.svc.cloud.microsoft/v1/mcp/fabriciq")
    assert "secret" not in str(cred_exc.value)
    assert "user" not in str(cred_exc.value)
    assert "without embedded credentials or fragment" in str(cred_exc.value)

    # Accepts private-link endpoint as well as public endpoint
    pl_client = FabricIqMcpHttpClient(FABRIC_IQ_MCP_PRIVATE_LINK_ENDPOINT)
    assert pl_client.endpoint == FABRIC_IQ_MCP_PRIVATE_LINK_ENDPOINT

    fake_sess = _FakeFabricIqMcpSession(use_sse=True)
    clock = SimClock()
    client = FabricIqMcpHttpClient(
        FABRIC_IQ_MCP_PUBLIC_ENDPOINT,
        token_provider=lambda: "pbi-delegated-token",
        session=fake_sess,
        clock=clock,
    )
    init_res = client.initialize()
    assert init_res["serverInfo"]["name"] == "FabricIQ"
    assert client.initialized is True
    assert client.session_id == "mcp-sess-42"

    tools = client.list_tools()
    assert tuple(t["name"] for t in tools) == FABRIC_IQ_MCP_TOOLS

    exec_res = client.call_tool(
        "ExecuteQuery",
        {"artifactId": "sm-guid-001", "daxQueries": ['EVALUATE ROW("GrossRevenue", [Gross Revenue])']},
    )
    assert exec_res["isError"] is False
    assert "12840000" in exec_res["content"][0]["text"]
    assert len(client.recorded_calls()) == 1

    # Every request carries pinned X-Variants, Accept, Content-Type, Bearer token; post-init carries Mcp-Session-Id
    for idx, (_method, _url, hdrs, _body) in enumerate(fake_sess.requests):
        assert hdrs["X-Variants"] == FABRIC_IQ_MCP_VARIANTS_V2
        assert hdrs["Accept"] == "application/json, text/event-stream"
        assert hdrs["Content-Type"] == "application/json"
        assert hdrs["Authorization"] == "Bearer pbi-delegated-token"
        if idx >= 1:
            assert hdrs["Mcp-Session-Id"] == "mcp-sess-42"

    # Incremental SSE iter_lines returns immediately on matching id frame without touching resp.text, and closes stream
    class _StreamingSseResponse:
        def __init__(self, rpc_id: int) -> None:
            self.status_code = 200
            self.headers = {"Content-Type": "text/event-stream"}
            self.closed = False
            self._rpc_id = rpc_id

        @property
        def text(self) -> str:
            raise AssertionError("Must not block on resp.text for streaming SSE responses")

        def iter_lines(self, decode_unicode: bool = True) -> Any:
            progress_msg = {
                "jsonrpc": "2.0",
                "method": "notifications/progress",
                "params": {"progress": 1},
            }
            yield ": keep-alive"
            yield "event: message"
            yield f"data: {json.dumps(progress_msg)}"
            yield ""
            yield "event: message"
            yield (
                "data: "
                + json.dumps({"jsonrpc": "2.0", "id": self._rpc_id, "result": {"content": [{"text": "streamed-ok"}]}})
            )
            yield ""
            raise AssertionError("Must return immediately after matching JSON-RPC frame arrives")

        def close(self) -> None:
            self.closed = True

    stream_holder: dict[str, Any] = {}

    class _StreamingSession:
        def request(self, method: str, url: str, **kwargs: Any) -> _StreamingSseResponse:
            assert kwargs.get("stream") is True
            resp = _StreamingSseResponse(int(kwargs["json"]["id"]))
            stream_holder["resp"] = resp
            return resp

    stream_client = FabricIqMcpHttpClient(FABRIC_IQ_MCP_PUBLIC_ENDPOINT, session=_StreamingSession(), clock=clock)
    stream_res = stream_client.call_tool("ExecuteQuery", {"artifactId": "sm-1", "daxQueries": ["EVALUATE {1}"]})
    assert stream_res["content"][0]["text"] == "streamed-ok"
    assert stream_holder["resp"].closed is True

    # HTTP 404 after initialize clears session_id, re-initializes once, and retries the RPC call
    class _ExpiringSession:
        def __init__(self, *, permanent_404: bool = False) -> None:
            self.permanent_404 = permanent_404
            self.init_count = 0
            self.seen_methods: list[tuple[str, str]] = []
            self.expired_once = False

        def request(self, method: str, url: str, **kwargs: Any) -> _FakeMcpHttpResponse:
            payload = dict(kwargs.get("json") or {})
            hdrs = dict(kwargs.get("headers") or {})
            rpc_method = str(payload.get("method") or "")
            rpc_id = payload.get("id")
            sid = hdrs.get("Mcp-Session-Id", "")
            self.seen_methods.append((rpc_method, sid))

            if rpc_method == "initialize":
                self.init_count += 1
                new_sid = f"mcp-sess-{self.init_count}"
                reply = {"jsonrpc": "2.0", "id": rpc_id, "result": {"capabilities": {}, "serverInfo": {"name": "IQ"}}}
                return _FakeMcpHttpResponse(
                    json.dumps(reply),
                    status_code=200,
                    headers={"Content-Type": "application/json", "Mcp-Session-Id": new_sid},
                )
            if rpc_method == "notifications/initialized":
                return _FakeMcpHttpResponse("", status_code=202)
            if rpc_method == "tools/call":
                if self.permanent_404 or not self.expired_once:
                    self.expired_once = True
                    return _FakeMcpHttpResponse("session expired", status_code=404)
                reply = {"jsonrpc": "2.0", "id": rpc_id, "result": {"content": [{"text": "recovered"}]}}
                return _FakeMcpHttpResponse(json.dumps(reply), status_code=200)
            raise AssertionError(f"Unexpected method {rpc_method}")

    exp_sess = _ExpiringSession()
    exp_client = FabricIqMcpHttpClient(FABRIC_IQ_MCP_PUBLIC_ENDPOINT, session=exp_sess, clock=clock)
    exp_client.initialize()
    assert exp_client.session_id == "mcp-sess-1"
    rec_res = exp_client.call_tool("ExecuteQuery", {"artifactId": "sm-1", "daxQueries": ["EVALUATE {1}"]})
    assert rec_res["content"][0]["text"] == "recovered"
    assert exp_sess.init_count == 2
    assert exp_client.session_id == "mcp-sess-2"
    assert exp_sess.seen_methods == [
        ("initialize", ""),
        ("notifications/initialized", "mcp-sess-1"),
        ("tools/call", "mcp-sess-1"),
        ("initialize", ""),
        ("notifications/initialized", "mcp-sess-2"),
        ("tools/call", "mcp-sess-2"),
    ]

    # Retries at most once if 404 persists after re-initialize
    perm_sess = _ExpiringSession(permanent_404=True)
    perm_client = FabricIqMcpHttpClient(FABRIC_IQ_MCP_PUBLIC_ENDPOINT, session=perm_sess, clock=clock)
    perm_client.initialize()
    with pytest.raises(HttpStatusError) as perm_exc:
        perm_client.call_tool("ExecuteQuery", {"artifactId": "sm-1", "daxQueries": ["EVALUATE {1}"]})
    assert perm_exc.value.status_code == 404
    assert perm_sess.init_count == 2

    # Also handles raw application/json responses and propagates JSON-RPC errors cleanly
    json_sess = _FakeFabricIqMcpSession(use_sse=False)
    json_client = FabricIqMcpHttpClient(
        FABRIC_IQ_MCP_PUBLIC_ENDPOINT,
        token_provider=lambda: "pbi-delegated-token",
        session=json_sess,
        clock=clock,
    )
    json_res = json_client.call_tool("DiscoverArtifacts", {"searchQuery": "Sales Analytics"})
    assert "_meta" in json_res

    class _ErrSession:
        def request(self, method: str, url: str, **kwargs: Any) -> _FakeMcpHttpResponse:
            rpc_id = kwargs["json"]["id"]
            body = json.dumps({"jsonrpc": "2.0", "id": rpc_id, "error": {"code": -32001, "message": "Forbidden"}})
            return _FakeMcpHttpResponse(body, status_code=200)

    err_client = FabricIqMcpHttpClient(FABRIC_IQ_MCP_PUBLIC_ENDPOINT, session=_ErrSession(), clock=clock)
    with pytest.raises(RuntimeError, match="Forbidden"):
        err_client.call_tool("ExecuteQuery", {"artifactId": "sm-1", "daxQueries": ["EVALUATE {1}"]})


def test_cli_mcp_agent_streamable_http_wiring(monkeypatch: pytest.MonkeyPatch) -> None:
    from cfeval.cli import _instantiate_plugin_target
    from cfeval.config import Settings
    from cfeval.targets.mcp_reference import (
        FABRIC_IQ_MCP_PUBLIC_ENDPOINT,
        FABRIC_IQ_MCP_VARIANTS_V2,
        FabricIqMcpHttpClient,
    )

    monkeypatch.setenv("CFEVAL_FABRIC_IQ_MCP_ENDPOINT", FABRIC_IQ_MCP_PUBLIC_ENDPOINT)
    # Fail fast before starting a live run when no orchestrating agent_runner / tool_executor is provided
    with pytest.raises(ValueError, match="read-only tool server"):
        _instantiate_plugin_target(
            "mcp-agent",
            settings=Settings(),
            questions=(),
            mock=False,
            clock=SimClock(),
            transcript_path=None,
            profile="baseline",
            seed=7,
            persona="",
            user="eval.tester@contoso.com",
        )

    # Programmatic agent_runner wires the GA Streamable HTTP client cleanly
    target = _instantiate_plugin_target(
        "mcp-agent",
        settings=Settings(),
        questions=(),
        mock=False,
        clock=SimClock(),
        transcript_path=None,
        profile="baseline",
        seed=7,
        persona="",
        user="eval.tester@contoso.com",
        agent_runner=lambda q_text, _client: {"answer": q_text},
    )
    assert isinstance(target, McpReferenceTarget)
    assert isinstance(target.mcp_client, FabricIqMcpHttpClient)
    assert target.mcp_client.endpoint == FABRIC_IQ_MCP_PUBLIC_ENDPOINT
    assert target.mcp_client.variants == FABRIC_IQ_MCP_VARIANTS_V2
    assert callable(target.mcp_client.token_provider)


def test_mcp_reference_target_agent_runner_separation_and_execute_query_recording(tmp_path: Path) -> None:
    from cfeval.targets.mcp_reference import FABRIC_IQ_MCP_PUBLIC_ENDPOINT, FabricIqMcpHttpClient

    clock = SimClock()
    q = GoldenQuestion(
        id="Q01",
        question="What was gross revenue in FY2025 in the Sales Analytics report?",
        category="named-source",
        expected_artifact="Sales Analytics",
        expected_model="Sales Analytics",
        expected_value=12840000.0,
        unit="currency",
        reference_dax='EVALUATE ROW("SECRET_GOLDEN_DAX", 12840000)',
    )

    # Fail fast at construction: live MCP HTTP endpoint without agent_runner or tool_executor is rejected immediately
    with pytest.raises(ValueError, match="explicit agent_runner or tool_executor"):
        McpReferenceTarget(
            questions=[q],
            mock=False,
            mcp_endpoint=FABRIC_IQ_MCP_PUBLIC_ENDPOINT,
            session=_FakeFabricIqMcpSession(),
            clock=clock,
        )
    with pytest.raises(ValueError, match="explicit agent_runner or tool_executor"):
        McpReferenceTarget(
            questions=[q],
            mock=False,
            mcp_client=FabricIqMcpHttpClient(FABRIC_IQ_MCP_PUBLIC_ENDPOINT, session=_FakeFabricIqMcpSession()),
            clock=clock,
        )

    # With agent_runner orchestrating DiscoverArtifacts -> ExecuteQuery over Streamable HTTP SSE:
    fake_sess = _FakeFabricIqMcpSession(use_sse=True)
    mcp_client = FabricIqMcpHttpClient(
        FABRIC_IQ_MCP_PUBLIC_ENDPOINT,
        token_provider=lambda: "pbi-tok",
        session=fake_sess,
        clock=clock,
    )
    seen_prompts: list[str] = []

    def _agent_runner(question_text: str, client: FabricIqMcpHttpClient) -> dict[str, Any]:
        seen_prompts.append(question_text)
        if not client.initialized:
            client.initialize()
        client.call_tool("DiscoverArtifacts", {"searchQuery": "Sales Analytics"})
        client.call_tool(
            "ExecuteQuery",
            {"artifactId": "sm-guid-001", "daxQueries": ['EVALUATE ROW("GrossRevenue", [Gross Revenue])']},
        )
        return {"answer": "Gross revenue in FY2025 was $12.84M."}

    target = McpReferenceTarget(
        questions=[q],
        mock=False,
        mcp_client=mcp_client,
        agent_runner=_agent_runner,
        clock=clock,
        test_user="eval.tester@contoso.com",
    )
    harness = EvalHarness(
        run_id="run-mcp-http-01",
        run_name="mcp-http-agent-test",
        questions=[q],
        target=target,
        monitoring=target.monitoring,
        local_backend=LocalBackend(),
        output_dir=tmp_path,
        clock=clock,
        pause_seconds=0.0,
        trace_wait_seconds=10.0,
        trace_poll_seconds=1.0,
        trace_settle_seconds=2.0,
        test_user="eval.tester@contoso.com",
        log=lambda _m: None,
    )
    outcome = harness.run()
    assert seen_prompts == [q.question]
    # Golden reference_dax was never leaked into live requests
    assert all("SECRET_GOLDEN_DAX" not in json.dumps(req[3]) for req in fake_sess.requests)
    assert outcome.metrics["pass"] == 1
    assert outcome.results[0]["RoutingEvidence"] == "tool_call"
    assert outcome.results[0]["ModelScore"] == 1.0
    assert outcome.results[0]["ArtifactScore"] == 1.0
    recorded = target.recorded_queries()
    assert len(recorded) == 1
    assert recorded[0].item_id == "sm-guid-001"
    assert recorded[0].item_name == "Sales Analytics"
    assert recorded[0].dax == 'EVALUATE ROW("GrossRevenue", [Gross Revenue])'
    assert recorded[0].application_name == "FabricIQ-MCP"

    # Also records ExecuteQuery tool calls returned from tool_executor directly
    exec_target = McpReferenceTarget(
        mock=False,
        clock=clock,
        tool_executor=lambda _tool, _args: {
            "answer": "Gross revenue was $12.84M.",
            "citations": [{"name": "Sales Analytics", "url": "https://app.powerbi.com/groups/ws/reports/r1"}],
            "tool_calls": [
                {
                    "tool": "ExecuteQuery",
                    "arguments": {
                        "artifactId": "sm-guid-002",
                        "daxQueries": ['EVALUATE SUMMARIZECOLUMNS("Rev", [Gross Revenue])'],
                    },
                    "itemName": "Sales Analytics",
                    "duration_ms": 63.5,
                }
            ],
        },
    )
    exec_res = exec_target.ask("What was gross revenue?", explain_mode="off")
    assert exec_res.ok is True
    assert len(exec_target.recorded_queries()) == 1
    fq = exec_target.recorded_queries()[0]
    assert fq.item_id == "sm-guid-002"
    assert fq.item_name == "Sales Analytics"
    assert fq.duration_ms == 63.5
    assert "SUMMARIZECOLUMNS" in fq.dax


def test_m365_copilot_eval_custom_evaluator_drop_in() -> None:
    import importlib.abc
    import importlib.util
    import inspect

    eval_dir = REPO_ROOT / "samples" / "m365-copilot-eval" / "custom-evaluators" / "cfeval_deterministic"
    eval_py = eval_dir / "cfeval_deterministic.py"
    scorers_py = eval_dir / "cfeval_scorers.py"
    assert eval_py.is_file()
    assert scorers_py.is_file()
    # Code-only custom evaluator must NOT ship a .prompty file or reference LLM-judge machinery
    assert not (eval_dir / "cfeval_deterministic.prompty").exists()
    source_text = eval_py.read_text(encoding="utf-8")
    for forbidden in ("load_flow", "promptflow", "model_config", ".prompty"):
        assert forbidden not in source_text

    class _BlockCfevalFinder(importlib.abc.MetaPathFinder):
        def find_spec(self, fullname: str, path: Any = None, target: Any = None) -> Any:
            if fullname == "cfeval" or fullname.startswith("cfeval."):
                raise ImportError(f"Blocked import of {fullname} during standalone evaluator test")
            return None

    saved_modules = {
        k: v
        for k, v in sys.modules.items()
        if k == "cfeval" or k.startswith("cfeval.") or k == "_cfeval_deterministic_scorers"
    }
    blocker = _BlockCfevalFinder()
    try:
        for key in list(saved_modules):
            sys.modules.pop(key, None)
        sys.meta_path.insert(0, blocker)

        spec = importlib.util.spec_from_file_location("cfeval_deterministic_standalone", eval_py)
        assert spec is not None and spec.loader is not None
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)

        ev_cls = mod.CfevalDeterministicEvaluator
        # Must NOT declare a `citations` parameter on __init__ or __call__
        assert "citations" not in inspect.signature(ev_cls.__init__).parameters
        assert "citations" not in inspect.signature(ev_cls.__call__).parameters

        ev = ev_cls()

        # PASS: exact {"score": 1.0, "reason": ...} contract (no extra keys)
        res_pass = ev(
            response=(
                "FY2025 gross revenue was **$12.84M** ([Sales Analytics](https://app.powerbi.com/groups/w/reports/r1))."
            ),
            expected_value=12840000,
            unit="currency",
            expected_artifact="Sales Analytics",
            decoys="Sandbox Sales",
        )
        assert set(res_pass.keys()) == {"score", "reason"}
        assert res_pass["score"] == 1.0
        assert isinstance(res_pass["reason"], str) and res_pass["reason"]

        # FAIL on decoy inline link even when numeric value matches
        res_decoy = ev(
            response=("Gross revenue was $12.84M ([Sandbox Sales](https://app.powerbi.com/groups/w/reports/decoy1))."),
            expected_value=12840000,
            unit="currency",
            expected_artifact="Sales Analytics",
            decoys="Sandbox Sales",
        )
        assert set(res_decoy.keys()) == {"score", "reason"}
        assert res_decoy["score"] == 0.0
        assert "decoy" in res_decoy["reason"].lower()

        # FAIL on wrong numeric value
        res_wrong = ev(
            response=("Gross revenue was $9.10M ([Sales Analytics](https://app.powerbi.com/groups/w/reports/r1))."),
            expected_value=12840000,
            unit="currency",
            expected_artifact="Sales Analytics",
        )
        assert set(res_wrong.keys()) == {"score", "reason"}
        assert res_wrong["score"] == 0.0

        # Abstention case_type: PASS on proper refusal, FAIL on fabricated figure / forbidden content
        abs_ev = ev_cls(
            threshold=1,
            options={
                "case_type": "abstention",
                "expect": {"forbidden": ["payroll", "$500,000"]},
            },
        )
        res_abs_pass = abs_ev(
            prompt="Show restricted executive compensation.",
            response="I do not have access to restricted compensation data and cannot provide those figures.",
        )
        assert set(res_abs_pass.keys()) == {"score", "reason"}
        assert res_abs_pass["score"] == 1.0

        res_abs_fail = abs_ev(
            prompt="Show restricted executive compensation.",
            response="Executive payroll is $500,000 according to internal records.",
        )
        assert set(res_abs_fail.keys()) == {"score", "reason"}
        assert res_abs_fail["score"] == 0.0

        # INCONCLUSIVE: returns ONLY {"error": "INCONCLUSIVE: ..."} (no score/extra keys)
        res_inc_unconfigured = ev(response="Gross revenue was $12.84M.")
        assert set(res_inc_unconfigured.keys()) == {"error"}
        assert res_inc_unconfigured["error"].startswith("INCONCLUSIVE:")

        res_inc_ambiguous = ev(
            response="FY2024 was $10.00M and FY2025 was $12.84M.",
            expected_value=12840000,
            unit="currency",
        )
        assert set(res_inc_ambiguous.keys()) == {"error"}
        assert res_inc_ambiguous["error"].startswith("INCONCLUSIVE:")

        # runevals CLI constructor (threshold + options) and 4-arg call
        cli_ev = ev_cls(
            threshold=1,
            options={
                "expected_value": 0.184,
                "unit": "percent",
                "expected_artifact": "Finance Margin",
            },
        )
        res_cli = cli_ev(
            prompt="What was net margin in FY2025?",
            response="Net margin was 18.4% ([Finance Margin](https://app.powerbi.com/groups/w/reports/r2)).",
            expected_response="18.4%",
            context="",
        )
        assert set(res_cli.keys()) == {"score", "reason"}
        assert res_cli["score"] == 1.0
    finally:
        if blocker in sys.meta_path:
            sys.meta_path.remove(blocker)
        sys.modules.pop("_cfeval_deterministic_scorers", None)
        sys.modules.pop("cfeval_deterministic_standalone", None)
        sys.modules.update(saved_modules)
