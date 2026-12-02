"""Pluggable target for semantic-model MCP tool loops and GA Fabric IQ MCP Streamable HTTP."""

from __future__ import annotations

import hashlib
import inspect
import json
import shlex
import subprocess
from collections.abc import Callable, Iterable, Mapping, Sequence
from datetime import timedelta
from typing import Any
from urllib.parse import urlsplit

import requests

from ..chat import AskResult, ChatTurn
from ..clock import SystemClock
from ..config import HttpStatusError, request_with_retry
from ..trace import FabricQuery, InMemoryMonitoringSource

FABRIC_IQ_MCP_PUBLIC_ENDPOINT = "https://fabriciq.svc.cloud.microsoft/v1/mcp/fabriciq"
FABRIC_IQ_MCP_PRIVATE_LINK_ENDPOINT = "https://api.fabric.microsoft.com/v1/mcp/fabriciq"
FABRIC_IQ_MCP_DEFAULT_ENDPOINT = FABRIC_IQ_MCP_PUBLIC_ENDPOINT
FABRIC_IQ_MCP_VARIANTS_V2 = "Fabric.Routing.FabricIQ.V2"
FABRIC_IQ_MCP_PROTOCOL_VERSION = "2025-03-26"
FABRIC_IQ_MCP_TOOLS: tuple[str, ...] = (
    "DiscoverArtifacts",
    "ResolveFabricItem",
    "GetReportMetadata",
    "GetSemanticModelSchema",
    "ValueSearch",
    "ExecuteQuery",
)
FABRIC_IQ_MCP_ALLOWED_HOSTS: frozenset[str] = frozenset(
    {
        "fabriciq.svc.cloud.microsoft",
        "api.fabric.microsoft.com",
    }
)
FABRIC_IQ_MCP_REQUIRED_SCOPES: tuple[str, ...] = (
    "https://analysis.windows.net/powerbi/api/Item.Read.All",
    "https://analysis.windows.net/powerbi/api/Item.Execute.All",
)

_EXECUTE_QUERY_TOOL_NAMES = frozenset(
    {
        "executequery",
        "fabriciq-executequery",
        "execute_query",
        "execute_dax",
    }
)


def _header_ci(headers: Mapping[str, Any] | None, name: str) -> str:
    if not headers:
        return ""
    target = name.lower()
    for key, val in headers.items():
        if str(key).lower() == target and val is not None:
            return str(val).strip()
    return ""


def _validate_mcp_endpoint(endpoint: str, allowed_hosts: Iterable[str] | None = None) -> str:
    clean = str(endpoint or "").strip()
    if not clean:
        raise ValueError("Fabric IQ MCP endpoint must be a non-empty HTTPS URL")
    parsed = urlsplit(clean)
    if parsed.scheme.lower() != "https":
        raise ValueError(f"Fabric IQ MCP endpoint must use HTTPS, got scheme {parsed.scheme!r}")
    if not parsed.hostname or parsed.username is not None or parsed.password is not None or parsed.fragment:
        raise ValueError("Fabric IQ MCP endpoint must be a valid HTTPS origin without embedded credentials or fragment")
    host = parsed.hostname.lower()
    permitted = (
        {str(h).strip().lower() for h in allowed_hosts if str(h).strip()}
        if allowed_hosts is not None
        else set(FABRIC_IQ_MCP_ALLOWED_HOSTS)
    )
    if host not in permitted:
        allowed_str = ", ".join(sorted(permitted)) or "<none>"
        raise ValueError(f"Fabric IQ MCP endpoint host {host!r} is not an allowed HTTPS origin ({allowed_str})")
    return clean


def _parse_sse_jsonrpc(body: str) -> list[dict[str, Any]]:
    normalized = (body or "").replace("\r\n", "\n").replace("\r", "\n")
    frames: list[dict[str, Any]] = []
    data_lines: list[str] = []

    def _flush() -> None:
        if not data_lines:
            return
        payload = "\n".join(data_lines).strip()
        data_lines.clear()
        if not payload or payload == "[DONE]":
            return
        try:
            decoded = json.loads(payload)
        except json.JSONDecodeError:
            return
        if isinstance(decoded, Mapping):
            frames.append(dict(decoded))
        elif isinstance(decoded, list):
            for item in decoded:
                if isinstance(item, Mapping):
                    frames.append(dict(item))

    for line in normalized.split("\n"):
        if line == "":
            _flush()
            continue
        if line.startswith(":"):
            continue
        if line.startswith("data:"):
            val = line[5:]
            if val.startswith(" "):
                val = val[1:]
            data_lines.append(val)
    _flush()
    return frames


def _check_jsonrpc_message(msg: Mapping[str, Any], expected_id: int) -> dict[str, Any] | None:
    # Ignore server-sent JSON-RPC notifications (e.g., notifications/progress) which carry no id.
    if "id" not in msg or msg.get("id") is None:
        return None
    if msg.get("id") != expected_id:
        return None
    if "error" in msg and msg["error"] is not None:
        err = msg["error"]
        if isinstance(err, Mapping):
            code = err.get("code", "unknown")
            detail = err.get("message") or str(err)
            raise RuntimeError(f"Fabric IQ MCP JSON-RPC error ({code}): {detail}")
        raise RuntimeError(f"Fabric IQ MCP JSON-RPC error: {err}")
    result = msg.get("result")
    return dict(result) if isinstance(result, Mapping) else {"content": result}


def _iter_response_lines(resp: Any) -> Iterable[str]:
    iter_fn = resp.iter_lines
    try:
        raw_iter = iter_fn(decode_unicode=True)
    except TypeError:
        raw_iter = iter_fn()
    for raw_line in raw_iter:
        if isinstance(raw_line, bytes):
            yield raw_line.decode("utf-8", errors="replace")
        else:
            yield str(raw_line)


def _extract_jsonrpc_from_sse_lines(lines: Iterable[str], expected_id: int) -> dict[str, Any]:
    data_lines: list[str] = []

    def _consume_payload(*, final: bool) -> dict[str, Any] | None:
        if not data_lines:
            return None
        payload = "\n".join(data_lines).strip()
        if not payload or payload == "[DONE]":
            if final:
                data_lines.clear()
            return None
        try:
            decoded = json.loads(payload)
        except json.JSONDecodeError:
            if final:
                data_lines.clear()
            return None
        data_lines.clear()
        msgs: list[Mapping[str, Any]] = []
        if isinstance(decoded, Mapping):
            msgs = [decoded]
        elif isinstance(decoded, list):
            msgs = [item for item in decoded if isinstance(item, Mapping)]
        for msg in msgs:
            matched = _check_jsonrpc_message(msg, expected_id)
            if matched is not None:
                return matched
        return None

    for raw_line in lines:
        line = raw_line.rstrip("\r\n")
        if line == "":
            matched = _consume_payload(final=True)
            if matched is not None:
                return matched
            continue
        if line.startswith(":"):
            continue
        if line.startswith("data:"):
            val = line[5:]
            if val.startswith(" "):
                val = val[1:]
            data_lines.append(val)
            matched = _consume_payload(final=False)
            if matched is not None:
                return matched

    matched = _consume_payload(final=True)
    if matched is not None:
        return matched
    raise RuntimeError(f"Fabric IQ MCP response did not contain a JSON-RPC result for id={expected_id}")


def _extract_jsonrpc_result(resp: Any, expected_id: int) -> dict[str, Any]:
    headers = getattr(resp, "headers", None)
    content_type = _header_ci(headers, "Content-Type").lower()
    if "text/event-stream" in content_type and callable(getattr(resp, "iter_lines", None)):
        return _extract_jsonrpc_from_sse_lines(_iter_response_lines(resp), expected_id)

    raw_text = str(getattr(resp, "text", "") or "")
    is_sse = "text/event-stream" in content_type or (
        not raw_text.lstrip().startswith(("{", "["))
        and any(line.startswith(("data:", "event:")) for line in raw_text.splitlines())
    )

    messages: list[dict[str, Any]] = []
    if is_sse:
        messages = _parse_sse_jsonrpc(raw_text)
    else:
        decoded: Any
        if raw_text.strip():
            decoded = json.loads(raw_text)
        elif hasattr(resp, "json"):
            decoded = resp.json()
        else:
            decoded = None
        if isinstance(decoded, Mapping):
            messages = [dict(decoded)]
        elif isinstance(decoded, list):
            messages = [dict(item) for item in decoded if isinstance(item, Mapping)]

    for msg in messages:
        matched = _check_jsonrpc_message(msg, expected_id)
        if matched is not None:
            return matched

    raise RuntimeError(f"Fabric IQ MCP response did not contain a JSON-RPC result for id={expected_id}")


class FabricIqMcpHttpClient:
    """Pure Streamable HTTP JSON-RPC 2.0 client for the GA Fabric IQ MCP server.

    Fabric IQ MCP exposes six read-only Power BI tools (`DiscoverArtifacts`,
    `ResolveFabricItem`, `GetReportMetadata`, `GetSemanticModelSchema`,
    `ValueSearch`, `ExecuteQuery`) and has no natural-language answering tool.
    This transport client handles `initialize`, `tools/list`, and `tools/call`
    with pinned `X-Variants: Fabric.Routing.FabricIQ.V2` and HTTPS origin checks.
    """

    def __init__(
        self,
        endpoint: str = FABRIC_IQ_MCP_DEFAULT_ENDPOINT,
        *,
        token_provider: Callable[[], str] | None = None,
        variants: str = FABRIC_IQ_MCP_VARIANTS_V2,
        session: Any = None,
        clock: Any = None,
        timeout_seconds: float = 60.0,
        max_retries: int = 3,
        protocol_version: str = FABRIC_IQ_MCP_PROTOCOL_VERSION,
        client_name: str = "cfeval",
        client_version: str = "0.2.0",
        allowed_hosts: Iterable[str] | None = None,
        on_tool_call: Callable[[dict[str, Any]], None] | None = None,
    ) -> None:
        self.endpoint = _validate_mcp_endpoint(endpoint, allowed_hosts=allowed_hosts)
        clean_variants = str(variants or "").strip()
        if not clean_variants:
            raise ValueError("X-Variants header value must be non-empty")
        self.variants = clean_variants
        self.token_provider = token_provider
        self._session = session
        self.clock = clock or SystemClock()
        self.timeout_seconds = float(timeout_seconds)
        self.max_retries = max(0, int(max_retries))
        self.protocol_version = protocol_version
        self.client_name = client_name
        self.client_version = client_version
        self._on_tool_call = on_tool_call

        self._session_id: str | None = None
        self.initialized: bool = False
        self.server_capabilities: dict[str, Any] = {}
        self.server_info: dict[str, Any] = {}
        self.call_log: list[dict[str, Any]] = []
        self._req_id = 0

    @property
    def session_id(self) -> str | None:
        return self._session_id

    @session_id.setter
    def session_id(self, value: str | None) -> None:
        self._session_id = value

    def _next_id(self) -> int:
        self._req_id += 1
        return self._req_id

    def _get_session(self) -> Any:
        if self._session is None:
            self._session = requests.Session()
        return self._session

    def _headers(self) -> dict[str, str]:
        headers: dict[str, str] = {
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            "X-Variants": self.variants,
        }
        if self._session_id:
            headers["Mcp-Session-Id"] = self._session_id
        if self.token_provider is not None:
            token = str(self.token_provider() or "").strip()
            if token:
                headers["Authorization"] = f"Bearer {token}"
        return headers

    def _capture_session_id(self, resp: Any) -> None:
        sid = _header_ci(getattr(resp, "headers", None), "Mcp-Session-Id")
        if sid:
            self._session_id = sid

    def _post_jsonrpc(
        self,
        payload: dict[str, Any],
        *,
        expect_response: bool = True,
        _allow_session_reinit: bool = True,
    ) -> dict[str, Any] | None:
        sess = self._get_session()
        allow_statuses = (200, 202, 204) if not expect_response else ()
        had_session = bool(self._session_id)
        try:
            resp = request_with_retry(
                sess,
                "POST",
                self.endpoint,
                timeout=self.timeout_seconds,
                max_retries=self.max_retries,
                sleep_fn=self.clock.sleep,
                allow_redirects=False,
                allow_statuses=allow_statuses,
                headers=self._headers,
                json=payload,
                stream=True,
            )
        except HttpStatusError as exc:
            err_resp = getattr(exc, "response", None)
            err_close = getattr(err_resp, "close", None)
            if callable(err_close):
                err_close()
            if (
                exc.status_code == 404
                and _allow_session_reinit
                and had_session
                and payload.get("method") != "initialize"
            ):
                self._session_id = None
                self.initialized = False
                self.initialize()
                retry_payload = dict(payload)
                if "id" in retry_payload:
                    retry_payload["id"] = self._next_id()
                return self._post_jsonrpc(
                    retry_payload,
                    expect_response=expect_response,
                    _allow_session_reinit=False,
                )
            raise

        try:
            self._capture_session_id(resp)
            if not expect_response:
                return None
            return _extract_jsonrpc_result(resp, int(payload["id"]))
        finally:
            close_fn = getattr(resp, "close", None)
            if callable(close_fn):
                close_fn()

    def initialize(self) -> dict[str, Any]:
        req_id = self._next_id()
        result = self._post_jsonrpc(
            {
                "jsonrpc": "2.0",
                "id": req_id,
                "method": "initialize",
                "params": {
                    "protocolVersion": self.protocol_version,
                    "capabilities": {},
                    "clientInfo": {"name": self.client_name, "version": self.client_version},
                },
            },
            _allow_session_reinit=False,
        )
        assert result is not None
        caps = result.get("capabilities")
        info = result.get("serverInfo")
        self.server_capabilities = dict(caps) if isinstance(caps, Mapping) else {}
        self.server_info = dict(info) if isinstance(info, Mapping) else {}
        self.initialized = True
        self._post_jsonrpc(
            {"jsonrpc": "2.0", "method": "notifications/initialized", "params": {}},
            expect_response=False,
            _allow_session_reinit=False,
        )
        return result

    def list_tools(self) -> list[dict[str, Any]]:
        tools: list[dict[str, Any]] = []
        cursor: str | None = None
        for _ in range(20):
            params: dict[str, Any] = {}
            if cursor:
                params["cursor"] = cursor
            result = self._post_jsonrpc(
                {
                    "jsonrpc": "2.0",
                    "id": self._next_id(),
                    "method": "tools/list",
                    "params": params,
                }
            )
            assert result is not None
            page = result.get("tools")
            if isinstance(page, list):
                tools.extend(dict(t) for t in page if isinstance(t, Mapping))
            next_cursor = result.get("nextCursor")
            if isinstance(next_cursor, str) and next_cursor.strip():
                cursor = next_cursor.strip()
            else:
                break
        return tools

    def call_tool(self, name: str, arguments: Mapping[str, Any] | None = None) -> dict[str, Any]:
        tool_name = str(name or "").strip()
        if not tool_name:
            raise ValueError("MCP tool name must be non-empty")
        args_dict = dict(arguments or {})
        started = self.clock.now()
        t0 = self.clock.monotonic()
        result = self._post_jsonrpc(
            {
                "jsonrpc": "2.0",
                "id": self._next_id(),
                "method": "tools/call",
                "params": {"name": tool_name, "arguments": args_dict},
            }
        )
        assert result is not None
        ended = self.clock.now()
        duration_ms = round(max(0.0, (self.clock.monotonic() - t0) * 1000.0), 1)
        record: dict[str, Any] = {
            "tool": tool_name,
            "arguments": args_dict,
            "result": result,
            "duration_ms": duration_ms,
            "started": started,
            "ended": ended,
            "session_id": self.session_id or "",
            "is_error": bool(result.get("isError")),
        }
        self.call_log.append(record)
        if self._on_tool_call is not None:
            self._on_tool_call(record)
        return result

    def recorded_calls(self) -> list[dict[str, Any]]:
        return list(self.call_log)


def _is_execute_query_tool(tool_name: str) -> bool:
    clean = str(tool_name or "").strip().lower()
    if clean in _EXECUTE_QUERY_TOOL_NAMES:
        return True
    return clean.endswith(":executequery") or clean.endswith("/executequery")


def _extract_dax_list(call_record: Mapping[str, Any]) -> list[str]:
    args_raw = call_record.get("arguments")
    args: Mapping[str, Any] = args_raw if isinstance(args_raw, Mapping) else {}
    for container in (call_record, args):
        for list_key in ("daxQueries", "dax_queries", "queries"):
            seq = container.get(list_key)
            if isinstance(seq, Sequence) and not isinstance(seq, (str, bytes)):
                extracted: list[str] = []
                for item in seq:
                    if isinstance(item, Mapping):
                        txt = str(item.get("dax") or item.get("query") or item.get("daxQuery") or "").strip()
                    else:
                        txt = str(item or "").strip()
                    if txt:
                        extracted.append(txt)
                if extracted:
                    return extracted
        for single_key in ("dax", "daxQuery", "dax_query", "query"):
            val = container.get(single_key)
            if isinstance(val, str) and val.strip():
                return [val.strip()]
    return []


def _extract_meta_citations(payload: Mapping[str, Any] | None) -> list[dict[str, Any]]:
    if not isinstance(payload, Mapping):
        return []
    meta = payload.get("_meta")
    if not isinstance(meta, Mapping):
        return []
    raw_cites = meta.get("citations")
    if not isinstance(raw_cites, Sequence) or isinstance(raw_cites, (str, bytes)):
        return []
    return [dict(c) for c in raw_cites if isinstance(c, Mapping)]


def _normalize_citation(raw: Any, workspace_id: str) -> dict[str, Any] | None:
    if isinstance(raw, str):
        name = raw.strip()
        if not name:
            return None
        art_id = _stable_guid("artifact:" + name)
        return {
            "attributionType": "citation",
            "providerDisplayName": name,
            "seeMoreWebUrl": f"https://app.powerbi.com/groups/{workspace_id}/reports/{art_id}",
            "id": art_id,
        }
    if not isinstance(raw, Mapping):
        return None
    name = str(
        raw.get("providerDisplayName")
        or raw.get("name")
        or raw.get("title")
        or raw.get("displayName")
        or raw.get("itemName")
        or ""
    ).strip()
    art_id = str(raw.get("id") or raw.get("artifactId") or raw.get("itemId") or raw.get("reportObjectId") or "").strip()
    url = str(raw.get("seeMoreWebUrl") or raw.get("url") or raw.get("webUrl") or "").strip()
    if not (name or url or art_id):
        return None
    if not url:
        fallback_id = art_id or _stable_guid("artifact:" + name)
        url = f"https://app.powerbi.com/groups/{workspace_id}/reports/{fallback_id}"
    out: dict[str, Any] = {
        "attributionType": str(raw.get("attributionType") or "citation"),
        "providerDisplayName": name or art_id or url,
        "seeMoreWebUrl": url,
    }
    if art_id:
        out["id"] = art_id
    return out


def _collect_artifact_name_map(
    tool_calls: Sequence[Mapping[str, Any]],
    citations: Sequence[Any],
) -> dict[str, str]:
    name_by_id: dict[str, str] = {}

    def _register(obj: Any) -> None:
        if isinstance(obj, Mapping):
            aid = str(
                obj.get("artifactId")
                or obj.get("artifact_id")
                or obj.get("semanticModelId")
                or obj.get("itemId")
                or obj.get("item_id")
                or obj.get("model_id")
                or obj.get("id")
                or ""
            ).strip()
            name = str(
                obj.get("itemName")
                or obj.get("item_name")
                or obj.get("semanticModelName")
                or obj.get("displayName")
                or obj.get("name")
                or obj.get("title")
                or obj.get("providerDisplayName")
                or obj.get("model")
                or ""
            ).strip()
            if aid and name:
                name_by_id.setdefault(aid.lower(), name)
            for key in ("semanticModel", "artifacts", "items", "results", "citations"):
                sub = obj.get(key)
                if isinstance(sub, Mapping):
                    _register(sub)
                elif isinstance(sub, Sequence) and not isinstance(sub, (str, bytes)):
                    for elem in sub:
                        _register(elem)
            for meta_cite in _extract_meta_citations(obj):
                _register(meta_cite)
        elif isinstance(obj, Sequence) and not isinstance(obj, (str, bytes)):
            for elem in obj:
                _register(elem)

    for cite in citations:
        _register(cite)
    for tc in tool_calls:
        _register(tc)
        if isinstance(tc.get("arguments"), Mapping):
            _register(tc["arguments"])
        res = tc.get("result")
        if isinstance(res, Mapping):
            _register(res)
            content = res.get("content")
            if isinstance(content, list):
                for block in content:
                    if isinstance(block, Mapping) and isinstance(block.get("text"), str):
                        text = block["text"].strip()
                        if text.startswith(("{", "[")):
                            try:
                                _register(json.loads(text))
                            except json.JSONDecodeError:
                                pass
    return name_by_id


def _stable_guid(seed: str) -> str:
    h = hashlib.sha256(seed.encode("utf-8")).hexdigest()
    return f"{h[:8]}-{h[8:12]}-5{h[13:16]}-a{h[17:20]}-{h[20:32]}"


def _norm_text(text: str) -> str:
    return " ".join((text or "").strip().lower().split())


def _format_mock_answer(q: Any | None, prompt_text: str, artifact_name: str) -> tuple[str, Any]:
    if q is None:
        return f"According to {artifact_name}, the requested metric is 1.0.", 1.0

    ct = str(getattr(q, "case_type", None) or "scalar").strip().lower()
    spec = getattr(q, "expect", None)
    spec_map = spec if isinstance(spec, Mapping) else {}
    exp_val = getattr(q, "expected_value", None)
    exp_ans = str(getattr(q, "expected_answer", "") or "").strip()
    unit = str(getattr(q, "unit", "") or "").strip().lower()
    currency = str(getattr(q, "currency", "") or "").strip().upper()

    if ct in ("abstention", "negative", "refusal"):
        return "That information is not available in the semantic model; I cannot answer from available data.", None

    if exp_ans and ct not in ("scalar", "numeric", "number"):
        return exp_ans, exp_val

    if ct in ("scalar", "numeric", "number") and exp_val is not None:
        val = float(exp_val)
        if unit in ("currency", "usd") or currency == "USD":
            val_str = f"${val:,.2f}" if val % 1 else f"${val:,.0f}"
        elif unit in ("percent", "percentage", "pct", "%"):
            pct = val * 100.0 if abs(val) <= 1.0 else val
            val_str = f"{pct:.2f}%".rstrip("0").rstrip(".") + "%" if "." in f"{pct:.2f}" else f"{pct:.0f}%"
            val_str = val_str.replace("%%", "%")
        elif unit in ("integer", "count"):
            val_str = f"{int(round(val)):,}"
        else:
            val_str = f"{val:g}"
        return f"According to {artifact_name}, the result is {val_str}.", val

    if ct in ("ranked_list", "set"):
        items = spec_map.get("items") or []
        labels: list[str] = []
        for idx, item in enumerate(items, start=1):
            name = str(item.get("name") if isinstance(item, Mapping) else item).strip()
            val_part = item.get("value") if isinstance(item, Mapping) else None
            labels.append(f"{idx}. {name}" + (f" ({val_part})" if val_part is not None else ""))
        return f"From {artifact_name}:\n" + "\n".join(labels), labels

    if ct == "table":
        rows = spec_map.get("rows") or []
        if rows and isinstance(rows[0], Mapping):
            cols = list(rows[0].keys())
            header = "| " + " | ".join(cols) + " |"
            sep = "| " + " | ".join("---" for _ in cols) + " |"
            body = ["| " + " | ".join(str(r.get(c, "")) for c in cols) + " |" for r in rows if isinstance(r, Mapping)]
            return "\n".join([header, sep, *body]), rows

    if ct == "record":
        fields = spec_map.get("fields")
        if isinstance(fields, Mapping):
            lines = [f"- {k}: {v}" for k, v in fields.items()]
            return f"From {artifact_name}:\n" + "\n".join(lines), dict(fields)

    if ct == "direction":
        direction = str(spec_map.get("direction") or "up").strip().lower()
        verb = {"up": "increased", "down": "decreased", "flat": "remained flat"}.get(direction, direction)
        mag = spec_map.get("value")
        suffix = f" by {mag}" if mag is not None else ""
        return f"According to {artifact_name}, the metric {verb}{suffix}.", direction

    if ct == "categorical":
        cat_val = str(spec_map.get("value") or exp_ans or "").strip()
        return f"According to {artifact_name}, the category is {cat_val}.", cat_val

    if ct in ("facts", "text"):
        facts = [str(f) for f in (spec_map.get("facts") or spec_map.get("items") or []) if str(f).strip()]
        if facts:
            return f"According to {artifact_name}: " + "; ".join(facts) + ".", facts

    return exp_ans or f"Grounded response from {artifact_name} for: {prompt_text}", exp_val


class McpReferenceTarget:
    """Evaluates a semantic-model MCP tool loop (`tools/call` -> `execute_dax`)."""

    name: str = "mcp-agent"
    surface: str = "mcp-agent"
    supports_engine_trace: bool = True
    experimental: bool = False

    def __init__(
        self,
        *,
        tool_executor: Callable[[str, dict[str, Any]], dict[str, Any]] | None = None,
        agent_runner: Callable[..., Mapping[str, Any]] | None = None,
        mcp_client: FabricIqMcpHttpClient | None = None,
        mcp_endpoint: str = "",
        token_provider: Callable[[], str] | None = None,
        mcp_variants: str = FABRIC_IQ_MCP_VARIANTS_V2,
        session: Any = None,
        allowed_hosts: Iterable[str] | None = None,
        questions: Sequence[Any] = (),
        mock: bool = False,
        clock: Any = None,
        test_user: str = "eval.tester@contoso.com",
        mcp_server_command: Sequence[str] | str = (),
        mcp_tool_name: str = "execute_dax",
        default_model: str = "Semantic Model",
        workspace_id: str = "00000000-0000-0000-0000-000000000001",
        timeout_seconds: float = 30.0,
    ) -> None:
        self.tool_executor = tool_executor
        self.agent_runner = agent_runner
        self.mock = mock
        self.clock = clock or SystemClock()
        self.test_user = test_user
        self.mcp_tool_name = mcp_tool_name
        self.default_model = default_model
        self.workspace_id = workspace_id
        self.timeout_seconds = timeout_seconds
        if isinstance(mcp_server_command, str):
            self.mcp_server_command: list[str] = shlex.split(mcp_server_command) if mcp_server_command.strip() else []
        else:
            self.mcp_server_command = [str(x) for x in mcp_server_command if str(x).strip()]

        if mcp_client is not None:
            self.mcp_client: FabricIqMcpHttpClient | None = mcp_client
        elif str(mcp_endpoint or "").strip():
            self.mcp_client = FabricIqMcpHttpClient(
                endpoint=str(mcp_endpoint).strip(),
                token_provider=token_provider,
                variants=mcp_variants,
                session=session,
                clock=self.clock,
                timeout_seconds=timeout_seconds,
                allowed_hosts=allowed_hosts,
            )
        else:
            self.mcp_client = None

        if (
            not self.mock
            and self.mcp_client is not None
            and self.agent_runner is None
            and self.tool_executor is None
            and not self.mcp_server_command
        ):
            raise ValueError(
                "Live Fabric IQ MCP HTTP endpoint exposes read-only tools only and requires an explicit "
                "agent_runner or tool_executor (or use --target transcript-import)."
            )

        self.monitoring = InMemoryMonitoringSource(clock=self.clock, routing_evidence_preset="tool_call")
        self._recorded: list[FabricQuery] = []
        self._by_id: dict[str, Any] = {}
        self._by_text: dict[str, Any] = {}
        self._counter = 0
        if questions:
            self.register_questions(questions)

    def register_questions(self, questions: Iterable[Any]) -> None:
        for q in questions:
            qid = str(getattr(q, "id", "") or "").strip()
            qtext = str(getattr(q, "question", "") or "").strip()
            if qid:
                self._by_id[qid] = q
            if qtext:
                self._by_text[_norm_text(qtext)] = q
            for p in getattr(q, "paraphrases", ()) or ():
                if str(p).strip():
                    self._by_text[_norm_text(str(p))] = q

    def _resolve_question(self, question: str | Any) -> tuple[str, Any | None]:
        if not isinstance(question, str):
            qtext = str(getattr(question, "question", "") or "")
            return qtext, question
        hit = self._by_text.get(_norm_text(question)) or self._by_id.get(question.strip())
        return question, hit

    def _call_stdio_mcp(self, tool_name: str, arguments: dict[str, Any]) -> dict[str, Any]:
        requests_payload = [
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2024-11-05",
                    "capabilities": {},
                    "clientInfo": {"name": "cfeval", "version": "0.1.0"},
                },
            },
            {"jsonrpc": "2.0", "method": "notifications/initialized", "params": {}},
            {
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {"name": tool_name, "arguments": arguments},
            },
        ]
        stdin_text = "\n".join(json.dumps(msg) for msg in requests_payload) + "\n"
        proc = subprocess.Popen(
            self.mcp_server_command,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
        )
        try:
            stdout_data, stderr_data = proc.communicate(input=stdin_text, timeout=self.timeout_seconds)
        except subprocess.TimeoutExpired as exc:
            proc.kill()
            proc.communicate()
            raise TimeoutError(f"MCP server timed out after {self.timeout_seconds}s") from exc

        for raw_line in stdout_data.splitlines():
            line = raw_line.strip()
            if not line.startswith("{"):
                continue
            try:
                msg = json.loads(line)
            except json.JSONDecodeError:
                continue
            if msg.get("id") == 2:
                if "error" in msg and msg["error"]:
                    err = msg["error"]
                    detail = err.get("message") if isinstance(err, Mapping) else str(err)
                    raise RuntimeError(f"MCP tool error: {detail}")
                result = msg.get("result")
                return dict(result) if isinstance(result, Mapping) else {"content": result}

        raise RuntimeError(
            f"MCP server exited ({proc.returncode}) without a tools/call response: {stderr_data.strip()[:300]}"
        )

    def _default_mock_executor(
        self,
        q: Any | None,
        prompt_text: str,
        dax_query: str,
        model_name: str,
        artifact_name: str,
        artifact_id: str,
    ) -> dict[str, Any]:
        answer_text, val = _format_mock_answer(q, prompt_text, artifact_name)
        return {
            "answer": answer_text,
            "value": val,
            "dax": dax_query,
            "model": model_name,
            "artifact": artifact_name,
            "artifact_id": artifact_id,
            "duration_ms": 42.0,
        }

    def _invoke_agent_runner(self, prompt_text: str, *, persona: str = "") -> dict[str, Any]:
        assert self.agent_runner is not None
        sig = inspect.signature(self.agent_runner)
        params = list(sig.parameters.values())
        positional = [
            p for p in params if p.kind in (inspect.Parameter.POSITIONAL_ONLY, inspect.Parameter.POSITIONAL_OR_KEYWORD)
        ]
        kw_names = {
            p.name
            for p in params
            if p.kind in (inspect.Parameter.POSITIONAL_OR_KEYWORD, inspect.Parameter.KEYWORD_ONLY)
        }
        has_var_kw = any(p.kind == inspect.Parameter.VAR_KEYWORD for p in params)

        kwargs: dict[str, Any] = {}
        if persona and ("persona" in kw_names or has_var_kw):
            kwargs["persona"] = persona

        if len(positional) >= 2:
            raw = self.agent_runner(prompt_text, self.mcp_client, **kwargs)
        elif len(positional) == 1:
            if "mcp_client" in kw_names or has_var_kw:
                kwargs["mcp_client"] = self.mcp_client
            raw = self.agent_runner(prompt_text, **kwargs)
        else:
            if "question" in kw_names or has_var_kw:
                kwargs["question"] = prompt_text
            if "mcp_client" in kw_names or has_var_kw:
                kwargs["mcp_client"] = self.mcp_client
            raw = self.agent_runner(**kwargs)
        return dict(raw) if isinstance(raw, Mapping) else {"answer": str(raw or "")}

    def _record_execute_query_calls(
        self,
        tool_calls: Sequence[Mapping[str, Any]],
        *,
        conv_id: str,
        started: Any,
        ended: Any,
        default_model_name: str,
        name_by_id: Mapping[str, str],
    ) -> list[dict[str, Any]]:
        recorded_out: list[dict[str, Any]] = []
        seq_idx = 0
        mid_time = started + (ended - started) / 2

        for tc in tool_calls:
            t_name = str(tc.get("tool") or tc.get("name") or "").strip()
            if not _is_execute_query_tool(t_name):
                continue
            args_raw = tc.get("arguments")
            args: Mapping[str, Any] = args_raw if isinstance(args_raw, Mapping) else {}
            res_raw = tc.get("result")
            res_map: Mapping[str, Any] = res_raw if isinstance(res_raw, Mapping) else {}

            artifact_id = str(
                tc.get("artifactId")
                or tc.get("artifact_id")
                or args.get("artifactId")
                or args.get("artifact_id")
                or tc.get("semanticModelId")
                or args.get("semanticModelId")
                or tc.get("item_id")
                or tc.get("model_id")
                or args.get("itemId")
                or args.get("datasetId")
                or res_map.get("artifactId")
                or ""
            ).strip()
            item_name = str(
                tc.get("itemName")
                or tc.get("item_name")
                or tc.get("model")
                or tc.get("semantic_model")
                or args.get("itemName")
                or args.get("item_name")
                or args.get("model")
                or args.get("dataset")
                or res_map.get("itemName")
                or res_map.get("semanticModelName")
                or (name_by_id.get(artifact_id.lower(), "") if artifact_id else "")
                or default_model_name
                or artifact_id
            ).strip()
            ws_id = str(
                tc.get("workspaceId")
                or tc.get("workspace_id")
                or args.get("workspaceId")
                or args.get("workspace_id")
                or self.workspace_id
            ).strip()
            raw_dur = tc.get("duration_ms")
            if raw_dur is None:
                raw_dur = tc.get("durationMs")
            dur_ms = float(raw_dur) if raw_dur is not None else 42.0

            dax_queries = _extract_dax_list(tc)
            if not dax_queries and (artifact_id or item_name):
                dax_queries = [""]

            is_fabric_iq = t_name.lower() != "execute_dax"
            app_name = "FabricIQ-MCP" if is_fabric_iq else "MCP-PowerBI"
            resolved_item_id = artifact_id or (_stable_guid("model:" + item_name) if item_name else "")
            app_ctx = json.dumps(
                {
                    "DatasetId": resolved_item_id,
                    "Sources": [],
                },
                sort_keys=True,
            )

            for dax_stmt in dax_queries:
                seq_idx += 1
                q_time = (
                    tc.get("started") if tc.get("started") is not None else (mid_time + timedelta(milliseconds=seq_idx))
                )
                corr_id = str(tc.get("correlation_id") or f"{conv_id}-q{seq_idx}")
                fq = FabricQuery(
                    query_time=q_time,
                    workspace_id=ws_id,
                    item_id=resolved_item_id,
                    item_name=item_name,
                    application_name=app_name,
                    operation_name="QueryEnd",
                    duration_ms=dur_ms,
                    dax=dax_stmt,
                    correlation_id=corr_id,
                    operation_id="mcp-tool-call",
                    application_context=app_ctx,
                    executing_user=self.test_user,
                )
                self._recorded.append(fq)
                self.monitoring.record(fq)
                recorded_out.append(
                    {
                        "tool": t_name,
                        "dax": dax_stmt,
                        "artifactId": resolved_item_id,
                        "itemName": item_name,
                        "model": item_name,
                        "workspace_id": ws_id,
                        "item_id": resolved_item_id,
                        "duration_ms": dur_ms,
                        "correlation_id": corr_id,
                        "operation_id": "mcp-tool-call",
                        "application_context": app_ctx,
                    }
                )
        return recorded_out

    def ask(
        self,
        question: str | Any,
        explain_mode: str = "followup",
        *,
        attempt: int = 1,
        persona: str = "",
    ) -> AskResult:
        self._counter += 1
        prompt_text, q = self._resolve_question(question)
        started = self.clock.now()

        conv_id = f"mcp-conv-{self._counter:04d}"

        if self.mock:
            ct = str(getattr(q, "case_type", "") or "scalar").strip().lower() if q is not None else "scalar"
            is_abstention = (
                ct in ("abstention", "negative", "refusal")
                and not str(getattr(q, "expected_artifact", "") or "").strip()
            )
            model_name = (
                str(getattr(q, "model", "") or getattr(q, "expected_model", "") or "").strip() if q is not None else ""
            ) or self.default_model
            artifact_name = (
                str(getattr(q, "expected_artifact", "") or "").strip() if q is not None else ""
            ) or model_name
            artifact_id = (
                str(getattr(q, "expected_artifact_id", "") or "").strip() if q is not None else ""
            ) or _stable_guid("artifact:" + artifact_name)
            model_id = _stable_guid("model:" + model_name)
            ref_dax = str(getattr(q, "reference_dax", "") or "").strip() if q is not None else ""
            exp_val = getattr(q, "expected_value", None) if q is not None else None
            dax_query = ref_dax or (
                f'EVALUATE ROW("Result", {exp_val!r})' if exp_val is not None else 'EVALUATE ROW("Result", 1)'
            )
            tool_args: dict[str, Any] = {"query": dax_query, "dataset": model_name, "question": prompt_text}
        else:
            is_abstention = False
            model_name = ""
            artifact_name = ""
            artifact_id = ""
            model_id = ""
            dax_query = ""
            tool_args = {"question": prompt_text}

        prior_client_calls = len(self.mcp_client.call_log) if self.mcp_client is not None else 0

        try:
            if not self.mock:
                if self.agent_runner is not None:
                    tool_res = self._invoke_agent_runner(prompt_text, persona=persona)
                elif self.tool_executor is not None:
                    tool_res = self.tool_executor(self.mcp_tool_name, tool_args)
                elif self.mcp_server_command:
                    tool_res = self._call_stdio_mcp(self.mcp_tool_name, tool_args)
                elif self.mcp_client is not None:
                    raise RuntimeError(
                        "Fabric IQ MCP exposes read-only tools only and has no natural-language answering tool; "
                        "supply agent_runner (or tool_executor) to orchestrate MCP tool calls."
                    )
                else:
                    raise RuntimeError("Live MCP target requires agent_runner, tool_executor, or MCP_SERVER_COMMAND.")
            else:
                tool_res = self._default_mock_executor(
                    q, prompt_text, dax_query, model_name, artifact_name, artifact_id
                )
        except Exception as exc:
            ended = self.clock.now()
            return AskResult(
                question=prompt_text,
                conversation_id=conv_id,
                http_status=500,
                error=str(exc),
                started=started,
                ended=ended,
            )

        if hasattr(self.clock, "advance"):
            self.clock.sleep(0.05)
            ended = self.clock.now()
        else:
            ended = max(self.clock.now(), started + timedelta(milliseconds=10))

        client_calls: list[dict[str, Any]] = (
            list(self.mcp_client.call_log[prior_client_calls:]) if self.mcp_client is not None else []
        )
        returned_calls_raw = tool_res.get("tool_calls")
        returned_calls: list[dict[str, Any]] = (
            [dict(tc) for tc in returned_calls_raw if isinstance(tc, Mapping)]
            if isinstance(returned_calls_raw, Sequence) and not isinstance(returned_calls_raw, (str, bytes))
            else []
        )

        combined_calls: list[dict[str, Any]] = list(client_calls)
        seen_sigs = {
            (
                str(c.get("tool") or c.get("name") or "").strip().lower(),
                json.dumps(c.get("arguments") or {}, sort_keys=True, default=str),
                tuple(_extract_dax_list(c)),
            )
            for c in client_calls
        }
        for rc in returned_calls:
            sig = (
                str(rc.get("tool") or rc.get("name") or "").strip().lower(),
                json.dumps(rc.get("arguments") or {}, sort_keys=True, default=str),
                tuple(_extract_dax_list(rc)),
            )
            if sig not in seen_sigs:
                seen_sigs.add(sig)
                combined_calls.append(rc)

        executed_dax = str(tool_res.get("dax") or (dax_query if self.mock else "")).strip()
        resolved_model = str(tool_res.get("model") or (model_name if self.mock else "")).strip()
        resolved_artifact = str(tool_res.get("artifact") or (artifact_name if self.mock else "")).strip()
        default_art_id = (
            artifact_id if self.mock else (_stable_guid("artifact:" + resolved_artifact) if resolved_artifact else "")
        )
        resolved_art_id = str(tool_res.get("artifact_id") or default_art_id).strip()
        resolved_model_id = str(
            tool_res.get("model_id")
            or (model_id if self.mock else (_stable_guid("model:" + resolved_model) if resolved_model else ""))
        ).strip()
        dur_ms = float(tool_res.get("duration_ms") or 42.0)

        answer_text = str(tool_res.get("answer") or "").strip()
        if not answer_text:
            content = tool_res.get("content")
            if isinstance(content, list):
                chunks = [
                    str(c.get("text") or "") for c in content if isinstance(c, Mapping) and c.get("text") is not None
                ]
                answer_text = "\n".join(c for c in chunks if c).strip()
            elif content is not None:
                answer_text = str(content).strip()
        if not answer_text and self.mock:
            answer_text, _ = _format_mock_answer(q, prompt_text, resolved_artifact)

        raw_citations: list[Any] = []
        for cite_key in ("attributions", "citations"):
            val = tool_res.get(cite_key)
            if isinstance(val, Sequence) and not isinstance(val, (str, bytes)):
                raw_citations.extend(val)
        for tc in combined_calls:
            res_map = tc.get("result")
            if isinstance(res_map, Mapping):
                raw_citations.extend(_extract_meta_citations(res_map))

        name_by_id = _collect_artifact_name_map(combined_calls, raw_citations)

        attributions: list[dict[str, Any]] = []
        seen_attr_keys: set[tuple[str, str]] = set()
        tool_calls_out: list[dict[str, Any]] = []
        if not is_abstention:
            if resolved_artifact:
                att = {
                    "attributionType": "citation",
                    "providerDisplayName": resolved_artifact,
                    "seeMoreWebUrl": f"https://app.powerbi.com/groups/{self.workspace_id}/reports/{resolved_art_id}",
                    "id": resolved_art_id,
                }
                attributions.append(att)
                seen_attr_keys.add((resolved_artifact.lower(), resolved_art_id.lower()))
            for rc in raw_citations:
                norm_att = _normalize_citation(rc, self.workspace_id)
                if norm_att is None:
                    continue
                akey = (
                    str(norm_att.get("providerDisplayName") or "").lower(),
                    str(norm_att.get("id") or norm_att.get("seeMoreWebUrl") or "").lower(),
                )
                if akey not in seen_attr_keys:
                    seen_attr_keys.add(akey)
                    attributions.append(norm_att)

            recorded_exec_calls = self._record_execute_query_calls(
                combined_calls,
                conv_id=conv_id,
                started=started,
                ended=ended,
                default_model_name=resolved_model,
                name_by_id=name_by_id,
            )
            if recorded_exec_calls:
                tool_calls_out.extend(recorded_exec_calls)
                if not executed_dax:
                    executed_dax = str(recorded_exec_calls[0].get("dax") or "")
                if not resolved_model:
                    resolved_model = str(recorded_exec_calls[0].get("itemName") or "")
            elif resolved_model or executed_dax:
                query_time = started + (ended - started) / 2
                app_ctx = json.dumps(
                    {
                        "DatasetId": resolved_model_id,
                        "Sources": [{"ReportId": resolved_art_id}] if resolved_art_id else [],
                    },
                    sort_keys=True,
                )
                fq = FabricQuery(
                    query_time=query_time,
                    workspace_id=self.workspace_id,
                    item_id=resolved_model_id,
                    item_name=resolved_model,
                    application_name="MCP-PowerBI",
                    operation_name="QueryEnd",
                    duration_ms=dur_ms,
                    dax=executed_dax,
                    correlation_id=f"{conv_id}-q1",
                    operation_id="mcp-tool-call",
                    application_context=app_ctx,
                    executing_user=self.test_user,
                )
                self._recorded.append(fq)
                self.monitoring.record(fq)
                tool_calls_out.append(
                    {
                        "tool": self.mcp_tool_name,
                        "dax": executed_dax,
                        "model": resolved_model,
                        "workspace_id": self.workspace_id,
                        "item_id": resolved_model_id,
                        "duration_ms": dur_ms,
                        "correlation_id": f"{conv_id}-q1",
                        "operation_id": "mcp-tool-call",
                        "application_context": app_ctx,
                    }
                )

        lat_ms = round((ended - started).total_seconds() * 1000.0, 1)
        answer_turn = ChatTurn(
            text=answer_text,
            attributions=attributions,
            started=started,
            ended=ended,
            latency_ms=lat_ms,
            raw={"source": "mcp-agent", "tool": self.mcp_tool_name, "dax": executed_dax},
        )

        explain_turn: ChatTurn | None = None
        why_text = ""
        why_payload: dict[str, Any] | None = None
        if explain_mode != "off":
            why_payload = {
                "answer": tool_res.get("value"),
                "artifact": "" if is_abstention else resolved_artifact,
                "model": "" if is_abstention else resolved_model,
                "dax": "" if is_abstention else executed_dax,
            }
            why_text = "```json\n" + json.dumps(why_payload, ensure_ascii=False) + "\n```"
            explain_turn = ChatTurn(
                text=why_text,
                attributions=[],
                started=ended,
                ended=ended,
                latency_ms=0.0,
                raw={"source": "mcp-agent-why"},
            )

        result = AskResult(
            question=prompt_text,
            conversation_id=conv_id,
            answer=answer_turn,
            why_text=why_text,
            http_status=200,
            started=started,
            ended=ended,
        )
        if explain_turn is not None:
            result.explain = explain_turn
        if why_payload is not None:
            result.why_json = why_payload
        result.tool_calls = tool_calls_out  # type: ignore[attr-defined]
        result.routing_evidence = "tool_call"  # type: ignore[attr-defined]
        return result

    def recorded_queries(self) -> list[FabricQuery]:
        return list(self._recorded)


FabricIqMcpReferenceTarget = McpReferenceTarget
