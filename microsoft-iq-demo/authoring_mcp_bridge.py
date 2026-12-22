#!/usr/bin/env python3
"""Stdio bridge to the hosted Power BI authoring MCP server.

Lets any stdio-only MCP client (for example GitHub Copilot CLI) talk to
https://api.fabric.microsoft.com/v1/mcp/powerbi/authoring with a token minted
by the Azure CLI profile you choose, instead of an interactive browser sign-in.

Identity is pinned by the environment, never by this file:
  AZURE_CONFIG_DIR  Azure CLI profile that holds the demo account's sign-in.
  EXPECTED_UPN      If set, the bridge refuses to start unless the profile's user matches.
  EXPECTED_TENANT   If set, the bridge refuses to start unless the profile's tenant matches.

No token is written to disk or logged. Messages go over stdin/stdout, one JSON-RPC message per line.
"""
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request

URL = os.environ.get("PBI_AUTHORING_MCP_URL", "https://api.fabric.microsoft.com/v1/mcp/powerbi/authoring")
RESOURCE = "https://api.fabric.microsoft.com"
AZ = shutil.which("az") or "az"
_token = {"value": None, "at": 0.0}
_session = {"id": None, "protocol": None}


def log(msg):
    print(f"[authoring-bridge] {msg}", file=sys.stderr, flush=True)


def az(*args):
    out = subprocess.run([AZ, *args], capture_output=True, text=True, shell=(os.name == "nt"))
    if out.returncode != 0:
        raise RuntimeError(out.stderr.strip()[:300] or "az failed")
    return out.stdout.strip()


def check_identity():
    who = json.loads(az("account", "show", "--query", "{upn:user.name,tenant:tenantId}", "-o", "json"))
    expected_upn = os.environ.get("EXPECTED_UPN", "").lower()
    expected_tenant = os.environ.get("EXPECTED_TENANT", "").lower()
    if expected_upn and who["upn"].lower() != expected_upn:
        raise SystemExit("Signed-in Azure CLI user does not match EXPECTED_UPN; refusing to start.")
    if expected_tenant and who["tenant"].lower() != expected_tenant:
        raise SystemExit("Signed-in Azure CLI tenant does not match EXPECTED_TENANT; refusing to start.")
    if not (expected_upn and expected_tenant):
        log("EXPECTED_UPN/EXPECTED_TENANT not set: identity is not pinned.")
    log(f"Using Azure CLI profile {os.environ.get('AZURE_CONFIG_DIR', '(default)')}")


def token():
    if not _token["value"] or time.time() - _token["at"] > 1800:
        _token["value"] = az("account", "get-access-token", "--resource", RESOURCE, "--query", "accessToken", "-o", "tsv")
        _token["at"] = time.time()
    return _token["value"]


def post(message):
    headers = {
        "Authorization": f"Bearer {token()}",
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
    }
    if _session["id"]:
        headers["Mcp-Session-Id"] = _session["id"]
    if _session["protocol"]:
        headers["MCP-Protocol-Version"] = _session["protocol"]
    req = urllib.request.Request(URL, data=json.dumps(message).encode(), headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=300) as resp:
            for key, value in resp.headers.items():
                if key.lower() == "mcp-session-id":
                    _session["id"] = value
            body = resp.read().decode()
            ctype = resp.headers.get("Content-Type", "")
    except urllib.error.HTTPError as err:
        detail = err.read().decode()[:400]
        if "id" in message:
            return [{"jsonrpc": "2.0", "id": message["id"], "error": {"code": -32000, "message": f"HTTP {err.code}: {detail}"}}]
        log(f"HTTP {err.code} on notification")
        return []
    if not body.strip():
        return []
    if "text/event-stream" in ctype:
        return [json.loads(line[5:].strip()) for line in body.splitlines() if line.startswith("data:") and line[5:].strip()]
    return [json.loads(body)]


def main():
    check_identity()
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        message = json.loads(line)
        for reply in post(message):
            if message.get("method") == "initialize" and "result" in reply:
                _session["protocol"] = reply["result"].get("protocolVersion")
            sys.stdout.write(json.dumps(reply) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
