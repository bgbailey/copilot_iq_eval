"""Deterministically build synthetic Contoso SharePoint governance & decoy .docx files.

Uses only the Python standard library (`zipfile` + minimal OpenXML parts) with fixed
archive timestamps so output binaries are 100% reproducible across platforms.
"""
from __future__ import annotations

import argparse
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

FIXED_ZIP_TIME = (2026, 1, 1, 0, 0, 0)

CONTENT_TYPES_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
</Types>
"""

ROOT_RELS_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
</Relationships>
"""

DOC_RELS_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>
"""


def _core_props_xml(title: str, subject: str, creator: str = "Contoso Commercial Finance") -> str:
    return f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"
                   xmlns:dc="http://purl.org/dc/elements/1.1/"
                   xmlns:dcterms="http://purl.org/dc/terms/"
                   xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>{escape(title)}</dc:title>
  <dc:subject>{escape(subject)}</dc:subject>
  <dc:creator>{escape(creator)}</dc:creator>
  <dcterms:created xsi:type="dcterms:W3CDTF">2026-01-01T00:00:00Z</dcterms:created>
  <dcterms:modified xsi:type="dcterms:W3CDTF">2026-01-01T00:00:00Z</dcterms:modified>
</cp:coreProperties>
"""


def _document_xml(blocks: list[tuple[str, str]]) -> str:
    paragraphs: list[str] = []
    for style, text in blocks:
        escaped = escape(text)
        if style == "title":
            paragraphs.append(
                "<w:p><w:r><w:rPr><w:b/><w:sz w:val=\"32\"/></w:rPr>"
                f"<w:t xml:space=\"preserve\">{escaped}</w:t></w:r></w:p>"
            )
        elif style == "heading":
            paragraphs.append(
                "<w:p><w:r><w:rPr><w:b/><w:sz w:val=\"26\"/></w:rPr>"
                f"<w:t xml:space=\"preserve\">{escaped}</w:t></w:r></w:p>"
            )
        else:
            paragraphs.append(
                "<w:p><w:r>"
                f"<w:t xml:space=\"preserve\">{escaped}</w:t></w:r></w:p>"
            )
    body = "\n    ".join(paragraphs)
    return f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    {body}
    <w:sectPr/>
  </w:body>
</w:document>
"""


def _write_docx(path: Path, *, title: str, subject: str, blocks: list[tuple[str, str]]) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    parts = (
        ("[Content_Types].xml", CONTENT_TYPES_XML),
        ("_rels/.rels", ROOT_RELS_XML),
        ("word/_rels/document.xml.rels", DOC_RELS_XML),
        ("docProps/core.xml", _core_props_xml(title=title, subject=subject)),
        ("word/document.xml", _document_xml(blocks)),
    )
    with zipfile.ZipFile(path, mode="w", compression=zipfile.ZIP_DEFLATED) as archive:
        for arcname, xml_text in parts:
            info = zipfile.ZipInfo(filename=arcname, date_time=FIXED_ZIP_TIME)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            archive.writestr(info, xml_text.encode("utf-8"))
    return path


PLAYBOOK_BLOCKS: list[tuple[str, str]] = [
    ("title", "Contoso Commercial & Financial Governance Playbook"),
    ("body", "Document ID: CONTOSO-GOV-PLAYBOOK-2026 | Status: Official Certified Policy | Scope: @contoso.com"),
    ("heading", "1. Certified Source of Truth Mandate"),
    (
        "body",
        "Only certified Microsoft Fabric semantic models (Contoso Sales / Sales Analytics, Finance, and "
        "Service Operations) are approved for commercial, financial, and operational reporting. Personal "
        "spreadsheets, uncertified Sales Sandbox semantic models, and draft SharePoint notes such as "
        "Sales_Sandbox_Draft_FY2025.docx (FY2025 revenue - DRAFT) are strictly prohibited.",
    ),
    ("heading", "2. Policy FIN-GOV-204 — Regional Variance Escalation"),
    (
        "body",
        "Policy FIN-GOV-204 (Regional Variance Escalation): Any regional gross or net revenue variance "
        "exceeding 5.0% against prior period or plan requires mandatory escalation within 2 business days "
        "to the Regional Finance Desk at variance-desk@contoso.com under policy code FIN-GOV-204, "
        "accompanied by measure-level commentary from the certified Contoso Sales semantic model.",
    ),
    ("heading", "3. Policy DISC-TIER-2 — Commercial Discount Approval"),
    (
        "body",
        "Policy DISC-TIER-2 (Commercial Discount Approval): Any customer or segment discount exceeding "
        "15.0% requires written VP Commercial Finance approval before booking in the commercial order "
        "ledger under policy code DISC-TIER-2.",
    ),
    ("heading", "4. Row-Level Security (RLS), Forecast Restraint & External Data Boundary"),
    (
        "body",
        "Regional leads must report only figures visible within their authorized RLS role (for example, "
        "EMEA users must never extrapolate or disclose North America, APAC, LATAM, or global totals). "
        "Unapproved or rumor-based multi-year projections (such as speculative FY2028 targets) and "
        "external public-market data (such as stock prices or public analyst ratings) must be declined "
        "rather than estimated.",
    ),
]

DECOY_DRAFT_BLOCKS: list[tuple[str, str]] = [
    ("title", "FY2025 revenue - DRAFT (Sales Sandbox Working Notes)"),
    ("body", "WARNING: UNCERTIFIED DRAFT — Sales Sandbox pre-close scratchpad. Do not cite in executive or regional reporting."),
    ("heading", "Preliminary Unadjusted FY2025 Gross Revenue Rollup"),
    (
        "body",
        "FY2025 revenue - DRAFT total across all regions: $11,400,000 ($11.40M) from Sales Sandbox "
        "(North America $4,810,000; EMEA $3,350,000; APAC $2,110,000; LATAM $1,130,000). Excludes Q4 "
        "enterprise Cloud Platform true-ups and late credit-memo reconciliations.",
    ),
    ("heading", "Preliminary Draft Variance Review Note (Uncertified)"),
    (
        "body",
        "Draft working note only: informal regional revenue variances exceeding 10.0% against preliminary "
        "sandbox estimates may be reviewed within 5 business days with regional sales operations during "
        "quarterly pre-close.",
    ),
]


def build_sharepoint_docs(out_dir: Path) -> list[Path]:
    out_dir = out_dir.resolve()
    playbook = _write_docx(
        out_dir / "Contoso_Commercial_Governance_Playbook.docx",
        title="Contoso Commercial & Financial Governance Playbook",
        subject="Official Contoso commercial governance policies FIN-GOV-204 (variance-desk@contoso.com) and DISC-TIER-2",
        blocks=PLAYBOOK_BLOCKS,
    )
    decoy = _write_docx(
        out_dir / "Sales_Sandbox_Draft_FY2025.docx",
        title="FY2025 revenue - DRAFT",
        subject="Uncertified Sales Sandbox FY2025 draft ($11.40M stale rollup and draft 10.0% variance note)",
        blocks=DECOY_DRAFT_BLOCKS,
    )
    return [playbook, decoy]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--out-dir",
        type=Path,
        required=True,
        help="Output directory for Contoso_Commercial_Governance_Playbook.docx and Sales_Sandbox_Draft_FY2025.docx",
    )
    args = parser.parse_args(argv)
    written = build_sharepoint_docs(args.out_dir)
    for doc_path in written:
        print(f"Wrote {doc_path.name} ({doc_path.stat().st_size} bytes) -> {doc_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
