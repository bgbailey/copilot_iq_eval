import type {
  AccessLevelComparison,
  EvalItemRow,
  EvalRunRow,
  PassPowKMetric,
  QuestionFlip,
  RunComparison,
  RunSummary,
  WilsonInterval,
} from './types';

const Z_95 = 1.959963984540054;

export function wilsonInterval(passed: number, total: number, z = Z_95): WilsonInterval {
  if (total <= 0) {
    return { passed: 0, total: 0, rate: 0, low: 0, high: 0 };
  }
  const safePassed = Math.max(0, Math.min(passed, total));
  const p = safePassed / total;
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = (p + z2 / (2 * total)) / denom;
  const half = (z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total)) / denom;
  return {
    passed: safePassed,
    total,
    rate: p,
    low: Math.max(0, center - half),
    high: Math.min(1, center + half),
  };
}

export function passPowK(items: EvalItemRow[], complete: boolean): PassPowKMetric {
  if (!complete) {
    return {
      value: null,
      k: 0,
      passedAll: 0,
      totalGroups: 0,
      blockedReason: 'Run is incomplete; pass^k requires every expected repeat.',
    };
  }
  if (items.length === 0) {
    return { value: null, k: 0, passedAll: 0, totalGroups: 0, blockedReason: 'No items in run.' };
  }

  const groups = new Map<string, EvalItemRow[]>();
  for (const item of items) {
    const key = `${item.access_level}::${item.test_id}`;
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }

  const repeatCounts = [...groups.values()].map((g) => g.length);
  const k = Math.max(...repeatCounts);
  let passedAll = 0;
  for (const group of groups.values()) {
    if (group.length === k && group.every((row) => row.passed && row.status === 'pass')) {
      passedAll += 1;
    }
  }

  return {
    value: groups.size > 0 ? passedAll / groups.size : null,
    k,
    passedAll,
    totalGroups: groups.size,
    blockedReason: null,
  };
}

function logFactorial(n: number): number {
  let acc = 0;
  for (let i = 2; i <= n; i += 1) acc += Math.log(i);
  return acc;
}

/**
 * Exact two-sided McNemar test via Binomial(n = b + c, p = 0.5).
 * b = baseline fail -> candidate pass, c = baseline pass -> candidate fail.
 */
export function mcnemarExactP(b: number, c: number): number {
  const n = b + c;
  if (n <= 0) return 1;
  const k = Math.min(b, c);
  const logHalfN = n * Math.log(0.5);
  const logFactN = logFactorial(n);
  let tail = 0;
  for (let i = 0; i <= k; i += 1) {
    const logProb = logFactN - logFactorial(i) - logFactorial(n - i) + logHalfN;
    tail += Math.exp(logProb);
  }
  return Math.min(1, 2 * tail);
}

export function summarizeRuns(runs: EvalRunRow[], items: EvalItemRow[]): RunSummary[] {
  const runsById = new Map<string, EvalRunRow[]>();
  for (const row of runs) {
    const list = runsById.get(row.run_id) ?? [];
    list.push(row);
    runsById.set(row.run_id, list);
  }

  const itemsByRun = new Map<string, EvalItemRow[]>();
  for (const item of items) {
    const list = itemsByRun.get(item.run_id) ?? [];
    list.push(item);
    itemsByRun.set(item.run_id, list);
  }

  const summaries: RunSummary[] = [];
  for (const [runId, rows] of runsById.entries()) {
    const runItems = itemsByRun.get(runId) ?? [];
    const sortedRows = [...rows].sort((a, b) => a.started_utc.localeCompare(b.started_utc));
    const first = sortedRows[0];
    const accessLevels = [...new Set(rows.map((r) => r.access_level))].sort();
    const repeats = Math.max(1, ...rows.map((r) => r.repeat));
    const complete = rows.length > 0 && rows.every((r) => r.complete);
    const totalItems = runItems.length > 0 ? runItems.length : rows.reduce((s, r) => s + r.items, 0);
    const totalPassed =
      runItems.length > 0
        ? runItems.filter((i) => i.passed && i.status === 'pass').length
        : rows.reduce((s, r) => s + r.passed, 0);

    summaries.push({
      runId,
      buildId: first?.build_id ?? '',
      startedUtc: first?.started_utc ?? '',
      agentId: first?.agent_id ?? '',
      cliVersion: first?.cli_version ?? '',
      judgeBackend: first?.judge_backend ?? '',
      judgeModel: first?.judge_model ?? '',
      accessLevels,
      repeats,
      items: totalItems,
      passed: totalPassed,
      wilson: wilsonInterval(totalPassed, totalItems),
      passPowK: passPowK(runItems, complete),
      complete,
    });
  }

  return summaries.sort((a, b) => b.startedUtc.localeCompare(a.startedUtc));
}

export function compareRuns(
  baselineRunId: string,
  candidateRunId: string,
  runs: EvalRunRow[],
  items: EvalItemRow[],
): RunComparison {
  const baseRunRows = runs.filter((r) => r.run_id === baselineRunId);
  const candRunRows = runs.filter((r) => r.run_id === candidateRunId);
  const baseItems = items.filter((i) => i.run_id === baselineRunId);
  const candItems = items.filter((i) => i.run_id === candidateRunId);

  const baselineComplete = baseRunRows.length > 0 && baseRunRows.every((r) => r.complete);
  const candidateComplete = candRunRows.length > 0 && candRunRows.every((r) => r.complete);

  const basePassed = baseItems.filter((i) => i.passed && i.status === 'pass').length;
  const candPassed = candItems.filter((i) => i.passed && i.status === 'pass').length;
  const baselineWilson = wilsonInterval(basePassed, baseItems.length);
  const candidateWilson = wilsonInterval(candPassed, candItems.length);

  const allAccess = [
    ...new Set([...baseItems.map((i) => i.access_level), ...candItems.map((i) => i.access_level)]),
  ].sort();

  const blocked = !baselineComplete || !candidateComplete || baselineRunId === candidateRunId;
  let blockReason: string | null = null;
  if (baselineRunId === candidateRunId) {
    blockReason = 'Select two distinct runs to compare baseline against candidate.';
  } else if (!baselineComplete && !candidateComplete) {
    blockReason = `Comparison blocked: both ${baselineRunId} and ${candidateRunId} are incomplete.`;
  } else if (!baselineComplete) {
    blockReason = `Comparison blocked: baseline run ${baselineRunId} is incomplete. Complete all repeats before running McNemar.`;
  } else if (!candidateComplete) {
    blockReason = `Comparison blocked: candidate run ${candidateRunId} is incomplete. Complete all repeats before running McNemar.`;
  }

  const byAccessLevel: AccessLevelComparison[] = allAccess.map((accessLevel) => {
    const bList = baseItems.filter((i) => i.access_level === accessLevel);
    const cList = candItems.filter((i) => i.access_level === accessLevel);
    const bW = wilsonInterval(bList.filter((i) => i.passed && i.status === 'pass').length, bList.length);
    const cW = wilsonInterval(cList.filter((i) => i.passed && i.status === 'pass').length, cList.length);
    return {
      accessLevel,
      baseline: bW,
      candidate: cW,
      deltaRate: blocked ? null : cW.rate - bW.rate,
    };
  });

  if (blocked) {
    return {
      baselineRunId,
      candidateRunId,
      blocked: true,
      blockReason,
      baselineComplete,
      candidateComplete,
      baselineWilson,
      candidateWilson,
      deltaPassRate: null,
      pairedTrials: 0,
      improvedTrials: 0,
      regressedTrials: 0,
      mcnemarP: null,
      byAccessLevel,
      flips: [],
    };
  }

  // Pair trials strictly by (access_level, test_id, repeat) — never by prompt text.
  const baseMap = new Map<string, EvalItemRow>();
  for (const item of baseItems) {
    baseMap.set(`${item.access_level}::${item.test_id}::${item.repeat}`, item);
  }

  let pairedTrials = 0;
  let improvedTrials = 0;
  let regressedTrials = 0;
  for (const cand of candItems) {
    const key = `${cand.access_level}::${cand.test_id}::${cand.repeat}`;
    const base = baseMap.get(key);
    if (!base) continue;
    pairedTrials += 1;
    const bOk = base.passed && base.status === 'pass';
    const cOk = cand.passed && cand.status === 'pass';
    if (!bOk && cOk) improvedTrials += 1;
    else if (bOk && !cOk) regressedTrials += 1;
  }

  const questionKeys = [
    ...new Set([
      ...baseItems.map((i) => `${i.access_level}::${i.test_id}`),
      ...candItems.map((i) => `${i.access_level}::${i.test_id}`),
    ]),
  ].sort();

  const flips: QuestionFlip[] = questionKeys.map((qKey) => {
    const [accessLevel, testId] = qKey.split('::');
    const bList = baseItems.filter((i) => i.access_level === accessLevel && i.test_id === testId);
    const cList = candItems.filter((i) => i.access_level === accessLevel && i.test_id === testId);
    const sample = cList[0] ?? bList[0];
    const bPass = bList.filter((i) => i.passed && i.status === 'pass').length;
    const cPass = cList.filter((i) => i.passed && i.status === 'pass').length;
    const direction: QuestionFlip['direction'] =
      cPass > bPass ? 'improved' : cPass < bPass ? 'regressed' : 'unchanged';
    return {
      accessLevel,
      testId,
      category: sample?.category ?? '',
      prompt: sample?.prompt ?? '',
      baselinePassed: bPass,
      baselineTotal: bList.length,
      candidatePassed: cPass,
      candidateTotal: cList.length,
      direction,
    };
  });

  return {
    baselineRunId,
    candidateRunId,
    blocked: false,
    blockReason: null,
    baselineComplete,
    candidateComplete,
    baselineWilson,
    candidateWilson,
    deltaPassRate: candidateWilson.rate - baselineWilson.rate,
    pairedTrials,
    improvedTrials,
    regressedTrials,
    mcnemarP: mcnemarExactP(improvedTrials, regressedTrials),
    byAccessLevel,
    flips,
  };
}

export function fmtPct(rate: number | null, digits = 1): string {
  if (rate === null || !Number.isFinite(rate)) return '—';
  return `${(rate * 100).toFixed(digits)}%`;
}

export function fmtSignedPct(delta: number | null): string {
  if (delta === null || !Number.isFinite(delta)) return '—';
  const sign = delta > 0 ? '+' : '';
  return `${sign}${(delta * 100).toFixed(1)} pp`;
}
