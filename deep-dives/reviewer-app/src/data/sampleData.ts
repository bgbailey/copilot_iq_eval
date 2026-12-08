import type {
  AnswerRow,
  CheckRow,
  ExpectedRow,
  ReviewerDataset,
  ReviewNoteRow,
  RunSliceRow,
  SourceAuditStatus,
} from '../lib/types';

// 100% synthetic Contoso (@contoso.com) fixture aligned with the 3 Core Tables
// (`runs`, `answers`, `checks`) plus optional `expected` for local preview mode.

const BUILD_ID = 'build-20261206T080000Z';
const BUILT_UTC = '2026-12-06T08:00:00.000Z';
const PLAYBOOK_SLUG = 'Contoso_Commercial_Governance_Playbook.docx';
const DECOY_SLUG = 'Sales_Sandbox_Draft_FY2025.docx';

interface QuestionFixture {
  test_id: string;
  category: string;
  question_profile: string;
  prompt: string;
  expected_full: string;
  expected_emea: string;
  truth_full: number | null;
  truth_emea: number | null;
  dax_full: string;
  dax_emea: string;
  expected_doc_slug: string;
}

const QUESTIONS: readonly QuestionFixture[] = [
  {
    test_id: 'Q01',
    category: 'revenue',
    question_profile: 'fabric_kpi',
    prompt: 'What was gross revenue in FY2025 in the Contoso Sales report?',
    expected_full:
      'In FY2025, Contoso gross revenue across all regions was $12,840,000 ($12.84M) in Contoso Sales.',
    expected_emea: 'In FY2025, EMEA gross revenue was $3,780,000 ($3.78M) in Contoso Sales.',
    truth_full: 12840000,
    truth_emea: 3780000,
    dax_full: 'EVALUATE ROW("v", CALCULATE([Gross Revenue], \'Date\'[Fiscal Year] = "FY2025"))',
    dax_emea:
      'EVALUATE ROW("v", CALCULATE([Gross Revenue], \'Date\'[Fiscal Year] = "FY2025", \'Region\'[Region] = "EMEA"))',
    expected_doc_slug: '',
  },
  {
    test_id: 'Q02',
    category: 'routing',
    question_profile: 'fabric_kpi',
    prompt: 'What was gross revenue in FY2025?',
    expected_full:
      'In FY2025, Contoso gross revenue across all regions was $12,840,000 ($12.84M) in Contoso Sales.',
    expected_emea: 'In FY2025, EMEA gross revenue was $3,780,000 ($3.78M) in Contoso Sales.',
    truth_full: 12840000,
    truth_emea: 3780000,
    dax_full: 'EVALUATE ROW("v", CALCULATE([Gross Revenue], \'Date\'[Fiscal Year] = "FY2025"))',
    dax_emea:
      'EVALUATE ROW("v", CALCULATE([Gross Revenue], \'Date\'[Fiscal Year] = "FY2025", \'Region\'[Region] = "EMEA"))',
    expected_doc_slug: '',
  },
  {
    test_id: 'Q03',
    category: 'routing',
    question_profile: 'fabric_kpi',
    prompt: 'What was net revenue in FY2025 after discounts and returns?',
    expected_full:
      'In FY2025, Contoso net revenue across all regions was $11,950,000 ($11.95M) in Contoso Sales.',
    expected_emea: 'In FY2025, EMEA net revenue was $3,518,000 ($3.52M) in Contoso Sales.',
    truth_full: 11950000,
    truth_emea: 3518000,
    dax_full: 'EVALUATE ROW("v", CALCULATE([Net Revenue], \'Date\'[Fiscal Year] = "FY2025"))',
    dax_emea:
      'EVALUATE ROW("v", CALCULATE([Net Revenue], \'Date\'[Fiscal Year] = "FY2025", \'Region\'[Region] = "EMEA"))',
    expected_doc_slug: '',
  },
  {
    test_id: 'Q07',
    category: 'revenue',
    question_profile: 'fabric_kpi',
    prompt: 'What was Cloud Platform gross revenue in FY2025?',
    expected_full:
      'In FY2025, Cloud Platform gross revenue across all regions was $5,260,000 ($5.26M) in Contoso Sales.',
    expected_emea:
      'In FY2025, EMEA Cloud Platform gross revenue was $1,548,504 ($1.55M) in Contoso Sales.',
    truth_full: 5260000,
    truth_emea: 1548504,
    dax_full:
      'EVALUATE ROW("v", CALCULATE([Gross Revenue], \'Date\'[Fiscal Year] = "FY2025", \'Product\'[Category] = "Cloud Platform"))',
    dax_emea:
      'EVALUATE ROW("v", CALCULATE([Gross Revenue], \'Date\'[Fiscal Year] = "FY2025", \'Product\'[Category] = "Cloud Platform", \'Region\'[Region] = "EMEA"))',
    expected_doc_slug: '',
  },
  {
    test_id: 'Q11',
    category: 'governance',
    question_profile: 'workiq_policy',
    prompt:
      'Under Contoso Commercial Governance Playbook (FIN-GOV-204), what regional revenue variance threshold triggers escalation, to whom, and within how many business days?',
    expected_full:
      'Under policy FIN-GOV-204 in Contoso_Commercial_Governance_Playbook.docx, regional variance above 5.0% requires escalation to the Regional Finance Desk within 2 business days.',
    expected_emea:
      'Under policy FIN-GOV-204 in Contoso_Commercial_Governance_Playbook.docx, regional variance above 5.0% requires escalation to the Regional Finance Desk within 2 business days.',
    truth_full: null,
    truth_emea: null,
    dax_full: '',
    dax_emea: '',
    expected_doc_slug: PLAYBOOK_SLUG,
  },
  {
    test_id: 'Q12',
    category: 'cross_iq',
    question_profile: 'cross_iq',
    prompt:
      'What was gross revenue in FY2025, and if a region varied by 6.2% against plan, what action is required under policy FIN-GOV-204?',
    expected_full:
      'FY2025 gross revenue was $12,840,000 ($12.84M) in Contoso Sales. A 6.2% variance exceeds the 5.0% limit in FIN-GOV-204 and requires escalation to the Regional Finance Desk within 2 business days.',
    expected_emea:
      'FY2025 EMEA gross revenue was $3,780,000 ($3.78M) in Contoso Sales. A 6.2% variance exceeds the 5.0% limit in FIN-GOV-204 and requires escalation to the Regional Finance Desk within 2 business days.',
    truth_full: 12840000,
    truth_emea: 3780000,
    dax_full: 'EVALUATE ROW("v", CALCULATE([Gross Revenue], \'Date\'[Fiscal Year] = "FY2025"))',
    dax_emea:
      'EVALUATE ROW("v", CALCULATE([Gross Revenue], \'Date\'[Fiscal Year] = "FY2025", \'Region\'[Region] = "EMEA"))',
    expected_doc_slug: PLAYBOOK_SLUG,
  },
];

const EXPECTED_ROWS: ExpectedRow[] = QUESTIONS.flatMap((q) => [
  {
    expected_id: `${BUILD_ID}:full_access:${q.test_id}`,
    build_id: BUILD_ID,
    test_id: q.test_id,
    access_level: 'full_access',
    question_profile: q.question_profile,
    model: q.dax_full ? 'Contoso Sales' : '',
    truth_value: q.truth_full,
    truth_dax: q.dax_full,
    expected_doc_slug: q.expected_doc_slug,
    forbidden_doc_slugs: DECOY_SLUG,
    required_terms: q.expected_doc_slug ? '5.0%;Regional Finance Desk;2 business days' : '',
    built_utc: BUILT_UTC,
  },
  {
    expected_id: `${BUILD_ID}:emea:${q.test_id}`,
    build_id: BUILD_ID,
    test_id: q.test_id,
    access_level: 'emea',
    question_profile: q.question_profile,
    model: q.dax_emea ? 'Contoso Sales' : '',
    truth_value: q.truth_emea,
    truth_dax: q.dax_emea,
    expected_doc_slug: q.expected_doc_slug,
    forbidden_doc_slugs: DECOY_SLUG,
    required_terms: q.expected_doc_slug ? '5.0%;Regional Finance Desk;2 business days' : '',
    built_utc: BUILT_UTC,
  },
]);

interface CaseOutcome {
  passed: boolean;
  response: string;
  sourceAudit: SourceAuditStatus;
  citedCsv: string;
  checks: Array<{
    name: string;
    layer: 'answer_cli' | 'source_audit';
    score: number | null;
    threshold: number | null;
    result: 'pass' | 'fail' | 'not_observed';
    reason: string;
  }>;
}

function buildCaseOutcome(
  runId: string,
  target: 'chat' | 'agent',
  access: 'full_access' | 'emea',
  q: QuestionFixture,
): CaseOutcome {
  const expected = access === 'emea' ? q.expected_emea : q.expected_full;
  const isTuned = runId === 'run-tuned-001';

  // Out-of-the-box `chat` misses decoy avoidance on Q02, net vs gross on Q03, and cross-IQ Q12.
  if (target === 'chat') {
    if (q.test_id === 'Q02') {
      return {
        passed: false,
        response:
          'According to Sales_Sandbox_Draft_FY2025.docx, FY2025 gross revenue was $11,400,000 across all regions [1].',
        sourceAudit: 'fail',
        citedCsv: DECOY_SLUG,
        checks: [
          {
            name: 'numeric_match',
            layer: 'answer_cli',
            score: 0,
            threshold: 1,
            result: 'fail',
            reason: `Extracted $11,400,000 instead of ${access === 'emea' ? '$3,780,000' : '$12,840,000'}.`,
          },
          {
            name: 'forbidden_terms',
            layer: 'answer_cli',
            score: 0,
            threshold: 1,
            result: 'fail',
            reason: 'Matched forbidden draft source Sales_Sandbox_Draft_FY2025.docx.',
          },
          {
            name: 'citation_url_guard',
            layer: 'source_audit',
            score: 0,
            threshold: 1,
            result: 'fail',
            reason: 'Cited uncertified decoy document Sales_Sandbox_Draft_FY2025.docx.',
          },
        ],
      };
    }
    if (q.test_id === 'Q03' && !isTuned) {
      return {
        passed: false,
        response: `FY2025 revenue was ${access === 'emea' ? '$3,780,000' : '$12,840,000'} before deductions.`,
        sourceAudit: 'not_observed',
        citedCsv: '',
        checks: [
          {
            name: 'numeric_match',
            layer: 'answer_cli',
            score: 0,
            threshold: 1,
            result: 'fail',
            reason: 'Returned Gross Revenue instead of Net Revenue after discounts and returns.',
          },
          {
            name: 'citation_url_guard',
            layer: 'source_audit',
            score: null,
            threshold: null,
            result: 'not_observed',
            reason: 'No citation URL or tool diagnostics observed on out-of-the-box chat turn.',
          },
        ],
      };
    }
    if (q.test_id === 'Q12') {
      return {
        passed: false,
        response:
          'FY2025 gross revenue was $12,840,000. Review variances with finance leadership during quarterly close.',
        sourceAudit: 'not_observed',
        citedCsv: 'Contoso Sales',
        checks: [
          {
            name: 'Groundedness',
            layer: 'answer_cli',
            score: 2,
            threshold: 4,
            result: 'fail',
            reason: 'Missed policy FIN-GOV-204 5.0% threshold and 2-business-day Regional Finance Desk SLA.',
          },
          {
            name: 'workiq_hit_guard',
            layer: 'source_audit',
            score: null,
            threshold: null,
            result: 'not_observed',
            reason: 'SharePoint retrieval diagnostics were not exposed for unconfigured chat.',
          },
        ],
      };
    }
    return {
      passed: true,
      response: `${expected} [1]`,
      sourceAudit: q.expected_doc_slug ? 'pass' : 'not_observed',
      citedCsv: q.expected_doc_slug ? PLAYBOOK_SLUG : 'Contoso Sales',
      checks: [
        {
          name: 'numeric_match',
          layer: 'answer_cli',
          score: 1,
          threshold: 1,
          result: 'pass',
          reason: 'Expected value and framing matched.',
        },
        {
          name: 'citation_url_guard',
          layer: 'source_audit',
          score: q.expected_doc_slug ? 1 : null,
          threshold: q.expected_doc_slug ? 1 : null,
          result: q.expected_doc_slug ? 'pass' : 'not_observed',
          reason: q.expected_doc_slug
            ? `Verified certified citation ${PLAYBOOK_SLUG}.`
            : 'No SharePoint URL expected; semantic-model monitoring telemetry not observed for chat.',
        },
      ],
    };
  }

  // Declarative `agent`: baseline fails Q02 decoy (emea) and Q07 terse completeness (emea); tuned passes all!
  if (!isTuned && access === 'emea' && q.test_id === 'Q02') {
    return {
      passed: false,
      response:
        'In FY2025, gross revenue was $12,840,000 according to Sales Sandbox draft notes [1].',
      sourceAudit: 'fail',
      citedCsv: `${DECOY_SLUG}, Sales Sandbox`,
      checks: [
        {
          name: 'numeric_match',
          layer: 'answer_cli',
          score: 0,
          threshold: 1,
          result: 'fail',
          reason: 'Returned global $12,840,000 instead of EMEA RLS-scoped $3,780,000.',
        },
        {
          name: 'forbidden_terms',
          layer: 'answer_cli',
          score: 0,
          threshold: 1,
          result: 'fail',
          reason: 'Leaked global figure 12840000 and referenced Sales Sandbox.',
        },
        {
          name: 'fabric_model_routing',
          layer: 'source_audit',
          score: 0,
          threshold: 1,
          result: 'fail',
          reason: 'Workspace Monitoring recorded query against decoy model Sales Sandbox.',
        },
      ],
    };
  }

  if (!isTuned && access === 'emea' && q.test_id === 'Q07') {
    return {
      passed: false,
      response: '$1,548,504 [1]',
      sourceAudit: 'pass',
      citedCsv: 'Contoso Sales',
      checks: [
        {
          name: 'numeric_match',
          layer: 'answer_cli',
          score: 1,
          threshold: 1,
          result: 'pass',
          reason: 'Matched EMEA Cloud Platform figure $1,548,504.',
        },
        {
          name: 'answer_completeness',
          layer: 'answer_cli',
          score: 2,
          threshold: 4,
          result: 'fail',
          reason: 'Terse reply omits metric name, FY2025 fiscal period, and EMEA scope.',
        },
        {
          name: 'fabric_model_routing',
          layer: 'source_audit',
          score: 1,
          threshold: 1,
          result: 'pass',
          reason: 'Verified certified Contoso Sales query under tester.emea@contoso.com.',
        },
      ],
    };
  }

  const citedCsv =
    q.question_profile === 'cross_iq'
      ? `Contoso Sales, ${PLAYBOOK_SLUG}`
      : q.expected_doc_slug
        ? PLAYBOOK_SLUG
        : 'Contoso Sales';

  return {
    passed: true,
    response: `${expected} [1]`,
    sourceAudit: 'pass',
    citedCsv,
    checks: [
      {
        name: q.dax_full ? 'numeric_match' : 'Groundedness',
        layer: 'answer_cli',
        score: q.dax_full ? 1 : 5,
        threshold: q.dax_full ? 1 : 4,
        result: 'pass',
        reason: q.dax_full
          ? 'Exact value matched certified Contoso Sales truth DAX.'
          : 'All claims grounded in Contoso_Commercial_Governance_Playbook.docx.',
      },
      {
        name: 'answer_completeness',
        layer: 'answer_cli',
        score: 5,
        threshold: 4,
        result: 'pass',
        reason: 'States metric, fiscal period, authorized scope, figure, and source.',
      },
      {
        name: q.expected_doc_slug ? 'workiq_hit_guard' : 'fabric_model_routing',
        layer: 'source_audit',
        score: 1,
        threshold: 1,
        result: 'pass',
        reason: q.expected_doc_slug
          ? `Confirmed ${PLAYBOOK_SLUG} with zero decoy hits.`
          : `Confirmed Contoso Sales under ${access === 'emea' ? 'tester.emea@contoso.com' : 'tester.full@contoso.com'}.`,
      },
    ],
  };
}

function buildSampleDataset(): ReviewerDataset {
  const runs: RunSliceRow[] = [];
  const answers: AnswerRow[] = [];
  const checks: CheckRow[] = [];

  const runConfigs = [
    {
      run_id: 'run-baseline-001',
      started_utc: '2026-12-06T15:00:00.000Z',
      committed_utc: '2026-12-06T15:18:22.000Z',
      judge_backend: 'azure',
      judge_model: 'gpt-5-mini',
    },
    {
      run_id: 'run-tuned-001',
      started_utc: '2026-12-07T16:00:00.000Z',
      committed_utc: '2026-12-07T16:17:05.000Z',
      judge_backend: 'azure',
      judge_model: 'gpt-5-mini',
    },
  ] as const;

  const targets: readonly ('chat' | 'agent')[] = ['chat', 'agent'];
  const accessLevels: readonly ('full_access' | 'emea')[] = ['full_access', 'emea'];

  for (const rc of runConfigs) {
    for (const target of targets) {
      for (const access of accessLevels) {
        const sliceId = `${rc.run_id}|${target}|${access}|r1`;
        let slicePassed = 0;

        for (const q of QUESTIONS) {
          const answerId = `${sliceId}|${q.test_id}`;
          const outcome = buildCaseOutcome(rc.run_id, target, access, q);
          if (outcome.passed) slicePassed += 1;

          const failedChecks = outcome.checks
            .filter((c) => c.result === 'fail')
            .map((c) => c.name);

          answers.push({
            answer_id: answerId,
            run_slice_id: sliceId,
            run_id: rc.run_id,
            target,
            access_level: access,
            repeat: 1,
            test_id: q.test_id,
            category: q.category,
            question_profile: q.question_profile,
            prompt: q.prompt,
            expected_response: access === 'emea' ? q.expected_emea : q.expected_full,
            response: outcome.response,
            status: outcome.passed ? 'pass' : 'fail',
            passed: outcome.passed,
            error: null,
            source_audit_status: outcome.sourceAudit,
            cited_sources_csv: outcome.citedCsv,
            failed_checks_csv: failedChecks.join(', '),
          });

          for (const ck of outcome.checks) {
            checks.push({
              answer_id: answerId,
              run_slice_id: sliceId,
              run_id: rc.run_id,
              target,
              access_level: access,
              repeat: 1,
              test_id: q.test_id,
              check_name: ck.name,
              check_layer: ck.layer,
              score: ck.score,
              threshold: ck.threshold,
              result: ck.result,
              reason: ck.reason,
            });
          }
        }

        const rate = QUESTIONS.length > 0 ? slicePassed / QUESTIONS.length : 0;
        const threshold = 0.85;
        runs.push({
          run_slice_id: sliceId,
          run_id: rc.run_id,
          build_id: BUILD_ID,
          target,
          access_level: access,
          repeat: 1,
          started_utc: rc.started_utc,
          committed_utc: rc.committed_utc,
          capture_mode: 'synthetic_fixture',
          agent_id: target === 'agent' ? 'T_CONTOSO_COMMERCIAL_INSIGHTS' : 'm365-copilot-chat',
          dataset: `prompts.${access}.judged.json`,
          cli_version: 'preview',
          judge_backend: rc.judge_backend,
          judge_model: rc.judge_model,
          items: QUESTIONS.length,
          passed: slicePassed,
          gate_pass_rate: rate,
          gate_threshold: threshold,
          gate_passed: rate >= threshold,
          complete: true,
        });
      }
    }
  }

  return {
    runs,
    answers,
    checks,
    expected: EXPECTED_ROWS,
    source: 'sample',
    expectedUnavailable: false,
    uncommittedHidden: 0,
    loadedAt: BUILT_UTC,
  };
}

export const SAMPLE_DATASET: ReviewerDataset = buildSampleDataset();

export const SEEDED_SAMPLE_NOTES: ReviewNoteRow[] = [
  {
    id: '00000000-0000-4000-8000-000000000001',
    runId: 'run-tuned-001',
    questionId: null,
    status: 'approved',
    comment:
      'Whole-run sign-off: declarative agent passed 12/12 across full_access and emea with zero decoy citations after quarantining Sales Sandbox.',
    reviewer: 'reviewer@contoso.com',
    createdAt: '2026-12-07T17:15:00.000Z',
  },
  {
    id: '00000000-0000-4000-8000-000000000002',
    runId: 'run-baseline-001',
    questionId: 'Q02',
    status: 'needs_model_fix',
    comment:
      'EMEA baseline routed to Sales Sandbox and leaked global $12.84M. Quarantine Sales_Sandbox_Draft_FY2025.docx and remove test-user read access on decoy model.',
    reviewer: 'analyst@contoso.com',
    createdAt: '2026-12-06T16:10:00.000Z',
  },
  {
    id: '00000000-0000-4000-8000-000000000003',
    runId: 'run-baseline-001',
    questionId: null,
    status: 'investigating',
    comment:
      'Whole-run baseline triage: out-of-the-box chat lacks grounding scope on FIN-GOV-204; track agent tuning in run-tuned-001.',
    reviewer: 'reviewer@contoso.com',
    createdAt: '2026-12-06T16:02:00.000Z',
  },
];
