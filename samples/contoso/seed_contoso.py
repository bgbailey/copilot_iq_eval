"""Verify Contoso CSV aggregates against evals/golden_questions.csv or export a Lakehouse seed folder.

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


def _read_csv(path: Path) -> list[dict[str, str]]:
    with path.open(newline="", encoding="utf-8") as handle:
        return list(csv.DictReader(handle))


def _load_golden_rows(golden_path: Path) -> dict[tuple[str, str], dict[str, str]]:
    rows = _read_csv(golden_path)
    return {(r["test_id"].strip(), r["access_level"].strip()): r for r in rows}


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

    return computed


def verify_seed(tables_dir: Path = TABLES_DIR, golden_path: Path = DEFAULT_GOLDEN) -> list[str]:
    errors: list[str] = []
    for filename in TABLE_FILES:
        if not (tables_dir / filename).is_file():
            errors.append(f"Missing table CSV: {tables_dir / filename}")
    if not golden_path.is_file():
        errors.append(f"Missing golden CSV: {golden_path}")
    if errors:
        return errors

    computed = compute_aggregates(tables_dir)
    golden_rows = _load_golden_rows(golden_path)
    for key, actual in sorted(computed.items()):
        row = golden_rows.get(key)
        if row is None:
            errors.append(f"{key[0]} ({key[1]}): missing from {golden_path}")
            continue
        raw_expected = (row.get("expected_value") or "").strip()
        if not raw_expected:
            errors.append(f"{key[0]} ({key[1]}): expected_value is empty in {golden_path}")
            continue
        expected = float(raw_expected)
        rel_tol = float(row.get("rel_tol") or 0.0)
        abs_tol = float(row.get("abs_tol") or 0.0)
        allowed = max(abs_tol, rel_tol * abs(expected), 1e-6)
        if abs(actual - expected) > allowed:
            errors.append(
                f"{key[0]} ({key[1]}): CSV aggregate {actual} != golden expected {expected} (tol={allowed})"
            )
    extra_keys = sorted(set(golden_rows) - set(computed))
    for key in extra_keys:
        errors.append(f"{key[0]} ({key[1]}): present in {golden_path} but not verified by compute_aggregates()")
    return errors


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
    manifest = {
        "suite": "contoso-work-iq-eval",
        "version": 3,
        "rls_roles": ["FullAccess", "EMEA"],
        "tables": manifest_entries,
    }
    manifest_path = out_dir / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest_path


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--verify",
        action="store_true",
        help="Verify CSV aggregates match evals/golden_questions.csv (full_access and emea)",
    )
    parser.add_argument("--golden", type=Path, default=DEFAULT_GOLDEN, help="Path to golden_questions.csv")
    parser.add_argument("--out-dir", type=Path, default=None, help="Export Lakehouse-ready CSV folder and manifest")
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
            f"Verified {len(computed)} KPI aggregates (full_access + emea) against {args.golden.name} (0 mismatches)."
        )

    if args.out_dir is not None:
        manifest_path = export_seed(args.out_dir.resolve(), TABLES_DIR)
        print(f"Exported Contoso Lakehouse seed bundle to {manifest_path.parent}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
