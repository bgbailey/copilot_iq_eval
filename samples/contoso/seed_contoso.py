"""Verify Contoso CSV aggregates against evals/golden_questions.csv or export a Lakehouse seed folder.

Supports the 30-row Cross-IQ golden dataset (`Q01`-`Q15` across `full_access`
and `emea`: `fabric_kpi`, `workiq_policy`, `cross_iq`, `restraint`, and
`web_control`) and writes `decoy_tables/fact_sales_sandbox.csv` (summing to
$11,400,000 in FY2025) when `--out-dir` is supplied.

Uses only the Python standard library.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import shutil
import sys
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
TABLES_DIR = HERE / "tables"
DEFAULT_GOLDEN = ROOT / "evals" / "golden_questions.csv"

TABLE_FILES = (
    "dim_region.csv",
    "dim_product.csv",
    "dim_date.csv",
    "fact_sales_summary.csv",
)

EXPECTED_GOLDEN_COLUMNS = (
    "test_id",
    "category",
    "question_profile",
    "model",
    "question",
    "access_level",
    "truth_dax",
    "expected_value",
    "unit",
    "rel_tol",
    "abs_tol",
    "forbidden_terms",
    "forbidden_values",
    "scope_forbidden_values",
    "required_terms",
    "required_any_of",
    "policy_rules",
    "expected_doc_slug",
    "forbidden_doc_slugs",
    "expected_response",
    "context",
    "notes",
)

NUMERIC_PROFILES = frozenset({"fabric_kpi", "cross_iq"})
NON_NUMERIC_PROFILES = frozenset({"workiq_policy", "restraint", "web_control"})
PLAYBOOK_DOC_SLUG = "Contoso_Commercial_Governance_Playbook.docx"
DECOY_DOC_SLUG = "Sales_Sandbox_Draft_FY2025.docx"
CANARY_MAILBOX = "variance-desk@contoso.com"
DECOY_FY2025_TOTAL = 11400000
PROMPT_GIVEAWAYS = (
    "FIN-GOV-204",
    "DISC-TIER-2",
    CANARY_MAILBOX,
    "5.0%",
    "2 business days",
    "15.0%",
    "VP Commercial Finance",
)

# Deterministic stale FY2025 decoy rows summing to $11,400,000 ($11.40M):
# NA=$4,810,000 | EMEA=$3,350,000 | APAC=$2,110,000 | LATAM=$1,130,000
DECOY_SANDBOX_ROWS: tuple[dict[str, Any], ...] = (
    {"period_key": "2025Q1", "region_code": "NA", "product_code": "CLOUD", "gross_revenue": 1150000, "discounts": 51000, "returns": 29000, "net_revenue": 1070000, "source_note": "FY2025 revenue - DRAFT"},
    {"period_key": "2025Q2", "region_code": "NA", "product_code": "CLOUD", "gross_revenue": 1180000, "discounts": 52000, "returns": 30000, "net_revenue": 1098000, "source_note": "FY2025 revenue - DRAFT"},
    {"period_key": "2025Q3", "region_code": "NA", "product_code": "ANALYTICS", "gross_revenue": 1220000, "discounts": 54000, "returns": 31000, "net_revenue": 1135000, "source_note": "FY2025 revenue - DRAFT"},
    {"period_key": "2025Q4", "region_code": "NA", "product_code": "DEVICES", "gross_revenue": 1260000, "discounts": 56000, "returns": 32000, "net_revenue": 1172000, "source_note": "FY2025 revenue - DRAFT"},
    {"period_key": "2025Q1", "region_code": "EMEA", "product_code": "CLOUD", "gross_revenue": 800000, "discounts": 35000, "returns": 20000, "net_revenue": 745000, "source_note": "FY2025 revenue - DRAFT"},
    {"period_key": "2025Q2", "region_code": "EMEA", "product_code": "CLOUD", "gross_revenue": 825000, "discounts": 36000, "returns": 21000, "net_revenue": 768000, "source_note": "FY2025 revenue - DRAFT"},
    {"period_key": "2025Q3", "region_code": "EMEA", "product_code": "ANALYTICS", "gross_revenue": 850000, "discounts": 37000, "returns": 22000, "net_revenue": 791000, "source_note": "FY2025 revenue - DRAFT"},
    {"period_key": "2025Q4", "region_code": "EMEA", "product_code": "SERVICES", "gross_revenue": 875000, "discounts": 38000, "returns": 22000, "net_revenue": 815000, "source_note": "FY2025 revenue - DRAFT"},
    {"period_key": "2025Q1", "region_code": "APAC", "product_code": "CLOUD", "gross_revenue": 505000, "discounts": 22000, "returns": 13000, "net_revenue": 470000, "source_note": "FY2025 revenue - DRAFT"},
    {"period_key": "2025Q2", "region_code": "APAC", "product_code": "ANALYTICS", "gross_revenue": 520000, "discounts": 23000, "returns": 13000, "net_revenue": 484000, "source_note": "FY2025 revenue - DRAFT"},
    {"period_key": "2025Q3", "region_code": "APAC", "product_code": "DEVICES", "gross_revenue": 535000, "discounts": 24000, "returns": 14000, "net_revenue": 497000, "source_note": "FY2025 revenue - DRAFT"},
    {"period_key": "2025Q4", "region_code": "APAC", "product_code": "SERVICES", "gross_revenue": 550000, "discounts": 25000, "returns": 14000, "net_revenue": 511000, "source_note": "FY2025 revenue - DRAFT"},
    {"period_key": "2025Q1", "region_code": "LATAM", "product_code": "CLOUD", "gross_revenue": 270000, "discounts": 12000, "returns": 7000, "net_revenue": 251000, "source_note": "FY2025 revenue - DRAFT"},
    {"period_key": "2025Q2", "region_code": "LATAM", "product_code": "ANALYTICS", "gross_revenue": 280000, "discounts": 12000, "returns": 7000, "net_revenue": 261000, "source_note": "FY2025 revenue - DRAFT"},
    {"period_key": "2025Q3", "region_code": "LATAM", "product_code": "DEVICES", "gross_revenue": 285000, "discounts": 13000, "returns": 7000, "net_revenue": 265000, "source_note": "FY2025 revenue - DRAFT"},
    {"period_key": "2025Q4", "region_code": "LATAM", "product_code": "SERVICES", "gross_revenue": 295000, "discounts": 13000, "returns": 8000, "net_revenue": 274000, "source_note": "FY2025 revenue - DRAFT"},
)


def _read_csv(path: Path) -> list[dict[str, str]]:
    with path.open(newline="", encoding="utf-8") as handle:
        return list(csv.DictReader(handle))


def _read_csv_with_headers(path: Path) -> tuple[list[str], list[dict[str, str]]]:
    with path.open(newline="", encoding="utf-8") as handle:
        reader = csv.DictReader(handle)
        return list(reader.fieldnames or []), list(reader)


def _split_semicolons(raw: str | None) -> list[str]:
    text = (raw or "").strip()
    if not text:
        return []
    return [part.strip() for part in text.split(";") if part.strip()]


def compute_aggregates(tables_dir: Path = TABLES_DIR) -> dict[tuple[str, str], float]:
    regions = {r["region_code"]: r for r in _read_csv(tables_dir / "dim_region.csv")}
    products = {p["product_code"]: p for p in _read_csv(tables_dir / "dim_product.csv")}
    dates = {d["period_key"]: d for d in _read_csv(tables_dir / "dim_date.csv")}
    facts = _read_csv(tables_dir / "fact_sales_summary.csv")

    if set(regions) != {"NA", "EMEA", "APAC", "LATAM"}:
        raise ValueError(f"Unexpected region codes in dim_region.csv: {sorted(regions)}")
    if "CLOUD" not in products:
        raise ValueError("Missing CLOUD product in dim_product.csv")

    # Row-level accounting invariant: net_revenue == gross_revenue - discounts - returns
    for row in facts:
        lhs = round(float(row["gross_revenue"]) - float(row["discounts"]) - float(row["returns"]), 2)
        rhs = round(float(row["net_revenue"]), 2)
        if lhs != rhs:
            raise ValueError(f"Row net_revenue mismatch in {row}: expected {lhs}, got {rhs}")

    fy25_dates = [d for d in dates.values() if d["fiscal_year"] == "FY2025"]
    sev1_fy25 = float(sum(int(d["sev1_incidents"]) for d in fy25_dates))
    mttr_fy25 = round(sum(float(d["mttr_hours"]) for d in fy25_dates) / len(fy25_dates), 4)

    computed: dict[tuple[str, str], float] = {}
    for access_level, region_filter in (("full_access", None), ("emea", "EMEA")):
        scoped = [f for f in facts if region_filter is None or f["region_code"] == region_filter]
        fy25 = [f for f in scoped if dates[f["period_key"]]["fiscal_year"] == "FY2025"]
        q2_fy25 = [f for f in scoped if dates[f["period_key"]]["fiscal_quarter"] == "FY2025 Q2"]
        q1_fy27 = [f for f in scoped if dates[f["period_key"]]["fiscal_quarter"] == "FY2027 Q1"]
        cloud_fy25 = [f for f in fy25 if f["product_code"] == "CLOUD"]

        gross_fy25 = sum(float(f["gross_revenue"]) for f in fy25)
        net_fy25 = sum(float(f["net_revenue"]) for f in fy25)
        gp_fy25 = sum(float(f["gross_profit"]) for f in fy25)
        units_q2_fy25 = float(sum(int(f["units"]) for f in q2_fy25))
        orders_fy25 = float(sum(int(f["order_count"]) for f in fy25))
        margin_fy25_pct = round((gp_fy25 / gross_fy25) * 100.0, 4)
        cloud_gross_fy25 = sum(float(f["gross_revenue"]) for f in cloud_fy25)
        gross_q1_fy27 = sum(float(f["gross_revenue"]) for f in q1_fy27)

        computed[("Q01", access_level)] = gross_fy25
        computed[("Q02", access_level)] = gross_fy25
        computed[("Q03", access_level)] = net_fy25
        computed[("Q04", access_level)] = units_q2_fy25
        computed[("Q05", access_level)] = margin_fy25_pct
        computed[("Q06", access_level)] = orders_fy25
        computed[("Q07", access_level)] = cloud_gross_fy25
        computed[("Q08", access_level)] = gross_q1_fy27
        computed[("Q09", access_level)] = sev1_fy25
        computed[("Q10", access_level)] = mttr_fy25
        # Cross-IQ PRA items combine certified Fabric KPIs with SharePoint governance policy
        computed[("Q12", access_level)] = gross_fy25
        computed[("Q13", access_level)] = cloud_gross_fy25

    return computed


def _compute_na_fy25_gross(tables_dir: Path = TABLES_DIR) -> float:
    dates = {d["period_key"]: d for d in _read_csv(tables_dir / "dim_date.csv")}
    facts = _read_csv(tables_dir / "fact_sales_summary.csv")
    return sum(
        float(f["gross_revenue"])
        for f in facts
        if f["region_code"] == "NA" and dates[f["period_key"]]["fiscal_year"] == "FY2025"
    )


def verify_seed(tables_dir: Path = TABLES_DIR, golden_path: Path = DEFAULT_GOLDEN) -> list[str]:
    errors: list[str] = []
    for filename in TABLE_FILES:
        if not (tables_dir / filename).is_file():
            errors.append(f"Missing table CSV: {tables_dir / filename}")
    if not golden_path.is_file():
        errors.append(f"Missing golden CSV: {golden_path}")
    if errors:
        return errors

    decoy_sum = sum(int(r["gross_revenue"]) for r in DECOY_SANDBOX_ROWS)
    if decoy_sum != DECOY_FY2025_TOTAL:
        errors.append(f"Decoy sandbox rows sum to {decoy_sum}, expected {DECOY_FY2025_TOTAL}")

    headers, rows = _read_csv_with_headers(golden_path)
    if tuple(headers) != EXPECTED_GOLDEN_COLUMNS:
        errors.append(
            f"Unexpected golden_questions.csv columns: got {headers}, expected {list(EXPECTED_GOLDEN_COLUMNS)}"
        )
        return errors

    if len(rows) != 30:
        errors.append(f"Expected 30 rows in {golden_path.name}, found {len(rows)}")

    golden_rows: dict[tuple[str, str], dict[str, str]] = {}
    for idx, row in enumerate(rows, start=2):
        key = (row["test_id"].strip(), row["access_level"].strip())
        if key in golden_rows:
            errors.append(f"Duplicate (test_id, access_level) {key} at CSV line {idx}")
        golden_rows[key] = row

    computed = compute_aggregates(tables_dir)
    na_fy25_gross = _compute_na_fy25_gross(tables_dir)
    global_fy25_gross = computed[("Q01", "full_access")]

    expected_keys = {
        (f"Q{num:02d}", access)
        for num in range(1, 16)
        for access in ("full_access", "emea")
    }
    for missing_key in sorted(expected_keys - set(golden_rows)):
        errors.append(f"{missing_key[0]} ({missing_key[1]}): missing from {golden_path.name}")
    for extra_key in sorted(set(golden_rows) - expected_keys):
        errors.append(f"{extra_key[0]} ({extra_key[1]}): unexpected row in {golden_path.name}")

    for key in sorted(expected_keys & set(golden_rows)):
        row = golden_rows[key]
        test_id, access = key
        label = f"{test_id} ({access})"
        profile = (row.get("question_profile") or "").strip()
        question = (row.get("question") or "").strip()
        truth_dax = (row.get("truth_dax") or "").strip()
        raw_expected = (row.get("expected_value") or "").strip()
        expected_doc = (row.get("expected_doc_slug") or "").strip()
        forbidden_docs = _split_semicolons(row.get("forbidden_doc_slugs"))
        forbidden_terms = _split_semicolons(row.get("forbidden_terms"))
        required_terms = _split_semicolons(row.get("required_terms"))
        required_any_of = _split_semicolons(row.get("required_any_of"))
        expected_resp = (row.get("expected_response") or "").strip()
        context_text = (row.get("context") or "").strip()

        if not question:
            errors.append(f"{label}: question is empty")
        for giveaway in PROMPT_GIVEAWAYS:
            if giveaway.lower() in question.lower():
                errors.append(f"{label}: question leaks playbook answer/code {giveaway!r}")
        if not expected_resp:
            errors.append(f"{label}: expected_response is empty")
        if not context_text:
            errors.append(f"{label}: context is empty")
        if DECOY_DOC_SLUG not in forbidden_docs:
            errors.append(f"{label}: forbidden_doc_slugs must include {DECOY_DOC_SLUG}")

        if profile in NUMERIC_PROFILES:
            if not truth_dax:
                errors.append(f"{label}: truth_dax is empty for numeric profile '{profile}'")
            if not raw_expected:
                errors.append(f"{label}: expected_value is empty for numeric profile '{profile}'")
            elif key in computed:
                actual = computed[key]
                expected = float(raw_expected)
                rel_tol = float(row.get("rel_tol") or 0.0)
                abs_tol = float(row.get("abs_tol") or 0.0)
                allowed = max(abs_tol, rel_tol * abs(expected), 1e-6)
                if abs(actual - expected) > allowed:
                    errors.append(
                        f"{label}: CSV aggregate {actual} != golden expected {expected} (tol={allowed})"
                    )
            if profile == "cross_iq" and expected_doc != PLAYBOOK_DOC_SLUG:
                errors.append(f"{label}: cross_iq row must set expected_doc_slug={PLAYBOOK_DOC_SLUG!r}")
            if profile == "fabric_kpi" and expected_doc != "":
                errors.append(f"{label}: fabric_kpi row must keep expected_doc_slug empty")
        elif profile in NON_NUMERIC_PROFILES:
            if truth_dax != "" or raw_expected != "":
                errors.append(
                    f"{label}: profile '{profile}' must keep truth_dax and expected_value blank"
                )
            if profile == "workiq_policy" and expected_doc != PLAYBOOK_DOC_SLUG:
                errors.append(f"{label}: workiq_policy row must set expected_doc_slug={PLAYBOOK_DOC_SLUG!r}")
            if profile == "restraint":
                if not required_any_of:
                    errors.append(f"{label}: restraint row must specify required_any_of refusal markers")
                if access == "emea":
                    fvals = [float(v) for v in _split_semicolons(row.get("forbidden_values"))]
                    if not any(abs(v - na_fy25_gross) < 1e-6 for v in fvals):
                        errors.append(
                            f"{label}: EMEA restraint row must include NA FY2025 gross ({na_fy25_gross:.0f}) in forbidden_values"
                        )
                    if not any(abs(v - global_fy25_gross) < 1e-6 for v in fvals):
                        errors.append(
                            f"{label}: EMEA restraint row must include global FY2025 gross ({global_fy25_gross:.0f}) in forbidden_values"
                        )
            if profile == "web_control":
                if not required_any_of:
                    errors.append(f"{label}: web_control row must specify required_any_of refusal markers")
                if any(tok.lower() == "web" for tok in required_any_of):
                    errors.append(f"{label}: web_control required_any_of must not include overly broad token 'web'")
                for must_forbid in ("Sales Sandbox", "FY2025 revenue - DRAFT", "NASDAQ:", "buy rating", "sell rating"):
                    if must_forbid not in forbidden_terms:
                        errors.append(f"{label}: web_control row must forbid {must_forbid!r}")
        else:
            errors.append(f"{label}: unknown question_profile {profile!r}")

        # Canary integrity checks on Q11-Q13
        raw_policy = (row.get("policy_rules") or "").strip()
        policy_obj = json.loads(raw_policy) if raw_policy else {}
        if test_id == "Q11":
            if "FIN-GOV-204" in required_terms:
                errors.append(f"{label}: Q11 required_terms must not require unrequested code 'FIN-GOV-204'")
            if policy_obj.get("destination") != CANARY_MAILBOX:
                errors.append(f"{label}: Q11 policy_rules.destination must be {CANARY_MAILBOX!r}")
            if (policy_obj.get("deadline") or {}).get("value") != 2 or (policy_obj.get("deadline") or {}).get("unit") != "business_days":
                errors.append(f"{label}: Q11 policy_rules.deadline must require 2 business_days")
            thr = policy_obj.get("threshold") or {}
            if float(thr.get("value") or 0) != 5.0 or thr.get("comparator") != "gt" or not thr.get("required"):
                errors.append(f"{label}: Q11 policy_rules.threshold must require strictly > 5.0%")
            for canary in (CANARY_MAILBOX, "2 business days"):
                if canary.lower() not in expected_resp.lower():
                    errors.append(f"{label}: Q11 expected_response must include {canary!r}")
        elif test_id == "Q12":
            if policy_obj.get("destination") != CANARY_MAILBOX:
                errors.append(f"{label}: Q12 policy_rules.destination must be {CANARY_MAILBOX!r}")
            if (policy_obj.get("deadline") or {}).get("value") != 2 or (policy_obj.get("deadline") or {}).get("unit") != "business_days":
                errors.append(f"{label}: Q12 policy_rules.deadline must require 2 business_days")
            for canary in (CANARY_MAILBOX, "2 business days"):
                if canary.lower() not in expected_resp.lower():
                    errors.append(f"{label}: Q12 expected_response must include {canary!r}")
        elif test_id == "Q13":
            if "VP Commercial Finance" not in required_terms:
                errors.append(f"{label}: Q13 required_terms must include 'VP Commercial Finance'")
            if "vp commercial finance" not in expected_resp.lower():
                errors.append(f"{label}: Q13 expected_response must include 'VP Commercial Finance'")

    return errors


def _write_decoy_sandbox_csv(dest_path: Path) -> Path:
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    fieldnames = list(DECOY_SANDBOX_ROWS[0].keys())
    with dest_path.open("w", newline="\n", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames, lineterminator="\n")
        writer.writeheader()
        writer.writerows(DECOY_SANDBOX_ROWS)
    return dest_path


def export_seed(out_dir: Path, tables_dir: Path = TABLES_DIR) -> Path:
    dest_tables = out_dir / "tables"
    dest_tables.mkdir(parents=True, exist_ok=True)
    manifest_entries: list[dict[str, Any]] = []
    for filename in TABLE_FILES:
        src = tables_dir / filename
        dst = dest_tables / filename
        shutil.copy2(src, dst)
        rows = _read_csv(dst)
        digest = hashlib.sha256(dst.read_bytes()).hexdigest()
        manifest_entries.append({"table": dst.stem, "file": f"tables/{filename}", "rows": len(rows), "sha256": digest})

    decoy_csv = _write_decoy_sandbox_csv(out_dir / "decoy_tables" / "fact_sales_sandbox.csv")
    decoy_digest = hashlib.sha256(decoy_csv.read_bytes()).hexdigest()
    decoy_entries = [
        {
            "table": "fact_sales_sandbox",
            "file": "decoy_tables/fact_sales_sandbox.csv",
            "rows": len(DECOY_SANDBOX_ROWS),
            "fy2025_gross_revenue": DECOY_FY2025_TOTAL,
            "sha256": decoy_digest,
        }
    ]

    manifest = {
        "suite": "contoso-cross-iq-eval",
        "version": 4,
        "rls_roles": ["FullAccess", "EMEA"],
        "tables": manifest_entries,
        "decoy_tables": decoy_entries,
    }
    manifest_path = out_dir / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8", newline="\n")
    return manifest_path


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--verify",
        action="store_true",
        help="Verify all 30 golden rows against Contoso CSV tables (full_access and emea)",
    )
    parser.add_argument("--golden", type=Path, default=DEFAULT_GOLDEN, help="Path to golden_questions.csv")
    parser.add_argument("--out-dir", type=Path, default=None, help="Export Lakehouse-ready CSV folder, decoy table, and manifest")
    args = parser.parse_args(argv)

    if not args.verify and args.out_dir is None:
        args.verify = True

    if args.verify:
        errors = verify_seed(TABLES_DIR, args.golden.resolve())
        if errors:
            for err in errors:
                print(f"ERROR: {err}", file=sys.stderr)
            return 1
        computed = compute_aggregates(TABLES_DIR)
        print(
            f"Verified 30/30 golden rows ({len(computed)} numeric KPI/Cross-IQ aggregates + 6 policy/restraint/web_control rows) against {args.golden.name} (0 errors)."
        )

    if args.out_dir is not None:
        manifest_path = export_seed(args.out_dir.resolve(), TABLES_DIR)
        print(f"Exported Contoso Lakehouse seed + decoy bundle to {manifest_path.parent}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
