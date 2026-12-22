"""Show the DAX that Microsoft 365 Copilot ran against your Fabric semantic models, as a one-page HTML proof.

Reads Fabric Workspace Monitoring (SemanticModelLogs) for the model workspaces and lists, per query, who ran it
(ExecutingUser, the signed-in Copilot user, so row-level security applied), which model answered, how long it took,
and the DAX text. Metadata chatter is hidden by default.

Setup (no values are stored in this repo):
    MONITORING_TARGETS = JSON list of {"label": "...", "query_uri": "https://trd-....kusto.fabric.microsoft.com", "database": "..."}
    az login (or AZURE_CONFIG_DIR pointing at the demo-tenant profile)

Usage:
    python show_dax_trace.py --user tester.full@contoso.com --minutes 45 --out trace.html
"""
from __future__ import annotations

import argparse
import html
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request

NOISE = ("COLUMNSTATISTICS", "COARSECOLUMNTRAITS", "SELECTCOLUMNS(FILTER(VALUES", "INFO.")


def _token(resource: str) -> str:
    return subprocess.run(
        ["az", "account", "get-access-token", "--resource", resource, "--query", "accessToken", "-o", "tsv"],
        capture_output=True, text=True, shell=(os.name == "nt"), check=True,
    ).stdout.strip()


def _query(target: dict, kql: str) -> list[dict]:
    uri = target["query_uri"].rstrip("/")
    req = urllib.request.Request(
        uri + "/v1/rest/query",
        data=json.dumps({"db": target["database"], "csl": kql}).encode(),
        headers={"Authorization": f"Bearer {_token(uri)}", "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            table = json.load(r)["Tables"][0]
    except urllib.error.HTTPError as e:
        sys.exit(f"{target['label']}: HTTP {e.code} {e.read().decode()[:200]}")
    cols = [c["ColumnName"] for c in table["Columns"]]
    return [dict(zip(cols, row)) for row in table["Rows"]]


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--user", required=True, help="Substring of the signed-in Copilot user (ExecutingUser)")
    ap.add_argument("--minutes", type=int, default=45)
    ap.add_argument("--out", default="dax-trace.html")
    ap.add_argument("--decoy", default="Sales Sandbox", help="Name of the uncertified decoy model to flag")
    ap.add_argument("--all", action="store_true", help="Include metadata queries")
    args = ap.parse_args()

    targets = json.loads(os.environ["MONITORING_TARGETS"])
    user = args.user.replace("'", "")
    rows: list[dict] = []
    for t in targets:
        kql = (
            "SemanticModelLogs | where Timestamp > ago(%dm) and OperationName == 'QueryEnd' and isnotempty(EventText) "
            "and ExecutingUser has '%s' | project Timestamp, ExecutingUser, ItemName, DurationMs, CpuTimeMs, EventText | order by Timestamp asc"
            % (args.minutes, user)
        )
        for r in _query(t, kql):
            r["Workspace"] = t["label"]
            rows.append(r)
    if not args.all:
        rows = [r for r in rows if not any(n in r["EventText"] for n in NOISE)]
    rows.sort(key=lambda r: r["Timestamp"])

    models: dict[str, int] = {}
    for r in rows:
        models[r["ItemName"]] = models.get(r["ItemName"], 0) + 1
    chips = " ".join(
        f'<span class="chip {"bad" if m == args.decoy else "ok"}">{html.escape(m)}: {n}</span>' for m, n in sorted(models.items())
    )
    body = []
    for r in rows:
        bad = r["ItemName"] == args.decoy
        body.append(
            "<tr><td>{t}</td><td>{u}</td><td><span class=\"chip {c}\">{m}</span></td><td class=\"n\">{d:.0f} ms</td><td><code>{q}</code></td></tr>".format(
                t=html.escape(str(r["Timestamp"])[11:19]), u=html.escape(r["ExecutingUser"].split("@")[0]),
                c="bad" if bad else "ok", m=html.escape(r["ItemName"]), d=float(r["DurationMs"] or 0),
                q=html.escape(" ".join(r["EventText"].split())[:420]),
            )
        )
    page = f"""<!doctype html><meta charset="utf-8"><title>What Copilot ran in Fabric</title>
<style>body{{font:14px Segoe UI,sans-serif;margin:24px;color:#1b2430}}h1{{margin:0 0 4px}}.sub{{color:#556;margin-bottom:14px}}
table{{border-collapse:collapse;width:100%}}td,th{{border-bottom:1px solid #dde;padding:6px 8px;vertical-align:top;text-align:left}}
th{{background:#f3f6fa}}code{{font:12px Consolas,monospace;white-space:pre-wrap}}.n{{white-space:nowrap}}
.chip{{display:inline-block;padding:2px 8px;border-radius:10px;font-size:12px}}.ok{{background:#e3f4e8;color:#14532d}}.bad{{background:#fde4e4;color:#7f1d1d}}</style>
<h1>What Copilot ran in Fabric</h1>
<div class="sub">{len(rows)} queries in the last {args.minutes} minutes run as <b>{html.escape(args.user)}</b> (ExecutingUser, so row-level security applied). Models: {chips}</div>
<table><tr><th>Time (UTC)</th><th>Executing user</th><th>Model</th><th>Duration</th><th>DAX</th></tr>{''.join(body)}</table>"""
    with open(args.out, "w", encoding="utf-8") as f:
        f.write(page)
    print(f"wrote {args.out}: {len(rows)} queries, models={models}")


if __name__ == "__main__":
    main()
