import type {
  AccessLevelComparison,
  ArtifactAuditSummary,
  EvalItemRow,
  EvalRunRow,
  EvalScoreRow,
  JudgeTierComparison,
  PassPowKMetric,
  QuestionFlip,
  RunComparison,
  RunSummary,
  TierCatchCategory,
  TierTrialRow,
  WilsonInterval,
} from './types';

const Z_95 = 1.959963984540054;

/**
 * Deduplicate trial rows strictly by (run_id, access_level, repeat, test_id).
 * Guarantees quality pass rates, Wilson CIs, pass^k, and exact McNemar p
 * are never inflated by eval_spans or post-run artifact score rows.
 */
export function dedupeTrialItems(items: EvalItemRow[]): EvalItemRow[] {
  const seen = new Map<string, EvalItemRow>();
  for (const item of items) {
    const key = `${item.run_id}::${item.access_level}::${item.repeat}::${item.test_id}`;
    if (!seen.has(key)) {
      seen.set(key, item);
    }
  }
  return [...seen.values()];
}

export function summarizeArtifactAudit(items: EvalItemRow[]): ArtifactAuditSummary {
  const unique = dedupeTrialItems(items);
  let passCount = 0;
  let failCount = 0;
  let unverifiedCount = 0;
  let notApplicableCount = 0;

  for (const item of unique) {
    if (item.artifact_audit_status === 'pass') passCount += 1;
    else if (item.artifact_audit_status === 'fail') failCount += 1;
    else if (item.artifact_audit_status === 'not_applicable') notApplicableCount += 1;
    else unverifiedCount += 1;
  }

  const auditedCount = passCount + failCount;
  return {
    passCount,
    failCount,
    unverifiedCount,
    notApplicableCount,
    auditedCount,
    totalItems: unique.length,
    rate: auditedCount > 0 ? passCount / auditedCount : null,
  };
}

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
  const unique = dedupeTrialItems(items);
  if (unique.length === 0) {
    return { value: null, k: 0, passedAll: 0, totalGroups: 0, blockedReason: 'No items in run.' };
  }

  const groups = new Map<string, EvalItemRow[]>();
  for (const item of unique) {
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
  const uniqueItems = dedupeTrialItems(items);
  const runsById = new Map<string, EvalRunRow[]>();
  for (const row of runs) {
    const list = runsById.get(row.run_id) ?? [];
    list.push(row);
    runsById.set(row.run_id, list);
  }

  const itemsByRun = new Map<string, EvalItemRow[]>();
  for (const item of uniqueItems) {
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
      telemetryMode: first?.telemetry_mode ?? '',
      monitoringStatus: first?.monitoring_status ?? '',
      accessLevels,
      repeats,
      items: totalItems,
      passed: totalPassed,
      wilson: wilsonInterval(totalPassed, totalItems),
      passPowK: passPowK(runItems, complete),
      artifactAudit: summarizeArtifactAudit(runItems),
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
  const uniqueItems = dedupeTrialItems(items);
  const baseRunRows = runs.filter((r) => r.run_id === baselineRunId);
  const candRunRows = runs.filter((r) => r.run_id === candidateRunId);
  const baseItems = uniqueItems.filter((i) => i.run_id === baselineRunId);
  const candItems = uniqueItems.filter((i) => i.run_id === candidateRunId);

  const baselineComplete = baseRunRows.length > 0 && baseRunRows.every((r) => r.complete);
  const candidateComplete = candRunRows.length > 0 && candRunRows.every((r) => r.complete);

  const basePassed = baseItems.filter((i) => i.passed && i.status === 'pass').length;
  const candPassed = candItems.filter((i) => i.passed && i.status === 'pass').length;
  const baselineWilson = wilsonInterval(basePassed, baseItems.length);
  const candidateWilson = wilsonInterval(candPassed, candItems.length);
  const baselineAudit = summarizeArtifactAudit(baseItems);
  const candidateAudit = summarizeArtifactAudit(candItems);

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
      baselineAudit,
      candidateAudit,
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
    const bAuditPass = bList.filter((i) => i.artifact_audit_status === 'pass').length;
    const cAuditPass = cList.filter((i) => i.artifact_audit_status === 'pass').length;
    const direction: QuestionFlip['direction'] =
      cPass > bPass ? 'improved' : cPass < bPass ? 'regressed' : 'unchanged';
    return {
      accessLevel,
      testId,
      category: sample?.category ?? '',
      questionProfile: sample?.question_profile ?? 'fabric_kpi',
      prompt: sample?.prompt ?? '',
      baselinePassed: bPass,
      baselineTotal: bList.length,
      candidatePassed: cPass,
      candidateTotal: cList.length,
      baselineAuditPass: bAuditPass,
      candidateAuditPass: cAuditPass,
      direction,
    };
  });

  return {
    baselineRunId,
    candidateRunId,
    blocked: false,
    blockReason,
    baselineComplete,
    candidateComplete,
    baselineWilson,
    candidateWilson,
    baselineAudit,
    candidateAudit,
    deltaPassRate: candidateWilson.rate - baselineWilson.rate,
    pairedTrials,
    improvedTrials,
    regressedTrials,
    mcnemarP: mcnemarExactP(improvedTrials, regressedTrials),
    byAccessLevel,
    flips,
  };
}

function summarizeFailingReason(
  scores: EvalScoreRow[],
  passed: boolean,
): string {
  const cliScores = scores.filter((s) => s.layer === 'answer_cli');
  const postScores = scores.filter((s) => s.layer === 'artifact_postrun');
  const failingCli = cliScores.find((s) => s.result !== 'pass');
  if (failingCli) {
    return `${failingCli.evaluator}: ${failingCli.reason}`;
  }
  const failingPost = postScores.find((s) => s.result !== 'pass');
  if (!passed && failingPost) {
    return `${failingPost.evaluator}: ${failingPost.reason}`;
  }
  if (passed) {
    const keyPass = cliScores[cliScores.length - 1] ?? postScores[0];
    return keyPass ? `Passed (${cliScores.length} CLI checks)` : 'Passed';
  }
  return 'Failed';
}

export function compareJudgeTiers(
  tier1RunId: string,
  tier2RunId: string,
  tier3RunId: string,
  runs: EvalRunRow[],
  items: EvalItemRow[],
  scores: EvalScoreRow[],
): JudgeTierComparison | null {
  if (!tier1RunId || !tier2RunId || !tier3RunId) return null;
  const uniqueItems = dedupeTrialItems(items);
  const t1Items = uniqueItems.filter((i) => i.run_id === tier1RunId);
  const t2Items = uniqueItems.filter((i) => i.run_id === tier2RunId);
  const t3Items = uniqueItems.filter((i) => i.run_id === tier3RunId);

  if (t1Items.length === 0 || t2Items.length === 0 || t3Items.length === 0) {
    return null;
  }

  const scoreMap = new Map<string, EvalScoreRow[]>();
  for (const sc of scores) {
    if (sc.run_id !== tier1RunId && sc.run_id !== tier2RunId && sc.run_id !== tier3RunId) continue;
    const k = `${sc.run_id}::${sc.access_level}::${sc.repeat}::${sc.test_id}`;
    const list = scoreMap.get(k) ?? [];
    list.push(sc);
    scoreMap.set(k, list);
  }

  const mapByTrial = (list: EvalItemRow[]) => {
    const m = new Map<string, EvalItemRow>();
    for (const i of list) m.set(`${i.access_level}::${i.repeat}::${i.test_id}`, i);
    return m;
  };

  const m1 = mapByTrial(t1Items);
  const m2 = mapByTrial(t2Items);
  const m3 = mapByTrial(t3Items);

  const sharedKeys = [...m1.keys()].filter((k) => m2.has(k) && m3.has(k)).sort();
  if (sharedKeys.length === 0) return null;

  let frozenCohortVerified = true;
  let tier1Unique = 0;
  let tier2Unique = 0;
  let tier3Unique = 0;

  const rows: TierTrialRow[] = sharedKeys.map((k) => {
    const i1 = m1.get(k)!;
    const i2 = m2.get(k)!;
    const i3 = m3.get(k)!;

    if (i1.response !== i2.response || i2.response !== i3.response) {
      frozenCohortVerified = false;
    }

    const p1 = i1.passed && i1.status === 'pass';
    const p2 = i2.passed && i2.status === 'pass';
    const p3 = i3.passed && i3.status === 'pass';

    let caughtBy: TierCatchCategory = 'mixed';
    if (p1 && p2 && p3) {
      caughtBy = 'all_pass';
    } else if (!p1) {
      caughtBy = 'tier1';
      tier1Unique += 1;
    } else if (p1 && !p2) {
      caughtBy = 'tier2_unique';
      tier2Unique += 1;
    } else if (p1 && p2 && !p3) {
      caughtBy = 'tier3_unique';
      tier3Unique += 1;
    }

    const s1 = scoreMap.get(`${tier1RunId}::${k}`) ?? [];
    const s2 = scoreMap.get(`${tier2RunId}::${k}`) ?? [];
    const s3 = scoreMap.get(`${tier3RunId}::${k}`) ?? [];

    return {
      accessLevel: i3.access_level,
      repeat: i3.repeat,
      testId: i3.test_id,
      category: i3.category,
      questionProfile: i3.question_profile,
      prompt: i3.prompt,
      response: i3.response,
      expectedResponse: i3.expected_response,
      artifactAuditStatus: i3.artifact_audit_status,
      tier1Passed: p1,
      tier2Passed: p2,
      tier3Passed: p3,
      tier1Reason: summarizeFailingReason(s1, p1),
      tier2Reason: summarizeFailingReason(s2, p2),
      tier3Reason: summarizeFailingReason(s3, p3),
      caughtBy,
    };
  });

  rows.sort(
    (a, b) =>
      a.testId.localeCompare(b.testId) ||
      a.accessLevel.localeCompare(b.accessLevel) ||
      a.repeat - b.repeat,
  );

  const metaFor = (runId: string, list: EvalItemRow[], uniqueCatches: number) => {
    const rRow = runs.find((r) => r.run_id === runId);
    const passed = list.filter((i) => i.passed && i.status === 'pass').length;
    const wilson = wilsonInterval(passed, list.length);
    return {
      runId,
      judgeBackend: rRow?.judge_backend || 'code-only',
      judgeModel: rRow?.judge_model || 'deterministic',
      wilson,
      caughtFailures: list.length - passed,
      uniqueCatches,
      artifactAudit: summarizeArtifactAudit(list),
    };
  };

  return {
    available: true,
    frozenCohortVerified,
    pairedCount: rows.length,
    tier1: metaFor(tier1RunId, t1Items, tier1Unique),
    tier2: metaFor(tier2RunId, t2Items, tier2Unique),
    tier3: metaFor(tier3RunId, t3Items, tier3Unique),
    rows,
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

export function fmtMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '—';
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s (${Math.round(ms).toLocaleString()} ms)`;
  return `${Math.round(ms).toLocaleString()} ms`;
}
