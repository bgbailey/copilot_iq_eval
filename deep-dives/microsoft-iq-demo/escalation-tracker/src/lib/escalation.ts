export const QUARTER = 'FY2027 Q1';

// Copied from the approved FY2027 Q1 Regional Operating Plan (CONTOSO-PLAN-FY27Q1).
// Not row-level secured: every user of this app can read these targets.
export const PLAN: Readonly<Record<string, number>> = {
  Central: 840_000,
  East: 1_200_000,
  International: 675_000,
  West: 1_020_000,
};

// FIN-GOV-204: more than 5% either side of plan needs commentary.
export const THRESHOLD = 0.05;

export type RegionRow = {
  region: string;
  actual: number;
  priorYear: number | null;
  plan: number | null;
  variance: number | null;
  variancePct: number | null;
  escalate: boolean;
};

export function toRegionRow(region: string, actual: number, priorYear: number | null): RegionRow {
  const plan = PLAN[region] ?? null;
  const variance = plan === null ? null : actual - plan;
  const variancePct = plan === null ? null : (actual - plan) / plan;
  const escalate = variancePct !== null && Math.abs(variancePct) > THRESHOLD;
  return { region, actual, priorYear, plan, variance, variancePct, escalate };
}

export const money = (value: number) =>
  value.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

export const signedPct = (value: number) => `${value >= 0 ? '+' : ''}${(value * 100).toFixed(2)}%`;

export const signedMoney = (value: number) => `${value >= 0 ? '+' : '-'}${money(Math.abs(value))}`;
