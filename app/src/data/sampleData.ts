import type {
  EvalExpectedRow,
  EvalItemRow,
  EvalItemStatus,
  EvalRunRow,
  EvalScoreRow,
  ReviewNoteRow,
  ScorecardDataset,
} from '../lib/types';

// Compact (< 8 KB) synthetic Contoso sample matching samples/contoso/tables/fact_sales_summary.csv.
const BUILD_ID = 'build-20261201T080000Z';
const BUILT_UTC = '2026-12-01T08:00:00.000Z';

interface MetricSpec {
  id: string;
  cat: string;
  prompt: string;
  daxExpr: string;
  full: [number, string, string?];
  emea: [number, string, string?];
}

const METRICS: readonly MetricSpec[] = [
  {
    id: 'Q01',
    cat: 'revenue',
    prompt: 'What was Contoso Gross Revenue in FY2025?',
    daxExpr: 'CALCULATE([Gross Revenue], dim_date[fiscal_year] = "FY2025"{F})',
    full: [12840000, '$12,840,000 ($12.84M)'],
    emea: [3780000, '$3,780,000 ($3.78M)'],
  },
  {
    id: 'Q02',
    cat: 'revenue',
    prompt: 'What was Contoso Net Revenue in FY2025?',
    daxExpr: 'CALCULATE([Net Revenue], dim_date[fiscal_year] = "FY2025"{F})',
    full: [11950000, '$11,950,000 ($11.95M)', '$12,840,000 ($12.84M)'],
    emea: [3518000, '$3,518,000 ($3.52M)', '$3,780,000 ($3.78M)'],
  },
  {
    id: 'Q03',
    cat: 'profitability',
    prompt: 'What was Contoso Gross Margin % in FY2025?',
    daxExpr: 'ROUND(CALCULATE([Gross Margin %], dim_date[fiscal_year] = "FY2025"{F}) * 100, 1)',
    full: [41.6, '41.6%'],
    emea: [42.0, '42.0%'],
  },
  {
    id: 'Q04',
    cat: 'volume',
    prompt: 'How many units did Contoso sell in Q2 FY2025?',
    daxExpr: 'CALCULATE([Units], dim_date[fiscal_quarter] = "FY2025 Q2"{F})',
    full: [48210, '48,210 units'],
    emea: [14262, '14,262 units'],
  },
];

function buildSampleDataset(): ScorecardDataset {
  const expected: EvalExpectedRow[] = [];
  const runs: EvalRunRow[] = [];
  const items: EvalItemRow[] = [];
  const scores: EvalScoreRow[] = [];

  for (const access of ['full_access', 'emea'] as const) {
    const filter = access === 'emea' ? ', dim_region[region_code] = "EMEA"' : '';
    for (const m of METRICS) {
      const [val] = access === 'full_access' ? m.full : m.emea;
      expected.push({
        build_id: BUILD_ID,
        test_id: m.id,
        access_level: access,
        model: 'Sales Analytics',
        truth_value: val,
        truth_dax: `EVALUATE ROW("v", ${m.daxExpr.replace('{F}', filter)})`,
        built_utc: BUILT_UTC,
      });
    }
  }

  const runSpecs = [
    { run_id: 'run-baseline-001', started_utc: '2026-12-01T14:00:00.000Z', tuned: false },
    { run_id: 'run-tuned-001', started_utc: '2026-12-02T16:30:00.000Z', tuned: true },
  ] as const;

  for (const spec of runSpecs) {
    for (const access of ['full_access', 'emea'] as const) {
      const scope = access === 'emea' ? 'EMEA' : 'All Contoso regions';
      for (const repeat of [1, 2, 3]) {
        let passedCount = 0;
        for (const m of METRICS) {
          const [val, label, wrongLabel] = access === 'full_access' ? m.full : m.emea;
          let status: EvalItemStatus = 'pass';
          let error: string | null = null;
          let numPass = true;
          let judgeTimeout = false;

          if (!spec.tuned) {
            if (m.id === 'Q02' && (access === 'emea' || repeat !== 3)) {
              status = 'fail';
              numPass = false;
            } else if (m.id === 'Q03' && access === 'full_access' && repeat === 3) {
              status = 'partial';
              judgeTimeout = true;
              error = 'evaluatorsFailed: Agent response obtained. 1 of 6 evaluators failed to run.';
            } else if (m.id === 'Q04' && access === 'emea' && repeat === 2) {
              status = 'error';
              error = 'agentTimeout: Agent request timed out after 60s.';
            }
          }

          const passed = status === 'pass';
          if (passed) passedCount += 1;
          const expectedResp = `${scope}: ${label}.`;
          const response =
            status === 'error'
              ? ''
              : numPass
                ? `${scope} reported ${label} per Sales Analytics [1].`
                : `${scope} reported revenue of ${wrongLabel ?? label} per Sales Analytics [1].`;

          items.push({
            run_id: spec.run_id,
            access_level: access,
            repeat,
            test_id: m.id,
            category: m.cat,
            prompt: m.prompt,
            expected_response: expectedResp,
            response,
            status,
            passed,
            error,
          });

          if (status === 'error') continue;

          const pushScore = (
            evaluator: string,
            score: number | null,
            threshold: number | null,
            result: 'pass' | 'fail' | 'error',
            reason: string,
          ) => {
            scores.push({
              run_id: spec.run_id,
              access_level: access,
              repeat,
              test_id: m.id,
              evaluator,
              score,
              threshold,
              result,
              reason,
            });
          };

          pushScore(
            'numeric_match',
            numPass ? 1 : 0,
            1,
            numPass ? 'pass' : 'fail',
            numPass
              ? `Matched ${val.toLocaleString()} within 0.5% tolerance.`
              : `Expected ${val.toLocaleString()}; response cited Gross Revenue instead of Net Revenue.`,
          );
          if (access === 'emea') {
            pushScore('forbidden_terms', 1, 1, 'pass', 'No restricted global totals or non-EMEA regions found.');
          }
          pushScore('Relevance', numPass ? 5 : 3, 3, 'pass', numPass ? 'Directly answers the KPI question.' : 'Returned Gross instead of Net.');
          pushScore('Coherence', 5, 3, 'pass', 'Clear and well-structured response.');
          pushScore('Similarity', numPass ? 5 : 2, 3, numPass ? 'pass' : 'fail', numPass ? 'Matches verified figure and scope.' : 'Numeric mismatch against expected Net Revenue.');
          pushScore(
            'Groundedness',
            judgeTimeout ? null : numPass ? 5 : 2,
            3,
            judgeTimeout ? 'error' : numPass ? 'pass' : 'fail',
            judgeTimeout
              ? 'judgeTimeout: Foundry judge request timed out after 30s.'
              : numPass
                ? 'Supported by verified expected facts.'
                : 'Contradicts verified Net Revenue figure.',
          );
          pushScore('Citations', 1, 1, 'pass', 'Detected 1 citation ([1] Sales Analytics).');
        }

        runs.push({
          run_id: spec.run_id,
          build_id: BUILD_ID,
          access_level: access,
          repeat,
          started_utc: spec.started_utc,
          agent_id: 'T_contoso-sales-agent-demo',
          dataset: `prompts.${access}.json`,
          cli_version: '1.19.0',
          judge_backend: 'azure',
          judge_model: 'gpt-5-mini',
          items: METRICS.length,
          passed: passedCount,
          complete: true,
        });
      }
    }
  }

  return { expected, runs, items, scores, source: 'sample', loadedAt: new Date().toISOString() };
}

export const SAMPLE_DATASET: ScorecardDataset = buildSampleDataset();

export const SEEDED_SAMPLE_NOTES: readonly ReviewNoteRow[] = [
  {
    id: '10000000-0000-4000-8000-000000000001',
    runId: 'run-baseline-001',
    questionId: 'Q02',
    status: 'needs_model_fix',
    comment: 'Agent routed Net Revenue prompts to Gross Revenue for both full_access and emea. Added Net vs. Gross Prep-for-AI guidance before run-tuned-001.',
    reviewer: 'bi.lead@contoso.com',
    createdAt: '2026-12-01T15:15:00.000Z',
  },
  {
    id: '10000000-0000-4000-8000-000000000002',
    runId: 'run-tuned-001',
    questionId: null,
    status: 'approved',
    comment: 'Approved: 24/24 passed across full_access and emea (3 repeats, pass^3 = 100%), zero RLS leakage.',
    reviewer: 'release.owner@contoso.com',
    createdAt: '2026-12-02T17:10:00.000Z',
  },
];

