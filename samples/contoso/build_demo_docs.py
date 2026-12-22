"""Deterministically build the synthetic Work IQ documents used by the Microsoft IQ demo.

The three documents extend the Commercial Governance Playbook story with the context a real
finance and operations team would keep in SharePoint: a quarterly operating plan, a service
reliability standard, and review notes. They deliberately do not repeat the playbook's policy
codes, thresholds or mailbox, so the playbook stays the only source for those canary facts.

Uses only the Python standard library, like build_sharepoint_docs.py.
"""
from __future__ import annotations

import argparse
import sys
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

sys.path.insert(0, str(Path(__file__).parent))
from build_sharepoint_docs import (  # noqa: E402
    CONTENT_TYPES_XML,
    DOC_RELS_XML,
    FIXED_ZIP_TIME,
    ROOT_RELS_XML,
)

Block = tuple  # ("title"|"heading"|"body", text) or ("table", [[cell, ...], ...])


def _core_props_xml(title: str, subject: str, modified: str) -> str:
    return f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"
                   xmlns:dc="http://purl.org/dc/elements/1.1/"
                   xmlns:dcterms="http://purl.org/dc/terms/"
                   xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>{escape(title)}</dc:title>
  <dc:subject>{escape(subject)}</dc:subject>
  <dc:creator>Contoso Commercial Finance</dc:creator>
  <dcterms:created xsi:type="dcterms:W3CDTF">{modified}</dcterms:created>
  <dcterms:modified xsi:type="dcterms:W3CDTF">{modified}</dcterms:modified>
</cp:coreProperties>
"""


def _run(text: str, bold: bool = False, size: int | None = None) -> str:
    props = ""
    if bold or size:
        props = "<w:rPr>" + ("<w:b/>" if bold else "") + (f'<w:sz w:val="{size}"/>' if size else "") + "</w:rPr>"
    return f'<w:r>{props}<w:t xml:space="preserve">{escape(text)}</w:t></w:r>'


def _table_xml(rows: list[list[str]]) -> str:
    border = '<w:{0} w:val="single" w:sz="4" w:space="0" w:color="808080"/>'
    borders = "<w:tblBorders>" + "".join(border.format(s) for s in ("top", "left", "bottom", "right", "insideH", "insideV")) + "</w:tblBorders>"
    out = [f"<w:tbl><w:tblPr><w:tblW w:w=\"0\" w:type=\"auto\"/>{borders}</w:tblPr>"]
    for i, row in enumerate(rows):
        cells = "".join(f"<w:tc><w:p>{_run(cell, bold=(i == 0))}</w:p></w:tc>" for cell in row)
        out.append(f"<w:tr>{cells}</w:tr>")
    out.append("</w:tbl><w:p/>")
    return "".join(out)


def _document_xml(blocks: list[Block]) -> str:
    parts: list[str] = []
    for style, content in blocks:
        if style == "title":
            parts.append(f"<w:p>{_run(content, bold=True, size=32)}</w:p>")
        elif style == "heading":
            parts.append(f"<w:p>{_run(content, bold=True, size=26)}</w:p>")
        elif style == "table":
            parts.append(_table_xml(content))
        else:
            parts.append(f"<w:p>{_run(content)}</w:p>")
    body = "\n    ".join(parts)
    return f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    {body}
    <w:sectPr/>
  </w:body>
</w:document>
"""


def _write_docx(path: Path, *, title: str, subject: str, modified: str, blocks: list[Block]) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    files = (
        ("[Content_Types].xml", CONTENT_TYPES_XML),
        ("_rels/.rels", ROOT_RELS_XML),
        ("word/_rels/document.xml.rels", DOC_RELS_XML),
        ("docProps/core.xml", _core_props_xml(title, subject, modified)),
        ("word/document.xml", _document_xml(blocks)),
    )
    with zipfile.ZipFile(path, mode="w", compression=zipfile.ZIP_DEFLATED) as archive:
        for arcname, xml_text in files:
            info = zipfile.ZipInfo(filename=arcname, date_time=FIXED_ZIP_TIME)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            archive.writestr(info, xml_text.encode("utf-8"))
    return path


OPERATING_PLAN: list[Block] = [
    ("title", "Contoso FY2027 Q1 Regional Operating Plan"),
    ("body", "Document ID: CONTOSO-PLAN-FY27Q1 | Status: Approved Plan | Period: FY2027 Q1 (1 July to 30 September 2026) | Owner: Contoso Commercial Finance"),
    ("heading", "1. Gross revenue plan by region"),
    ("body", "Plan gross revenue for the quarter, measured the same way as the certified Sales Analytics semantic model (before discounts and returns), in US dollars."),
    (
        "table",
        [
            ["Region", "FY2027 Q1 gross revenue plan (USD)", "Plan basis"],
            ["Central", "840,000", "Prior-year Q1 plus 5.8%. Steady dealer demand; no promotion planned."],
            ["East", "1,200,000", "Prior-year Q1 plus 6.4%. Continued run-rate growth."],
            ["International", "675,000", "Prior-year Q1 plus 10.8%. Assumes a 12% recovery in Bikes after the FY2026 distributor stock build-up, led by the Mountain and Touring lines."],
            ["West", "1,020,000", "Prior-year Q1 plus 5.0%. Steady dealer demand."],
            ["Total", "3,735,000", "Prior-year Q1 plus 6.7%."],
        ],
    ),
    ("heading", "2. Operating margin floor"),
    (
        "body",
        "Each region is expected to deliver an operating margin of at least 8.0% in the quarter, measured in the certified Finance semantic model. "
        "A region below the floor is reviewed with Commercial Finance.",
    ),
    ("heading", "3. Variance handling"),
    (
        "body",
        "Variances against this plan that exceed the thresholds in the Contoso Commercial & Financial Governance Playbook follow the escalation process described in that playbook.",
    ),
]

RELIABILITY_STANDARD: list[Block] = [
    ("title", "Contoso Service Reliability Standard"),
    ("body", "Document ID: CONTOSO-OPS-REL | Status: Approved Standard | Owner: Contoso Service Operations | Scope: all regions and services"),
    ("heading", "1. Source of truth"),
    (
        "body",
        "Incident counts are taken from the certified Service Operations semantic model. Severity 1 is the most severe incident level.",
    ),
    ("heading", "2. Policy OPS-REL-101: Regional Sev1 Reliability Review"),
    (
        "body",
        "Policy OPS-REL-101 (Regional Sev1 Reliability Review): Any region that records more than 6 severity 1 incidents in a fiscal quarter "
        "requires a reliability review within 5 business days, coordinated through the Reliability Desk at reliability-desk@contoso.com "
        "under policy code OPS-REL-101, using incident-level detail from the certified Service Operations semantic model.",
    ),
    ("heading", "3. Policy OPS-REL-102: Tier 1 Service Sponsorship"),
    (
        "body",
        "Policy OPS-REL-102 (Tier 1 Service Sponsorship): Any Tier 1 service with more than 5 severity 1 incidents in a fiscal year "
        "requires a named executive sponsor within 10 business days under policy code OPS-REL-102.",
    ),
]

REVIEW_NOTES: list[Block] = [
    ("title", "Contoso FY2027 Q1 Commercial Review: Meeting Notes"),
    ("body", "Meeting date: 14 October 2026 | Attendees: Jordan Ellis (VP Commercial Finance), Elena Rossi (International), Priya Raman (Central), Marcus Cole (East), Dana Whitfield (West)"),
    ("heading", "1. Overall"),
    (
        "body",
        "The quarter landed close to the approved operating plan in total, but the regional spread is wide. Individual regions should be read against their own plan, not the total.",
    ),
    ("heading", "2. Region notes"),
    (
        "body",
        "International: Elena reports that EMEA distributors paused Mountain and Touring reorders to clear stock built up last year. "
        "Road bikes are growing quickly from a small base. The plan assumed a Bikes recovery that did not arrive. Elena will present a Bikes recovery plan by 15 January 2027.",
    ),
    (
        "body",
        "Central: Priya ran a dealer promotion on Mountain, Road and Touring bikes through the whole quarter. Discounts stayed at the standard rate. "
        "She asked to extend the promotion into Q2.",
    ),
    ("body", "East: Marcus reports steady demand and no notable issues."),
    (
        "body",
        "West: Dana noted that Returns Portal instability produced several severity 1 incidents during the quarter and will join any reliability review that applies.",
    ),
    ("heading", "3. Actions"),
    (
        "table",
        [
            ["Owner", "Action", "Due"],
            ["Jordan Ellis", "Compile measure-level commentary for every region outside its plan thresholds", "21 October 2026"],
            ["Elena Rossi", "Present the International Bikes recovery plan", "15 January 2027"],
            ["Dana Whitfield", "Attend the West reliability review if one is triggered", "As scheduled"],
            ["Priya Raman", "Propose terms for extending the Central dealer promotion", "30 October 2026"],
        ],
    ),
]


def build_demo_docs(out_dir: Path) -> list[Path]:
    return [
        _write_docx(out_dir / "Contoso_FY2027_Q1_Regional_Operating_Plan.docx", title="Contoso FY2027 Q1 Regional Operating Plan",
                    subject="Approved FY2027 Q1 gross revenue plan by region and operating margin floor", modified="2026-07-01T00:00:00Z", blocks=OPERATING_PLAN),
        _write_docx(out_dir / "Contoso_Service_Reliability_Standard.docx", title="Contoso Service Reliability Standard",
                    subject="Severity 1 reliability review and Tier 1 sponsorship standards", modified="2026-03-01T00:00:00Z", blocks=RELIABILITY_STANDARD),
        _write_docx(out_dir / "Contoso_FY2027_Q1_Commercial_Review_Notes.docx", title="Contoso FY2027 Q1 Commercial Review Notes",
                    subject="Meeting notes from the FY2027 Q1 commercial review", modified="2026-10-14T00:00:00Z", blocks=REVIEW_NOTES),
    ]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=Path("samples/contoso/demo_docs"), help="Output directory for the demo .docx files")
    args = parser.parse_args()
    for p in build_demo_docs(args.out):
        print(f"wrote {p} ({p.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
