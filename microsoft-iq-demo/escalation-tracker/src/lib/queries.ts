import { client } from './rayfin';
import { QUARTER } from './escalation';

type Row = Record<string, unknown>;

async function runDax(query: string): Promise<Row[]> {
  const result = await client.connectors.sales.executeQuery({ query });
  if (result.status !== 'success') throw new Error(result.error.message);
  const names = result.table.columns.map((c) => c.name);
  return result.table.rows.map((values) => Object.fromEntries(names.map((name, i) => [name, values[i]])));
}

const daxString = (value: string) => `"${value.replace(/"/g, '""')}"`;
const toNumber = (value: unknown) => (value === null || value === undefined ? null : Number(value));

export async function loadRegions() {
  const rows = await runDax(
    `EVALUATE SUMMARIZECOLUMNS(Region[Region], TREATAS({${daxString(QUARTER)}}, 'Date'[Fiscal Quarter]), "Gross", [Gross Revenue], "PY", [Gross Revenue PY])`,
  );
  return rows.map((row) => ({
    region: String(row['Region[Region]']),
    actual: Number(row['[Gross]']),
    priorYear: toNumber(row['[PY]']),
  }));
}

export async function loadBikeLines(region: string) {
  const rows = await runDax(
    `EVALUATE SUMMARIZECOLUMNS('Product'[Product], TREATAS({${daxString(QUARTER)}}, 'Date'[Fiscal Quarter]), TREATAS({${daxString(region)}}, Region[Region]), TREATAS({"Bikes"}, 'Product'[Category]), "Gross", [Gross Revenue], "PY", [Gross Revenue PY])`,
  );
  // Products are named "<line> <model>", for example "Road 500".
  const lines = new Map<string, { actual: number; priorYear: number }>();
  for (const row of rows) {
    const line = String(row['Product[Product]']).split(' ')[0];
    const total = lines.get(line) ?? { actual: 0, priorYear: 0 };
    total.actual += Number(row['[Gross]'] ?? 0);
    total.priorYear += Number(row['[PY]'] ?? 0);
    lines.set(line, total);
  }
  return [...lines]
    .map(([name, t]) => ({ name, actual: t.actual, priorYear: t.priorYear }))
    .sort((a, b) => a.actual - a.priorYear - (b.actual - b.priorYear));
}

export async function loadCategories(region: string) {
  const rows = await runDax(
    `EVALUATE SUMMARIZECOLUMNS('Product'[Category], TREATAS({${daxString(QUARTER)}}, 'Date'[Fiscal Quarter]), TREATAS({${daxString(region)}}, Region[Region]), "Gross", [Gross Revenue], "PY", [Gross Revenue PY])`,
  );
  return rows
    .map((row) => ({
      name: String(row['Product[Category]']),
      actual: Number(row['[Gross]']),
      priorYear: toNumber(row['[PY]']),
    }))
    .sort((a, b) => a.actual - (a.priorYear ?? a.actual) - (b.actual - (b.priorYear ?? b.actual)));
}
