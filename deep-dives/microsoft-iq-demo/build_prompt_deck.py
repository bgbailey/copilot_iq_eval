"""Build a one-page presenter deck (click-to-copy prompts) from prompts.json.

Usage: python build_prompt_deck.py [--out prompt-deck.html]
"""
from __future__ import annotations

import argparse
import html
import json
from pathlib import Path

CSS = """
body{font:15px Segoe UI,sans-serif;margin:0;background:#f4f6f9;color:#1b2430}
header{background:#0f3a6b;color:#fff;padding:14px 24px;position:sticky;top:0;z-index:5}
header h1{font-size:18px;margin:0}header .sub{font-size:12px;opacity:.85}
main{max-width:1080px;margin:18px auto;padding:0 18px 60px}
.act{margin:22px 0 8px;font-size:17px;color:#0f3a6b}.act small{color:#667;font-weight:400}
.part{margin:34px 0 4px;font-size:22px;color:#0f3a6b;border-bottom:2px solid #0f3a6b}
.card{background:#fff;border:1px solid #d9e2ec;border-radius:10px;padding:14px 16px;margin:10px 0}
.id{display:inline-block;background:#0f3a6b;color:#fff;border-radius:6px;padding:1px 8px;font-size:12px;margin-right:8px}
.label{font-weight:600}.setup{color:#8a5a00;font-size:13px;margin:6px 0}
.prompt{background:#eef3f9;border-left:4px solid #2b88d8;padding:10px 12px;margin:8px 0;white-space:pre-wrap;font-size:14.5px}
button{background:#0078d4;color:#fff;border:0;border-radius:6px;padding:5px 12px;cursor:pointer;font-size:13px}
button.done{background:#107c10}.say{font-style:italic;color:#334;margin-top:6px}
ul{margin:6px 0 0 18px;padding:0;font-size:13.5px}li{margin:2px 0}
.k{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#667;margin-top:8px}
"""

JS = """
function cp(btn,id){var t=document.getElementById(id).innerText;navigator.clipboard.writeText(t).then(function(){btn.textContent='Copied';btn.className='done';setTimeout(function(){btn.textContent='Copy prompt';btn.className=''},1500)})}
"""


def card(step: dict, key: str) -> str:
    parts = [f'<div class="card"><span class="id">{html.escape(step["id"])}</span><span class="label">{html.escape(step["label"])}</span>']
    if step.get("setup"):
        parts.append(f'<div class="setup">Setup: {html.escape(step["setup"])}</div>')
    if step.get("prompt"):
        parts.append(f'<div class="prompt" id="{key}">{html.escape(step["prompt"])}</div><button onclick="cp(this,\'{key}\')">Copy prompt</button>')
    if step.get("action"):
        parts.append(f'<div class="prompt">{html.escape(step["action"])}</div>')
    if step.get("expect"):
        parts.append('<div class="k">Expect</div><ul>' + "".join(f"<li>{html.escape(e)}</li>" for e in step["expect"]) + "</ul>")
    if step.get("say"):
        parts.append(f'<div class="say">Say: {html.escape(step["say"])}</div>')
    parts.append("</div>")
    return "".join(parts)


def render_acts(acts: list[dict], out: list[str]) -> None:
    for act in acts:
        out.append(f'<h2 class="act">Act {html.escape(act["id"])}: {html.escape(act["name"])} <small>~{act["minutes"]} min, {html.escape(act["where"])}</small></h2>')
        for s in act["steps"]:
            out.append(card(s, "p" + s["id"].replace(".", "_")))


def main() -> None:
    here = Path(__file__).parent
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default=str(here / "prompts.json"))
    ap.add_argument("--out", default=str(here / "prompt-deck.html"))
    args = ap.parse_args()
    data = json.loads(Path(args.src).read_text(encoding="utf-8"))
    out = [f'<!doctype html><meta charset="utf-8"><title>{html.escape(data["title"])}</title><style>{CSS}</style><script>{JS}</script>',
           f'<header><h1>{html.escape(data["title"])}</h1><div class="sub">Click-to-copy prompts, expected results, and talk track</div></header><main>']
    short = data.get("short")
    if short:
        out.append(f'<h1 class="part">{html.escape(short["name"])}</h1>')
        render_acts(short["acts"], out)
        out.append('<h1 class="part">Full version</h1>')
    render_acts(data["acts"], out)
    out.append('<h2 class="act">Optional <small>not yet rehearsed</small></h2>')
    for s in data.get("optional", []):
        out.append(card(s, "p" + s["id"].replace(".", "_")))
    out.append("</main>")
    Path(args.out).write_text("".join(out), encoding="utf-8")
    print(f"wrote {args.out}")


if __name__ == "__main__":
    main()
