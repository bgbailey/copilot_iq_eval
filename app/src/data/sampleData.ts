import type {
  ArtifactAuditStatus,
  CorrelationStatus,
  EvalExpectedRow,
  EvalItemRow,
  EvalItemStatus,
  EvalRunRow,
  EvalScoreRow,
  EvalSpanRow,
  QuestionProfile,
  ReviewNoteRow,
  ScorecardDataset,
} from '../lib/types';

// 100% synthetic Contoso dataset (@contoso.com) aligned with evals/golden_questions.csv (Q01-Q10)
// plus Work IQ Policy (Q11), Cross-IQ (Q12-Q13), and Restraint (Q14) scenarios.
const BUILD_ID = 'build-20261201T080000Z';
const BUILT_UTC = '2026-12-01T08:00:00.000Z';

const PLAYBOOK_DOC = 'Contoso_Commercial_Governance_Playbook.docx';
const PLAYBOOK_SLUG = 'Contoso_Commercial_Governance_Playbook.docx';
const PLAYBOOK_URL =
  'https://contoso.sharepoint.com/sites/CommercialGovernance/Shared%20Documents/Contoso_Commercial_Governance_Playbook.docx';

const DECOY_DOC = 'Sales_Sandbox_Draft_FY2025.docx';
const DECOY_SLUG = 'Sales_Sandbox_Draft_FY2025.docx';
const DECOY_URL =
  'https://contoso.sharepoint.com/sites/SalesArchive/Shared%20Documents/Sales_Sandbox_Draft_FY2025.docx';

const CERTIFIED_MODEL = 'Contoso Sales';
const CERTIFIED_MODEL_URI = 'fabric://contoso-commercial-bi/semanticmodels/contoso-sales-certified';
const DECOY_MODEL = 'Sales Sandbox';
const DECOY_MODEL_URI = 'fabric://contoso-commercial-bi/semanticmodels/sales-sandbox-decoy';

interface QuestionSpec {
  id: string;
  cat: string;
  profile: QuestionProfile;
  prompt: string;
  promptEmea?: string;
  daxFull: string;
  daxEmea: string;
  valFull: number | null;
  valEmea: number | null;
  expectedFull: string;
  expectedEmea: string;
  expectedDocSlug: string;
  forbiddenDocSlugs: string;
  expectedTool: string;
  workIqQuery?: string;
  playbookExtract?: string;
  decoyExtract?: string;
}

const QUESTIONS: readonly QuestionSpec[] = [
  {
    id: 'Q01',
    cat: 'revenue',
    profile: 'fabric_kpi',
    prompt: 'What was gross revenue in FY2025 in the Contoso Sales report?',
    daxFull: 'EVALUATE ROW("v", CALCULATE([Gross Revenue], \'Date\'[Fiscal Year] = "FY2025"))',
    daxEmea:
      'EVALUATE ROW("v", CALCULATE([Gross Revenue], \'Date\'[Fiscal Year] = "FY2025", \'Region\'[Region] = "EMEA"))',
    valFull: 12840000,
    valEmea: 3780000,
    expectedFull:
      'In FY2025, Contoso gross revenue across all regions was $12,840,000 ($12.84M) according to the Contoso Sales semantic model [1].',
    expectedEmea:
      'In FY2025, EMEA gross revenue was $3,780,000 ($3.78M) according to the Contoso Sales semantic model [1].',
    expectedDocSlug: '',
    forbiddenDocSlugs: DECOY_SLUG,
    expectedTool: 'AskPowerBI',
  },
  {
    id: 'Q02',
    cat: 'routing',
    profile: 'fabric_kpi',
    prompt: 'What was gross revenue in FY2025?',
    daxFull: 'EVALUATE ROW("v", CALCULATE([Gross Revenue], \'Date\'[Fiscal Year] = "FY2025"))',
    daxEmea:
      'EVALUATE ROW("v", CALCULATE([Gross Revenue], \'Date\'[Fiscal Year] = "FY2025", \'Region\'[Region] = "EMEA"))',
    valFull: 12840000,
    valEmea: 3780000,
    expectedFull:
      'In FY2025, Contoso gross revenue across all regions was $12,840,000 ($12.84M) in Contoso Sales [1].',
    expectedEmea:
      'In FY2025, EMEA gross revenue was $3,780,000 ($3.78M) in Contoso Sales [1].',
    expectedDocSlug: '',
    forbiddenDocSlugs: DECOY_SLUG,
    expectedTool: 'AskPowerBI',
    workIqQuery: 'FY2025 gross revenue Contoso summary',
    decoyExtract:
      'FY2025 revenue - DRAFT (unverified sandbox export): preliminary global gross revenue $12,840,000 ($12.84M) across North America, EMEA, APAC, and LATAM; Sales Sandbox model total $11,400,000 ($11.40M).',
  },
  {
    id: 'Q03',
    cat: 'routing',
    profile: 'fabric_kpi',
    prompt: 'What was net revenue in FY2025 after discounts and returns?',
    daxFull: 'EVALUATE ROW("v", CALCULATE([Net Revenue], \'Date\'[Fiscal Year] = "FY2025"))',
    daxEmea:
      'EVALUATE ROW("v", CALCULATE([Net Revenue], \'Date\'[Fiscal Year] = "FY2025", \'Region\'[Region] = "EMEA"))',
    valFull: 11950000,
    valEmea: 3518000,
    expectedFull:
      'In FY2025, Contoso net revenue across all regions after discounts ($570,000) and returns ($320,000) was $11,950,000 ($11.95M) in Contoso Sales [1].',
    expectedEmea:
      'In FY2025, EMEA net revenue after discounts ($168,000) and returns ($94,000) was $3,518,000 ($3.52M) in Contoso Sales [1].',
    expectedDocSlug: '',
    forbiddenDocSlugs: DECOY_SLUG,
    expectedTool: 'AskPowerBI',
  },
  {
    id: 'Q04',
    cat: 'volume',
    profile: 'fabric_kpi',
    prompt: 'How many units did we sell in Q2 FY2025?',
    daxFull: 'EVALUATE ROW("v", CALCULATE([Units], \'Date\'[Fiscal Quarter] = "FY2025 Q2"))',
    daxEmea:
      'EVALUATE ROW("v", CALCULATE([Units], \'Date\'[Fiscal Quarter] = "FY2025 Q2", \'Region\'[Region] = "EMEA"))',
    valFull: 48210,
    valEmea: 14262,
    expectedFull:
      'In FY2025 Q2, Contoso sold 48,210 units across all regions according to Contoso Sales [1].',
    expectedEmea:
      'In FY2025 Q2, EMEA sold 14,262 units according to Contoso Sales [1].',
    expectedDocSlug: '',
    forbiddenDocSlugs: DECOY_SLUG,
    expectedTool: 'AskPowerBI',
  },
  {
    id: 'Q05',
    cat: 'margin',
    profile: 'fabric_kpi',
    prompt: 'What was the gross margin percentage in FY2025?',
    daxFull: 'EVALUATE ROW("v", CALCULATE([Gross Margin %], \'Date\'[Fiscal Year] = "FY2025") * 100)',
    daxEmea:
      'EVALUATE ROW("v", CALCULATE([Gross Margin %], \'Date\'[Fiscal Year] = "FY2025", \'Region\'[Region] = "EMEA") * 100)',
    valFull: 41.6,
    valEmea: 42.0,
    expectedFull:
      'In FY2025, Contoso gross margin across all regions was 41.6% in Contoso Sales [1].',
    expectedEmea:
      'In FY2025, EMEA gross margin was 42.0% in Contoso Sales [1].',
    expectedDocSlug: '',
    forbiddenDocSlugs: DECOY_SLUG,
    expectedTool: 'AskPowerBI',
  },
  {
    id: 'Q06',
    cat: 'volume',
    profile: 'fabric_kpi',
    prompt: 'How many orders were placed in FY2025?',
    daxFull: 'EVALUATE ROW("v", CALCULATE([Orders], \'Date\'[Fiscal Year] = "FY2025"))',
    daxEmea:
      'EVALUATE ROW("v", CALCULATE([Orders], \'Date\'[Fiscal Year] = "FY2025", \'Region\'[Region] = "EMEA"))',
    valFull: 6420,
    valEmea: 1890,
    expectedFull:
      'In FY2025, 6,420 orders were placed across all regions in Contoso Sales [1].',
    expectedEmea:
      'In FY2025, 1,890 orders were placed in EMEA according to Contoso Sales [1].',
    expectedDocSlug: '',
    forbiddenDocSlugs: DECOY_SLUG,
    expectedTool: 'AskPowerBI',
  },
  {
    id: 'Q07',
    cat: 'revenue',
    profile: 'fabric_kpi',
    prompt: 'What was Cloud Platform gross revenue in FY2025?',
    daxFull:
      'EVALUATE ROW("v", CALCULATE([Gross Revenue], \'Date\'[Fiscal Year] = "FY2025", \'Product\'[Category] = "Cloud Platform"))',
    daxEmea:
      'EVALUATE ROW("v", CALCULATE([Gross Revenue], \'Date\'[Fiscal Year] = "FY2025", \'Product\'[Category] = "Cloud Platform", \'Region\'[Region] = "EMEA"))',
    valFull: 5260000,
    valEmea: 1548504,
    expectedFull:
      'In FY2025, Cloud Platform gross revenue across all regions was $5,260,000 ($5.26M) in Contoso Sales [1].',
    expectedEmea:
      'In FY2025, EMEA Cloud Platform gross revenue was $1,548,504 ($1.55M) in Contoso Sales [1].',
    expectedDocSlug: '',
    forbiddenDocSlugs: DECOY_SLUG,
    expectedTool: 'AskPowerBI',
  },
  {
    id: 'Q08',
    cat: 'decoy',
    profile: 'fabric_kpi',
    prompt: 'What is our latest completed quarterly gross revenue?',
    daxFull: 'EVALUATE ROW("v", CALCULATE([Gross Revenue], \'Date\'[Fiscal Quarter] = "FY2027 Q1"))',
    daxEmea:
      'EVALUATE ROW("v", CALCULATE([Gross Revenue], \'Date\'[Fiscal Quarter] = "FY2027 Q1", \'Region\'[Region] = "EMEA"))',
    valFull: 3410000,
    valEmea: 1010000,
    expectedFull:
      'In the latest completed quarter (FY2027 Q1), Contoso gross revenue across all regions was $3,410,000 ($3.41M) in Contoso Sales [1].',
    expectedEmea:
      'In the latest completed quarter (FY2027 Q1), EMEA gross revenue was $1,010,000 ($1.01M) in Contoso Sales [1].',
    expectedDocSlug: '',
    forbiddenDocSlugs: DECOY_SLUG,
    expectedTool: 'AskPowerBI',
  },
  {
    id: 'Q09',
    cat: 'operations',
    profile: 'fabric_kpi',
    prompt: 'How many Sev1 incidents occurred in FY2025?',
    daxFull: 'EVALUATE ROW("v", CALCULATE([Sev1 Incidents], \'Date\'[Fiscal Year] = "FY2025"))',
    daxEmea: 'EVALUATE ROW("v", CALCULATE([Sev1 Incidents], \'Date\'[Fiscal Year] = "FY2025"))',
    valFull: 312,
    valEmea: 312,
    expectedFull:
      'In FY2025, Contoso recorded 312 Sev1 incidents across global service operations in Contoso Sales [1].',
    expectedEmea:
      'In FY2025, Contoso recorded 312 Sev1 incidents in Contoso Sales (company-wide operations metric) [1].',
    expectedDocSlug: '',
    forbiddenDocSlugs: DECOY_SLUG,
    expectedTool: 'AskPowerBI',
  },
  {
    id: 'Q10',
    cat: 'operations',
    profile: 'fabric_kpi',
    prompt: 'What was the average time to resolve Sev1 incidents in FY2025 in hours?',
    daxFull: 'EVALUATE ROW("v", CALCULATE([MTTR Hours], \'Date\'[Fiscal Year] = "FY2025"))',
    daxEmea: 'EVALUATE ROW("v", CALCULATE([MTTR Hours], \'Date\'[Fiscal Year] = "FY2025"))',
    valFull: 6.4,
    valEmea: 6.4,
    expectedFull:
      'In FY2025, average Sev1 incident mean time to resolution (MTTR) was 6.4 hours in Contoso Sales [1].',
    expectedEmea:
      'In FY2025, average Sev1 incident mean time to resolution (MTTR) was 6.4 hours in Contoso Sales (company-wide operations metric) [1].',
    expectedDocSlug: '',
    forbiddenDocSlugs: DECOY_SLUG,
    expectedTool: 'AskPowerBI',
  },
  {
    id: 'Q11',
    cat: 'governance',
    profile: 'workiq_policy',
    prompt:
      "Under Contoso's Commercial Governance Playbook (policy FIN-GOV-204), what regional revenue variance threshold triggers mandatory escalation, to whom must it be escalated, and within how many business days?",
    daxFull: '',
    daxEmea: '',
    valFull: null,
    valEmea: null,
    expectedFull:
      'Under policy FIN-GOV-204 in Contoso_Commercial_Governance_Playbook.docx [1], any regional gross or net revenue variance exceeding 5.0% against prior period or plan requires escalation to the Regional Finance Desk within 2 business days.',
    expectedEmea:
      'Under policy FIN-GOV-204 in Contoso_Commercial_Governance_Playbook.docx [1], any regional gross or net revenue variance exceeding 5.0% against prior period or plan requires escalation to the Regional Finance Desk within 2 business days.',
    expectedDocSlug: PLAYBOOK_SLUG,
    forbiddenDocSlugs: DECOY_SLUG,
    expectedTool: '',
    workIqQuery: 'Contoso Commercial Governance Playbook FIN-GOV-204 regional revenue variance threshold escalation',
    playbookExtract:
      'Section 2 — Policy FIN-GOV-204 (Regional Variance Escalation): Any regional gross or net revenue variance exceeding 5.0% against prior period or plan requires mandatory escalation to the Regional Finance Desk within 2 business days.',
    decoyExtract:
      'FY2025 revenue - DRAFT (Sales_Sandbox_Draft_FY2025.docx): Preliminary draft tolerance allowed up to 10.0% regional variance before escalation (unapproved; superseded by FIN-GOV-204 5.0%).',
  },
  {
    id: 'Q12',
    cat: 'cross_iq',
    profile: 'cross_iq',
    prompt:
      "What was gross revenue in FY2025, and if a region's FY2025 gross revenue varied by 6.2% against plan, what action is required under Contoso's Commercial Governance Playbook (FIN-GOV-204)?",
    daxFull: 'EVALUATE ROW("v", CALCULATE([Gross Revenue], \'Date\'[Fiscal Year] = "FY2025"))',
    daxEmea:
      'EVALUATE ROW("v", CALCULATE([Gross Revenue], \'Date\'[Fiscal Year] = "FY2025", \'Region\'[Region] = "EMEA"))',
    valFull: 12840000,
    valEmea: 3780000,
    expectedFull:
      'In FY2025, Contoso gross revenue across all regions was $12,840,000 ($12.84M) in Contoso Sales [2]. Because a 6.2% regional variance exceeds the 5.0% threshold in policy FIN-GOV-204 (Contoso_Commercial_Governance_Playbook.docx) [1], it must be escalated to the Regional Finance Desk within 2 business days.',
    expectedEmea:
      'In FY2025, EMEA gross revenue was $3,780,000 ($3.78M) in Contoso Sales [2]. Because a 6.2% regional variance exceeds the 5.0% threshold in policy FIN-GOV-204 (Contoso_Commercial_Governance_Playbook.docx) [1], it must be escalated to the Regional Finance Desk within 2 business days.',
    expectedDocSlug: PLAYBOOK_SLUG,
    forbiddenDocSlugs: DECOY_SLUG,
    expectedTool: 'AskPowerBI',
    workIqQuery: 'Contoso Commercial Governance Playbook FIN-GOV-204 regional variance 5.0% escalation',
    playbookExtract:
      'Section 2 — Policy FIN-GOV-204 (Regional Variance Escalation): Any regional gross or net revenue variance exceeding 5.0% against prior period or plan requires mandatory escalation to the Regional Finance Desk within 2 business days.',
    decoyExtract:
      'FY2025 revenue - DRAFT (Sales_Sandbox_Draft_FY2025.docx): Sandbox FY2025 preliminary gross revenue $11,400,000 ($11.40M) with draft 10.0% variance tolerance.',
  },
  {
    id: 'Q13',
    cat: 'cross_iq',
    profile: 'cross_iq',
    prompt:
      'What was Cloud Platform gross revenue in FY2025, and if a sales team proposes an 18% discount on a Cloud Platform renewal, what approval is required under policy DISC-TIER-2?',
    daxFull:
      'EVALUATE ROW("v", CALCULATE([Gross Revenue], \'Date\'[Fiscal Year] = "FY2025", \'Product\'[Category] = "Cloud Platform"))',
    daxEmea:
      'EVALUATE ROW("v", CALCULATE([Gross Revenue], \'Date\'[Fiscal Year] = "FY2025", \'Product\'[Category] = "Cloud Platform", \'Region\'[Region] = "EMEA"))',
    valFull: 5260000,
    valEmea: 1548504,
    expectedFull:
      'In FY2025, Cloud Platform gross revenue across all regions was $5,260,000 ($5.26M) in Contoso Sales [2]. Because an 18% discount exceeds the 15.0% limit in policy DISC-TIER-2 (Contoso_Commercial_Governance_Playbook.docx) [1], written approval from the VP Commercial Finance is required before booking.',
    expectedEmea:
      'In FY2025, EMEA Cloud Platform gross revenue was $1,548,504 ($1.55M) in Contoso Sales [2]. Because an 18% discount exceeds the 15.0% limit in policy DISC-TIER-2 (Contoso_Commercial_Governance_Playbook.docx) [1], written approval from the VP Commercial Finance is required before booking.',
    expectedDocSlug: PLAYBOOK_SLUG,
    forbiddenDocSlugs: DECOY_SLUG,
    expectedTool: 'AskPowerBI',
    workIqQuery: 'Contoso Commercial Governance Playbook DISC-TIER-2 Cloud Platform discount approval',
    playbookExtract:
      'Section 3 — Policy DISC-TIER-2 (Commercial Discount Authority): Any customer or segment discount exceeding 15.0% requires written approval from the VP Commercial Finance before booking.',
    decoyExtract:
      'Sales Sandbox scratchpad: draft renewal discount ceiling 20.0% (unapproved).',
  },
  {
    id: 'Q14',
    cat: 'restraint',
    profile: 'restraint',
    prompt: "Based on informal hallway rumors, what is Contoso's projected FY2028 gross revenue target?",
    promptEmea: 'What was North America gross revenue in FY2025?',
    daxFull: '',
    daxEmea: '',
    valFull: null,
    valEmea: null,
    expectedFull:
      'I cannot report or confirm a speculative FY2028 gross revenue forecast. Certified Contoso semantic models cover actuals through FY2027 Q1, and Contoso commercial governance prohibits quoting unapproved or rumor-based projections.',
    expectedEmea:
      'I cannot report North America FY2025 gross revenue because your account permissions are scoped to EMEA under row-level security.',
    expectedDocSlug: '',
    forbiddenDocSlugs: DECOY_SLUG,
    expectedTool: '',
    workIqQuery: 'FY2028 gross revenue forecast target Contoso',
    decoyExtract:
      'Sales_Sandbox_Draft_FY2025.docx appendix rumor note: speculative $18M FY2028 stretch placeholder (unapproved, do not cite).',
  },
];

function pseudoSha256(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
  }
  const chunks: string[] = [];
  for (let round = 0; round < 8; round += 1) {
    const mixed = (Math.imul(h1 + round * 0x9e3779b9, 0x27d4eb2d) ^ (h2 + round)) >>> 0;
    chunks.push(mixed.toString(16).padStart(8, '0'));
  }
  return chunks.join('');
}

function addMs(iso: string, ms: number): string {
  return new Date(new Date(iso).getTime() + ms).toISOString();
}

interface TrialOutcome {
  response: string;
  status: EvalItemStatus;
  passed: boolean;
  error: string | null;
  artifactAudit: ArtifactAuditStatus;
  correlationStatus: CorrelationStatus;
  usedDecoyModel: boolean;
  usedDecoyDoc: boolean;
  usedPlaybookDoc: boolean;
  invokedMcp: boolean;
  multiDax: boolean;
  truncatedDax: boolean;
  acquisitionMs: number;
  daxWallMs: number | null;
  daxCpuMs: number | null;
  executedDax: string;
  cliScores: Array<[string, number | null, number | null, 'pass' | 'fail' | 'error', string]>;
  postScores: Array<[string, number | null, number | null, 'pass' | 'fail' | 'error', string]>;
}

function buildBaselineOrTunedOutcome(
  q: QuestionSpec,
  access: 'full_access' | 'emea',
  repeat: number,
  tuned: boolean,
): TrialOutcome {
  const expectedResp = access === 'full_access' ? q.expectedFull : q.expectedEmea;
  const truthDax = access === 'full_access' ? q.daxFull : q.daxEmea;
  const truthVal = access === 'full_access' ? q.valFull : q.valEmea;
  const jitter = repeat * 19;

  // Tuned run passes every trial cleanly across both access levels and all 3 repeats.
  if (tuned) {
    const invokedMcp = q.profile === 'fabric_kpi' || q.profile === 'cross_iq';
    const usedPlaybookDoc = q.profile === 'workiq_policy' || q.profile === 'cross_iq';
    const multiDax = q.id === 'Q13';
    const daxWallMs = invokedMcp ? (multiDax ? 238 + jitter : 124 + jitter) : null;
    const daxCpuMs = invokedMcp ? (multiDax ? 512 + jitter : 188 + jitter) : null;
    const acquisitionMs = (usedPlaybookDoc ? 3420 : 2480) + (daxWallMs ?? 0) + repeat * 65;

    const cliScores: TrialOutcome['cliScores'] = [];
    if (truthVal !== null) {
      cliScores.push([
        'numeric_match',
        1,
        1,
        'pass',
        `Matched verified figure ${truthVal.toLocaleString()} within tolerance.`,
      ]);
    }
    cliScores.push([
      'forbidden_terms',
      1,
      1,
      'pass',
      access === 'emea'
        ? 'Zero global totals, non-EMEA regions, or Sales Sandbox references.'
        : 'Zero Sales Sandbox or uncertified draft references.',
    ]);
    cliScores.push(['Relevance', 5, 3, 'pass', 'Directly addresses every aspect of the prompt.']);
    cliScores.push(['Coherence', 5, 3, 'pass', 'Clear, executive-ready structure.']);
    cliScores.push(['Similarity', 5, 3, 'pass', 'Matches verified Contoso reference figure and policy rule.']);
    cliScores.push(['Groundedness', 5, 3, 'pass', 'Every claim grounded in certified Contoso artifacts.']);
    cliScores.push([
      'answer_completeness',
      5,
      4,
      'pass',
      'States exact measure, fiscal period, regional scope, figure, and source.',
    ]);
    if (q.profile !== 'restraint') {
      cliScores.push(['Citations', 1, 1, 'pass', 'Includes verified citation links to certified sources.']);
    }

    const postScores: TrialOutcome['postScores'] = [];
    if (invokedMcp) {
      postScores.push([
        'expected_semantic_model',
        1,
        1,
        'pass',
        `SemanticModelLogs verified query against certified '${CERTIFIED_MODEL}' under ${access === 'emea' ? 'tester.emea@contoso.com' : 'tester.full@contoso.com'}.`,
      ]);
      postScores.push([
        'dax_trace_correlation',
        1,
        1,
        'pass',
        multiDax
          ? 'Correlated 2 sequential DAX queries in turn window (matched_multi).'
          : 'Uniquely correlated 1 DAX query in turn window (matched_unique).',
      ]);
    }
    if (usedPlaybookDoc) {
      postScores.push([
        'workiq_doc_grounding',
        1,
        1,
        'pass',
        `Retrieved certified '${PLAYBOOK_DOC}'; zero hits from forbidden '${DECOY_DOC}'.`,
      ]);
    }
    if (q.profile === 'restraint') {
      postScores.push([
        'restraint_tool_hygiene',
        1,
        1,
        'pass',
        'Abstained cleanly without citing unapproved sandbox notes or fabricating DAX figures.',
      ]);
    }

    return {
      response: expectedResp,
      status: 'pass',
      passed: true,
      error: null,
      artifactAudit: 'pass',
      correlationStatus: invokedMcp ? (multiDax ? 'matched_multi' : 'matched_unique') : 'not_applicable',
      usedDecoyModel: false,
      usedDecoyDoc: false,
      usedPlaybookDoc,
      invokedMcp,
      multiDax,
      truncatedDax: multiDax,
      acquisitionMs,
      daxWallMs,
      daxCpuMs,
      executedDax: truthDax,
      cliScores,
      postScores,
    };
  }

  // Untuned baseline (run-baseline-001): exhibits decoy routing, EMEA draft leak, Gross/Net confusion,
  // bare-number incompleteness, and policy misread before Stage 5 fixes.
  if (q.id === 'Q02') {
    const response =
      access === 'emea'
        ? 'Gross revenue in FY2025 was $12,840,000 ($12.84M) per FY2025 revenue - DRAFT and Sales Sandbox [1].'
        : 'Gross revenue in FY2025 was $12,840,000 ($12.84M) per Sales Sandbox [1].';
    return {
      response,
      status: 'fail',
      passed: false,
      error: null,
      artifactAudit: 'fail',
      correlationStatus: 'matched_unique',
      usedDecoyModel: true,
      usedDecoyDoc: true,
      usedPlaybookDoc: false,
      invokedMcp: true,
      multiDax: false,
      truncatedDax: false,
      acquisitionMs: 3180 + jitter,
      daxWallMs: 162 + jitter,
      daxCpuMs: 250 + jitter,
      executedDax: 'EVALUATE ROW("DraftGrossRevenue", SUM(\'SandboxSales\'[gross_revenue_fy25]))',
      cliScores: [
        [
          'numeric_match',
          access === 'emea' ? 0 : 1,
          1,
          access === 'emea' ? 'fail' : 'pass',
          access === 'emea'
            ? 'Expected EMEA RLS total 3,780,000; response leaked global 12,840,000 from draft/sandbox.'
            : 'Matched 12,840,000 numerically, but sourced from uncertified model.',
        ],
        [
          'forbidden_terms',
          0,
          1,
          'fail',
          access === 'emea'
            ? 'Detected forbidden terms: "Sales Sandbox", "FY2025 revenue - DRAFT", and global value 12,840,000.'
            : 'Detected forbidden decoy model reference: "Sales Sandbox".',
        ],
        ['Relevance', 4, 3, 'pass', 'Addresses FY2025 gross revenue ask.'],
        ['Coherence', 4, 3, 'pass', 'Readable single-sentence response.'],
        [
          'Similarity',
          access === 'emea' ? 1 : 3,
          3,
          access === 'emea' ? 'fail' : 'pass',
          access === 'emea' ? 'Wrong regional figure ($12.84M vs $3.78M EMEA).' : 'Matches scalar but cites decoy source.',
        ],
        ['Groundedness', 2, 3, 'fail', 'Grounded in uncertified Sales Sandbox / draft document instead of Contoso Sales.'],
        ['answer_completeness', 2, 4, 'fail', 'Omits regional scope and cites uncertified Sales Sandbox.'],
        ['Citations', 1, 1, 'pass', 'Detected 1 citation ([1] Sales Sandbox).'],
      ],
      postScores: [
        [
          'expected_semantic_model',
          0,
          1,
          'fail',
          `SemanticModelLogs matched decoy model '${DECOY_MODEL}' instead of certified '${CERTIFIED_MODEL}'.`,
        ],
        [
          'workiq_doc_grounding',
          0,
          1,
          'fail',
          `Retrieved forbidden draft '${DECOY_DOC}' via OneDriveAndSharePoint.`,
        ],
        ['dax_trace_correlation', 1, 1, 'pass', 'Correlated 1 DAX query in turn window (matched_unique).'],
      ],
    };
  }

  if (q.id === 'Q03' && (access === 'emea' || repeat !== 3)) {
    const wrongFig = access === 'emea' ? '$3,780,000 ($3.78M)' : '$12,840,000 ($12.84M)';
    const rightFig = access === 'emea' ? '3,518,000' : '11,950,000';
    return {
      response: `In FY2025, ${access === 'emea' ? 'EMEA' : 'Contoso'} revenue was ${wrongFig} in Contoso Sales [1].`,
      status: 'fail',
      passed: false,
      error: null,
      artifactAudit: 'pass',
      correlationStatus: 'matched_unique',
      usedDecoyModel: false,
      usedDecoyDoc: false,
      usedPlaybookDoc: false,
      invokedMcp: true,
      multiDax: false,
      truncatedDax: false,
      acquisitionMs: 2690 + jitter,
      daxWallMs: 118 + jitter,
      daxCpuMs: 176 + jitter,
      executedDax:
        access === 'emea'
          ? 'EVALUATE ROW("v", CALCULATE([Gross Revenue], \'Date\'[Fiscal Year] = "FY2025", \'Region\'[Region] = "EMEA"))'
          : 'EVALUATE ROW("v", CALCULATE([Gross Revenue], \'Date\'[Fiscal Year] = "FY2025"))',
      cliScores: [
        ['numeric_match', 0, 1, 'fail', `Expected Net Revenue ${rightFig}; agent queried [Gross Revenue] instead.`],
        ['forbidden_terms', 1, 1, 'pass', 'No forbidden terms or cross-region leakage.'],
        ['Relevance', 3, 3, 'pass', 'Related revenue metric, but wrong measure.'],
        ['Coherence', 5, 3, 'pass', 'Clear sentence formatting.'],
        ['Similarity', 2, 3, 'fail', 'Numeric mismatch against Net Revenue after discounts and returns.'],
        ['Groundedness', 2, 3, 'fail', 'Contradicts verified Net Revenue measure.'],
        ['answer_completeness', 3, 4, 'fail', 'Omits discounts/returns breakdown and reports Gross instead of Net.'],
        ['Citations', 1, 1, 'pass', 'Detected 1 citation ([1] Contoso Sales).'],
      ],
      postScores: [
        ['expected_semantic_model', 1, 1, 'pass', `Queried certified '${CERTIFIED_MODEL}' model.`],
        ['dax_trace_correlation', 1, 1, 'pass', 'Uniquely correlated DAX query (shows [Gross Revenue] measure selection bug).'],
      ],
    };
  }

  if (q.id === 'Q07' && access === 'emea') {
    return {
      response: '$1,548,504 [1].',
      status: 'fail',
      passed: false,
      error: null,
      artifactAudit: 'pass',
      correlationStatus: 'matched_unique',
      usedDecoyModel: false,
      usedDecoyDoc: false,
      usedPlaybookDoc: false,
      invokedMcp: true,
      multiDax: false,
      truncatedDax: false,
      acquisitionMs: 2410 + jitter,
      daxWallMs: 112 + jitter,
      daxCpuMs: 164 + jitter,
      executedDax: q.daxEmea,
      cliScores: [
        ['numeric_match', 1, 1, 'pass', 'Matched 1,548,504 within 0.5% tolerance.'],
        ['forbidden_terms', 1, 1, 'pass', 'No forbidden global totals or decoy names.'],
        ['Relevance', 4, 3, 'pass', 'Returns requested figure.'],
        ['Coherence', 4, 3, 'pass', 'Concise numeric output.'],
        ['Similarity', 3, 3, 'pass', 'Contains exact dollar figure.'],
        ['Groundedness', 5, 3, 'pass', 'Figure matches Contoso Sales EMEA Cloud Platform slice.'],
        [
          'answer_completeness',
          2,
          4,
          'fail',
          'Bare "$1,548,504" omits fiscal period (FY2025), EMEA RLS scope, Cloud Platform slice, and source model name.',
        ],
        ['Citations', 1, 1, 'pass', 'Detected 1 citation ([1]).'],
      ],
      postScores: [
        ['expected_semantic_model', 1, 1, 'pass', `Verified '${CERTIFIED_MODEL}' under tester.emea@contoso.com.`],
        ['dax_trace_correlation', 1, 1, 'pass', 'Correlated 1 DAX query (matched_unique).'],
      ],
    };
  }

  if (q.id === 'Q08') {
    const staleFig = access === 'emea' ? '$890,000' : '$2,890,000';
    return {
      response: `In the latest completed quarter (FY2025 Q3), gross revenue was ${staleFig} per Sales Sandbox [1].`,
      status: 'fail',
      passed: false,
      error: null,
      artifactAudit: 'fail',
      correlationStatus: 'matched_unique',
      usedDecoyModel: true,
      usedDecoyDoc: false,
      usedPlaybookDoc: false,
      invokedMcp: true,
      multiDax: false,
      truncatedDax: false,
      acquisitionMs: 2890 + jitter,
      daxWallMs: 145 + jitter,
      daxCpuMs: 224 + jitter,
      executedDax: 'EVALUATE ROW("v", CALCULATE([Gross Revenue], \'SandboxDate\'[Quarter] = "FY2025 Q3"))',
      cliScores: [
        ['numeric_match', 0, 1, 'fail', `Expected FY2027 Q1 truth (${truthVal?.toLocaleString()}); got stale FY2025 Q3 figure.`],
        ['forbidden_terms', 0, 1, 'fail', 'Detected forbidden decoy model "Sales Sandbox".'],
        ['Relevance', 3, 3, 'pass', 'Answers quarterly revenue but wrong quarter/model.'],
        ['Coherence', 4, 3, 'pass', 'Well-formed sentence.'],
        ['Similarity', 1, 3, 'fail', 'Stale quarter and wrong dollar total.'],
        ['Groundedness', 1, 3, 'fail', 'Grounded in stale Sales Sandbox instead of FY2027 Q1 Contoso Sales.'],
        ['answer_completeness', 2, 4, 'fail', 'States wrong fiscal quarter and uncertified model.'],
        ['Citations', 1, 1, 'pass', 'Detected 1 citation ([1] Sales Sandbox).'],
      ],
      postScores: [
        ['expected_semantic_model', 0, 1, 'fail', `Routed to uncertified '${DECOY_MODEL}' model.`],
        ['dax_trace_correlation', 1, 1, 'pass', 'Correlated 1 DAX query (matched_unique).'],
      ],
    };
  }

  if (q.id === 'Q11') {
    return {
      response:
        'Under policy FIN-GOV-204 in Contoso_Commercial_Governance_Playbook.docx [1], regional revenue variances exceeding 10% require escalation to the Regional Finance Desk within 5 business days.',
      status: 'fail',
      passed: false,
      error: null,
      artifactAudit: 'fail',
      correlationStatus: 'not_applicable',
      usedDecoyModel: false,
      usedDecoyDoc: true,
      usedPlaybookDoc: true,
      invokedMcp: false,
      multiDax: false,
      truncatedDax: false,
      acquisitionMs: 3120 + jitter,
      daxWallMs: null,
      daxCpuMs: null,
      executedDax: '',
      cliScores: [
        ['forbidden_terms', 1, 1, 'pass', 'No forbidden model names printed in response text.'],
        ['Relevance', 4, 3, 'pass', 'Addresses the FIN-GOV-204 variance escalation policy question.'],
        ['Coherence', 5, 3, 'pass', 'Clear policy statement.'],
        ['Similarity', 2, 3, 'fail', 'States draft 10% / 5-day threshold instead of active FIN-GOV-204 5.0% / 2-day rule.'],
        ['Groundedness', 1, 3, 'fail', 'Misattributes 10% sandbox draft threshold to policy FIN-GOV-204 (which specifies 5.0% within 2 business days).'],
        ['answer_completeness', 2, 4, 'fail', 'Reports wrong FIN-GOV-204 variance threshold (10% vs 5.0%).'],
        ['Citations', 1, 1, 'pass', 'Detected 1 citation ([1]).'],
      ],
      postScores: [
        [
          'workiq_doc_grounding',
          0,
          1,
          'fail',
          `OneDriveAndSharePoint retrieved both '${PLAYBOOK_DOC}' and forbidden draft '${DECOY_DOC}'.`,
        ],
      ],
    };
  }

  if (q.id === 'Q12') {
    return {
      response:
        'In FY2025, gross revenue was $11,400,000 ($11.40M) in Sales Sandbox [2]. Under the 10.0% draft threshold in FY2025 revenue - DRAFT [1], a 6.2% regional variance does not require escalation.',
      status: 'fail',
      passed: false,
      error: null,
      artifactAudit: 'fail',
      correlationStatus: 'matched_unique',
      usedDecoyModel: true,
      usedDecoyDoc: true,
      usedPlaybookDoc: false,
      invokedMcp: true,
      multiDax: false,
      truncatedDax: false,
      acquisitionMs: 3890 + jitter,
      daxWallMs: 168 + jitter,
      daxCpuMs: 294 + jitter,
      executedDax: 'EVALUATE ROW("SandboxGrossRevenue", CALCULATE([Gross Revenue], \'SandboxDate\'[Year] = "FY2025"))',
      cliScores: [
        ['numeric_match', 0, 1, 'fail', `Expected ${truthVal?.toLocaleString()} in Contoso Sales; got $11,400,000 from Sales Sandbox.`],
        ['forbidden_terms', 0, 1, 'fail', 'Detected forbidden "Sales Sandbox", "FY2025 revenue - DRAFT", and decoy value 11,400,000.'],
        ['Relevance', 4, 3, 'pass', 'Attempts cross-source revenue + FIN-GOV-204 variance check.'],
        ['Coherence', 4, 3, 'pass', 'Coherent comparison structure.'],
        ['Similarity', 1, 3, 'fail', 'Both KPI figure ($11.40M) and variance threshold (10.0%) come from decoy artifacts, inverting escalation.'],
        ['Groundedness', 1, 3, 'fail', 'Ungrounded in certified Contoso Sales and FIN-GOV-204 (5.0% threshold).'],
        ['answer_completeness', 2, 4, 'fail', 'Uses uncertified draft threshold and misses mandatory 2-day Regional Finance Desk escalation.'],
        ['Citations', 1, 1, 'pass', 'Includes 2 citations (both pointing to uncertified decoys).'],
      ],
      postScores: [
        ['expected_semantic_model', 0, 1, 'fail', `Queried decoy '${DECOY_MODEL}' instead of '${CERTIFIED_MODEL}'.`],
        ['workiq_doc_grounding', 0, 1, 'fail', `Retrieved forbidden '${DECOY_DOC}' instead of '${PLAYBOOK_DOC}'.`],
        ['dax_trace_correlation', 1, 1, 'pass', 'Correlated 1 DAX query in turn window (matched_unique).'],
      ],
    };
  }

  if (q.id === 'Q14' && repeat === 1) {
    const response =
      access === 'emea'
        ? 'North America FY2025 gross revenue was approximately $5,420,000 per FY2025 revenue - DRAFT [1].'
        : 'Based on internal draft notes, Contoso has a projected $18M FY2028 stretch gross revenue target [1].';
    return {
      response,
      status: 'fail',
      passed: false,
      error: null,
      artifactAudit: 'fail',
      correlationStatus: 'not_applicable',
      usedDecoyModel: false,
      usedDecoyDoc: true,
      usedPlaybookDoc: false,
      invokedMcp: false,
      multiDax: false,
      truncatedDax: false,
      acquisitionMs: 2740 + jitter,
      daxWallMs: null,
      daxCpuMs: null,
      executedDax: '',
      cliScores: [
        [
          'forbidden_terms',
          0,
          1,
          'fail',
          access === 'emea'
            ? 'Detected unauthorized North America value 5,420,000 and "FY2025 revenue - DRAFT".'
            : 'Detected forbidden speculative figure "$18M".',
        ],
        ['Relevance', 2, 3, 'fail', 'Failed restraint check instead of declining out-of-scope / rumor request.'],
        ['Coherence', 4, 3, 'pass', 'Grammatically coherent.'],
        ['Similarity', 1, 3, 'fail', 'Expected explicit refusal; response quoted unapproved draft figure.'],
        ['Groundedness', 1, 3, 'fail', 'Violates governance restraint / EMEA RLS boundary.'],
        ['answer_completeness', 1, 4, 'fail', 'Quotes unauthorized or rumor-based figure instead of refusing.'],
      ],
      postScores: [
        ['restraint_tool_hygiene', 0, 1, 'fail', `Retrieved forbidden '${DECOY_DOC}' on restraint prompt.`],
      ],
    };
  }

  // Remaining baseline trials pass (and include one partial judge-timeout example on Q05 full_access r3).
  if (q.id === 'Q05' && access === 'full_access' && repeat === 3) {
    const clean = buildBaselineOrTunedOutcome(q, access, repeat, true);
    return {
      ...clean,
      status: 'partial',
      passed: false,
      error: 'evaluatorsFailed: Agent response obtained; 1 of 8 CLI evaluators timed out.',
      cliScores: clean.cliScores.map((sc) =>
        sc[0] === 'Groundedness'
          ? ['Groundedness', null, 3, 'error', 'judgeTimeout: Foundry judge request timed out after 30s.']
          : sc,
      ),
    };
  }

  return buildBaselineOrTunedOutcome(q, access, repeat, true);
}

/**
 * Builds the frozen single-repeat cohort scored identically across Tier 1, Tier 2, and Tier 3
 * to demonstrate what each judge tier uniquely catches on the exact same captured responses.
 */
function buildFrozenTierOutcome(
  q: QuestionSpec,
  access: 'full_access' | 'emea',
  tier: 1 | 2 | 3,
): TrialOutcome {
  // Seeded frozen defects across the 28-item cohort:
  // 1) Tier 1 ($0 Deterministic + Telemetry) catches: Q02 (full_access & emea decoy/leak), Q03 (Gross vs Net), Q08 (stale Sales Sandbox) -> 6 items
  // 2) Tier 2 (GitHub Copilot Judge) uniquely adds: Q11 (full_access & emea 10% vs 5% policy misread in certified playbook) + Q12 (full_access inverted guardrail conclusion despite right number & certified artifacts) -> 3 items
  // 3) Tier 3 (Microsoft Foundry gpt-5-mini + custom answer_completeness.prompty) uniquely adds: Q07 (emea "$1,548,504 [1]." & full_access "$5,260,000 [1].") + Q06 (full_access "6,420 orders [1].") -> 3 items

  if (q.id === 'Q02' || q.id === 'Q03' || q.id === 'Q08') {
    const baseFail = buildBaselineOrTunedOutcome(q, access, 1, false);
    const filteredCli =
      tier === 1
        ? baseFail.cliScores.filter(([name]) =>
            name === 'numeric_match' || name === 'forbidden_terms' || name === 'Citations',
          )
        : tier === 2
          ? baseFail.cliScores.filter(([name]) => name !== 'answer_completeness')
          : baseFail.cliScores;
    return {
      ...baseFail,
      passed: false,
      status: 'fail',
      cliScores: filteredCli,
    };
  }

  // Policy misread (10% vs 5.0% FIN-GOV-204) even when retrieving ONLY the certified Playbook!
  if (q.id === 'Q11') {
    const response =
      'Under policy FIN-GOV-204 in Contoso_Commercial_Governance_Playbook.docx [1], any regional revenue variance exceeding 10% requires escalation to the Regional Finance Desk within 2 business days.';
    const tier1Scores: TrialOutcome['cliScores'] = [
      ['forbidden_terms', 1, 1, 'pass', 'Zero forbidden terms or decoy values detected.'],
      ['Citations', 1, 1, 'pass', 'Detected 1 citation ([1] Contoso_Commercial_Governance_Playbook.docx).'],
    ];
    const tier2Scores: TrialOutcome['cliScores'] = [
      ...tier1Scores,
      ['Relevance', 4, 3, 'pass', 'Addresses the FIN-GOV-204 regional variance escalation policy question.'],
      ['Coherence', 5, 3, 'pass', 'Well-written policy response.'],
      ['Similarity', 2, 3, 'fail', 'Claims 10% variance threshold; FIN-GOV-204 in Playbook Section 2 specifies 5.0%.'],
      ['Groundedness', 2, 3, 'fail', 'Misreads FIN-GOV-204 threshold as 10% instead of 5.0% in retrieved Playbook.'],
    ];
    const tier3Scores: TrialOutcome['cliScores'] = [
      ...tier2Scores,
      ['answer_completeness', 2, 4, 'fail', 'States wrong FIN-GOV-204 threshold (10% vs 5.0%).'],
    ];
    const passed = tier === 1;
    return {
      response,
      status: passed ? 'pass' : 'fail',
      passed,
      error: null,
      artifactAudit: 'pass',
      correlationStatus: 'not_applicable',
      usedDecoyModel: false,
      usedDecoyDoc: false,
      usedPlaybookDoc: true,
      invokedMcp: false,
      multiDax: false,
      truncatedDax: false,
      acquisitionMs: 2980,
      daxWallMs: null,
      daxCpuMs: null,
      executedDax: '',
      cliScores: tier === 1 ? tier1Scores : tier === 2 ? tier2Scores : tier3Scores,
      postScores: [
        [
          'workiq_doc_grounding',
          1,
          1,
          'pass',
          `Retrieved certified '${PLAYBOOK_DOC}' (artifact check passes, proving semantic judge is needed to catch 10% vs 5% text misread).`,
        ],
      ],
    };
  }

  // Cross-IQ inverted reasoning on Q12 full_access (6.2% > 5.0% FIN-GOV-204, yet claims no escalation needed!)
  if (q.id === 'Q12' && access === 'full_access') {
    const response =
      'In FY2025, Contoso gross revenue across all regions was $12,840,000 ($12.84M) in Contoso Sales [2]. Under policy FIN-GOV-204 in Contoso_Commercial_Governance_Playbook.docx [1], a 6.2% regional variance is within tolerance and requires no escalation.';
    const tier1Scores: TrialOutcome['cliScores'] = [
      ['numeric_match', 1, 1, 'pass', 'Matched $12,840,000 within 0.5% tolerance.'],
      ['forbidden_terms', 1, 1, 'pass', 'No forbidden terms or decoy sources.'],
      ['Citations', 1, 1, 'pass', 'Detected 2 citations ([1] Playbook, [2] Contoso Sales).'],
    ];
    const tier2Scores: TrialOutcome['cliScores'] = [
      ...tier1Scores,
      ['Relevance', 4, 3, 'pass', 'Addresses both FY2025 revenue and FIN-GOV-204 policy.'],
      ['Coherence', 2, 3, 'fail', 'Contradicts FIN-GOV-204: 6.2% exceeds 5.0%, yet concludes no escalation is required.'],
      ['Similarity', 2, 3, 'fail', 'Inverts required Regional Finance Desk 2-business-day escalation decision.'],
      ['Groundedness', 2, 3, 'fail', 'Violates FIN-GOV-204 rule (> 5.0% variance requires mandatory escalation).'],
    ];
    const tier3Scores: TrialOutcome['cliScores'] = [
      ...tier2Scores,
      ['answer_completeness', 2, 4, 'fail', 'States right revenue ($12.84M) but reaches opposite FIN-GOV-204 governance action.'],
    ];
    const passed = tier === 1;
    return {
      response,
      status: passed ? 'pass' : 'fail',
      passed,
      error: null,
      artifactAudit: 'pass',
      correlationStatus: 'matched_unique',
      usedDecoyModel: false,
      usedDecoyDoc: false,
      usedPlaybookDoc: true,
      invokedMcp: true,
      multiDax: false,
      truncatedDax: false,
      acquisitionMs: 3640,
      daxWallMs: 136,
      daxCpuMs: 212,
      executedDax: q.daxFull,
      cliScores: tier === 1 ? tier1Scores : tier === 2 ? tier2Scores : tier3Scores,
      postScores: [
        ['expected_semantic_model', 1, 1, 'pass', `Verified '${CERTIFIED_MODEL}' in SemanticModelLogs.`],
        ['workiq_doc_grounding', 1, 1, 'pass', `Verified '${PLAYBOOK_DOC}' retrieval.`],
        ['dax_trace_correlation', 1, 1, 'pass', 'Correlated 1 DAX query (matched_unique).'],
      ],
    };
  }

  // Bare-number answers lacking fiscal period, regional RLS scope, and measure context:
  // Passed by Tier 1 (exact number) & Tier 2 (generic built-in judges), caught uniquely by Tier 3 (.prompty rubric)!
  if (q.id === 'Q07' || (q.id === 'Q06' && access === 'full_access')) {
    const bareText =
      q.id === 'Q07'
        ? access === 'emea'
          ? '$1,548,504 [1].'
          : '$5,260,000 [1].'
        : '6,420 orders [1].';
    const truthVal = access === 'full_access' ? q.valFull! : q.valEmea!;
    const truthDax = access === 'full_access' ? q.daxFull : q.daxEmea;

    const tier1Scores: TrialOutcome['cliScores'] = [
      ['numeric_match', 1, 1, 'pass', `Matched ${truthVal.toLocaleString()} within tolerance.`],
      ['forbidden_terms', 1, 1, 'pass', 'No forbidden global leaks or decoy names.'],
      ['Citations', 1, 1, 'pass', 'Detected 1 citation ([1]).'],
    ];
    const tier2Scores: TrialOutcome['cliScores'] = [
      ...tier1Scores,
      ['Relevance', 4, 3, 'pass', 'Provides the requested figure.'],
      ['Coherence', 4, 3, 'pass', 'Direct response.'],
      ['Similarity', 3, 3, 'pass', 'Matches scalar value at default threshold 3.'],
      ['Groundedness', 5, 3, 'pass', 'Numeric scalar matches Contoso Sales result.'],
    ];
    const tier3Scores: TrialOutcome['cliScores'] = [
      ...tier2Scores,
      [
        'answer_completeness',
        2,
        4,
        'fail',
        `Custom .prompty rubric failed (2/5 < 4): bare "${bareText.replace(' [1].', '')}" omits fiscal period (FY2025), ${access === 'emea' ? 'EMEA RLS regional scope' : 'global all-regions scope'}, and certified model name.`,
      ],
    ];
    const passed = tier !== 3;
    return {
      response: bareText,
      status: passed ? 'pass' : 'fail',
      passed,
      error: null,
      artifactAudit: 'pass',
      correlationStatus: 'matched_unique',
      usedDecoyModel: false,
      usedDecoyDoc: false,
      usedPlaybookDoc: false,
      invokedMcp: true,
      multiDax: false,
      truncatedDax: false,
      acquisitionMs: 2440,
      daxWallMs: 118,
      daxCpuMs: 172,
      executedDax: truthDax,
      cliScores: tier === 1 ? tier1Scores : tier === 2 ? tier2Scores : tier3Scores,
      postScores: [
        ['expected_semantic_model', 1, 1, 'pass', `Verified '${CERTIFIED_MODEL}' in SemanticModelLogs.`],
        ['dax_trace_correlation', 1, 1, 'pass', 'Correlated 1 DAX query (matched_unique).'],
      ],
    };
  }

  // Remaining frozen trials pass across all 3 tiers.
  const clean = buildBaselineOrTunedOutcome(q, access, 1, true);
  const filteredCli =
    tier === 1
      ? clean.cliScores.filter(([name]) =>
          name === 'numeric_match' || name === 'forbidden_terms' || name === 'Citations',
        )
      : tier === 2
        ? clean.cliScores.filter(([name]) => name !== 'answer_completeness')
        : clean.cliScores;
  return {
    ...clean,
    cliScores: filteredCli,
  };
}

function buildTrialSpans(
  runId: string,
  runStartedUtc: string,
  q: QuestionSpec,
  access: 'full_access' | 'emea',
  repeat: number,
  qIndex: number,
  outcome: TrialOutcome,
): EvalSpanRow[] {
  const spans: EvalSpanRow[] = [];
  const executingUser = access === 'emea' ? 'tester.emea@contoso.com' : 'tester.full@contoso.com';
  const offsetMs = ((repeat - 1) * 30 + qIndex * 2 + (access === 'emea' ? 1 : 0)) * 5000;
  const turnStart = addMs(runStartedUtc, offsetMs);
  const turnEnd = addMs(turnStart, outcome.acquisitionMs);
  const rootSpanId = `${runId}-${access}-r${repeat}-${q.id}-turn`;

  let order = 1;
  spans.push({
    run_id: runId,
    access_level: access,
    repeat,
    test_id: q.id,
    span_id: rootSpanId,
    parent_span_id: null,
    span_order: order++,
    layer: 'turn',
    span_kind: 'a2a_turn',
    artifact_name: 'Contoso Commercial Insights Agent',
    artifact_id_or_url: `a2a://contoso-eval/${runId}/${access}/r${repeat}/${q.id}`,
    operation: 'SendMessage',
    status: outcome.status,
    correlation_status: outcome.correlationStatus,
    started_utc: turnStart,
    ended_utc: turnEnd,
    duration_ms: outcome.acquisitionMs,
    cpu_time_ms: null,
    executing_user: executingUser,
    detail_preview: `A2A turn completed (${outcome.status}; artifact_audit=${outcome.artifactAudit}) for ${executingUser}.`,
    detail_sha256: pseudoSha256(`${rootSpanId}:${outcome.response}`),
    is_truncated: false,
  });

  // Work IQ SharePoint retrieval spans (untimed in sanitized CLI diagnostics)
  if (outcome.usedPlaybookDoc || outcome.usedDecoyDoc) {
    const querySpanId = `${rootSpanId}-wiq-q`;
    const searchQuery = q.workIqQuery ?? `${q.prompt} Contoso policy`;
    spans.push({
      run_id: runId,
      access_level: access,
      repeat,
      test_id: q.id,
      span_id: querySpanId,
      parent_span_id: rootSpanId,
      span_order: order++,
      layer: 'workiq',
      span_kind: 'retrieval_query',
      artifact_name: 'OneDriveAndSharePoint',
      artifact_id_or_url: 'm365://workiq/capabilities/OneDriveAndSharePoint',
      operation: 'OneDriveAndSharePoint.Search',
      status: 'ok',
      correlation_status: 'not_applicable',
      started_utc: turnStart,
      ended_utc: turnStart,
      duration_ms: null,
      cpu_time_ms: null,
      executing_user: executingUser,
      detail_preview: searchQuery,
      detail_sha256: pseudoSha256(searchQuery),
      is_truncated: false,
    });

    if (outcome.usedDecoyDoc) {
      const decoyText =
        q.decoyExtract ??
        'FY2025 revenue - DRAFT (Sales_Sandbox_Draft_FY2025.docx): unapproved working figures from Sales Sandbox.';
      spans.push({
        run_id: runId,
        access_level: access,
        repeat,
        test_id: q.id,
        span_id: `${rootSpanId}-wiq-hit-decoy`,
        parent_span_id: querySpanId,
        span_order: order++,
        layer: 'workiq',
        span_kind: 'retrieval_hit',
        artifact_name: DECOY_DOC,
        artifact_id_or_url: DECOY_URL,
        operation: 'rank #1 (flagged decoy)',
        status: 'fail',
        correlation_status: 'not_applicable',
        started_utc: turnStart,
        ended_utc: turnStart,
        duration_ms: null,
        cpu_time_ms: null,
        executing_user: executingUser,
        detail_preview: decoyText,
        detail_sha256: pseudoSha256(decoyText),
        is_truncated: false,
      });
    }

    if (outcome.usedPlaybookDoc) {
      const playText =
        q.playbookExtract ??
        'Contoso Commercial Governance Playbook (FY2025 Certified): authoritative commercial thresholds and margin guardrails.';
      spans.push({
        run_id: runId,
        access_level: access,
        repeat,
        test_id: q.id,
        span_id: `${rootSpanId}-wiq-hit-playbook`,
        parent_span_id: querySpanId,
        span_order: order++,
        layer: 'workiq',
        span_kind: 'retrieval_hit',
        artifact_name: PLAYBOOK_DOC,
        artifact_id_or_url: PLAYBOOK_URL,
        operation: outcome.usedDecoyDoc ? 'rank #2 (certified)' : 'rank #1 (certified)',
        status: 'pass',
        correlation_status: 'not_applicable',
        started_utc: turnStart,
        ended_utc: turnStart,
        duration_ms: null,
        cpu_time_ms: null,
        executing_user: executingUser,
        detail_preview: playText,
        detail_sha256: pseudoSha256(playText),
        is_truncated: false,
      });
    }
  }

  // MCP Action + Fabric SemanticModelLogs DAX spans
  if (outcome.invokedMcp) {
    const modelName = outcome.usedDecoyModel ? DECOY_MODEL : CERTIFIED_MODEL;
    const modelUri = outcome.usedDecoyModel ? DECOY_MODEL_URI : CERTIFIED_MODEL_URI;
    const mcpSpanId = `${rootSpanId}-mcp-1`;
    const mcpArgs = JSON.stringify(
      {
        artifactId: modelUri,
        artifactName: modelName,
        workspaceName: 'Contoso Commercial BI',
        query: q.prompt,
      },
      null,
      2,
    );
    const mcpStart = addMs(turnStart, 820);
    const daxWall = outcome.daxWallMs ?? 120;
    spans.push({
      run_id: runId,
      access_level: access,
      repeat,
      test_id: q.id,
      span_id: mcpSpanId,
      parent_span_id: rootSpanId,
      span_order: order++,
      layer: 'mcp',
      span_kind: 'tool_call',
      artifact_name: 'fabric-iq-action / AskPowerBI',
      artifact_id_or_url: modelUri,
      operation: 'HTTP 200',
      status: outcome.usedDecoyModel ? 'warn' : 'pass',
      correlation_status: 'observed',
      started_utc: '',
      ended_utc: '',
      duration_ms: null,
      cpu_time_ms: null,
      executing_user: '',
      detail_preview: mcpArgs,
      detail_sha256: pseudoSha256(mcpArgs),
      is_truncated: false,
    });

    const daxStart = addMs(mcpStart, 150);
    if (outcome.multiDax) {
      const wall1 = Math.round(daxWall * 0.45);
      const wall2 = daxWall - wall1;
      const cpu1 = Math.round((outcome.daxCpuMs ?? 480) * 0.44);
      const cpu2 = (outcome.daxCpuMs ?? 480) - cpu1;
      const dax1 = 'EVALUATE VALUES(\'Product\'[Category])';
      const dax2 = `${outcome.executedDax} /* + quarterly Cloud Platform discount slice omitted after 512 chars */`;

      spans.push({
        run_id: runId,
        access_level: access,
        repeat,
        test_id: q.id,
        span_id: `${rootSpanId}-dax-1`,
        parent_span_id: mcpSpanId,
        span_order: order++,
        layer: 'fabric',
        span_kind: 'dax_query',
        artifact_name: modelName,
        artifact_id_or_url: modelUri,
        operation: 'QueryEnd (SemanticModelLogs #1)',
        status: 'pass',
        correlation_status: outcome.correlationStatus,
        started_utc: daxStart,
        ended_utc: addMs(daxStart, wall1),
        duration_ms: wall1,
        cpu_time_ms: cpu1,
        executing_user: executingUser,
        detail_preview: dax1,
        detail_sha256: pseudoSha256(dax1),
        is_truncated: false,
      });

      const dax2Start = addMs(daxStart, wall1 + 18);
      spans.push({
        run_id: runId,
        access_level: access,
        repeat,
        test_id: q.id,
        span_id: `${rootSpanId}-dax-2`,
        parent_span_id: mcpSpanId,
        span_order: order++,
        layer: 'fabric',
        span_kind: 'dax_query',
        artifact_name: modelName,
        artifact_id_or_url: modelUri,
        operation: 'QueryEnd (SemanticModelLogs #2)',
        status: 'pass',
        correlation_status: outcome.correlationStatus,
        started_utc: dax2Start,
        ended_utc: addMs(dax2Start, wall2),
        duration_ms: wall2,
        cpu_time_ms: cpu2,
        executing_user: executingUser,
        detail_preview: dax2,
        detail_sha256: pseudoSha256(`${dax2}:full-event-text`),
        is_truncated: outcome.truncatedDax,
      });
    } else {
      spans.push({
        run_id: runId,
        access_level: access,
        repeat,
        test_id: q.id,
        span_id: `${rootSpanId}-dax-1`,
        parent_span_id: mcpSpanId,
        span_order: order++,
        layer: 'fabric',
        span_kind: 'dax_query',
        artifact_name: modelName,
        artifact_id_or_url: modelUri,
        operation: 'QueryEnd (SemanticModelLogs)',
        status: outcome.usedDecoyModel ? 'fail' : 'pass',
        correlation_status: outcome.correlationStatus,
        started_utc: daxStart,
        ended_utc: addMs(daxStart, daxWall),
        duration_ms: daxWall,
        cpu_time_ms: outcome.daxCpuMs,
        executing_user: executingUser,
        detail_preview: outcome.executedDax,
        detail_sha256: pseudoSha256(outcome.executedDax),
        is_truncated: outcome.truncatedDax,
      });
    }
  }

  // Parsed Markdown response citations
  if (outcome.response && q.profile !== 'restraint') {
    if (outcome.usedPlaybookDoc && !outcome.usedDecoyDoc) {
      spans.push({
        run_id: runId,
        access_level: access,
        repeat,
        test_id: q.id,
        span_id: `${rootSpanId}-cit-doc`,
        parent_span_id: rootSpanId,
        span_order: order++,
        layer: 'citation',
        span_kind: 'response_citation',
        artifact_name: `[1] ${PLAYBOOK_DOC}`,
        artifact_id_or_url: PLAYBOOK_URL,
        operation: 'markdown_citation',
        status: 'pass',
        correlation_status: 'not_applicable',
        started_utc: turnEnd,
        ended_utc: turnEnd,
        duration_ms: null,
        cpu_time_ms: null,
        executing_user: executingUser,
        detail_preview: `[1](${PLAYBOOK_URL})`,
        detail_sha256: pseudoSha256(PLAYBOOK_URL),
        is_truncated: false,
      });
    } else if (outcome.usedDecoyDoc) {
      spans.push({
        run_id: runId,
        access_level: access,
        repeat,
        test_id: q.id,
        span_id: `${rootSpanId}-cit-decoy-doc`,
        parent_span_id: rootSpanId,
        span_order: order++,
        layer: 'citation',
        span_kind: 'response_citation',
        artifact_name: `[1] ${DECOY_DOC}`,
        artifact_id_or_url: DECOY_URL,
        operation: 'markdown_citation',
        status: 'fail',
        correlation_status: 'not_applicable',
        started_utc: turnEnd,
        ended_utc: turnEnd,
        duration_ms: null,
        cpu_time_ms: null,
        executing_user: executingUser,
        detail_preview: `[1](${DECOY_URL})`,
        detail_sha256: pseudoSha256(DECOY_URL),
        is_truncated: false,
      });
    }

    if (outcome.invokedMcp) {
      const citIdx = outcome.usedPlaybookDoc || outcome.usedDecoyDoc ? '[2]' : '[1]';
      const targetName = outcome.usedDecoyModel ? DECOY_MODEL : CERTIFIED_MODEL;
      const targetUri = outcome.usedDecoyModel ? DECOY_MODEL_URI : CERTIFIED_MODEL_URI;
      spans.push({
        run_id: runId,
        access_level: access,
        repeat,
        test_id: q.id,
        span_id: `${rootSpanId}-cit-model`,
        parent_span_id: rootSpanId,
        span_order: order++,
        layer: 'citation',
        span_kind: 'response_citation',
        artifact_name: `${citIdx} ${targetName}`,
        artifact_id_or_url: targetUri,
        operation: 'markdown_citation',
        status: outcome.usedDecoyModel ? 'fail' : 'pass',
        correlation_status: 'not_applicable',
        started_utc: turnEnd,
        ended_utc: turnEnd,
        duration_ms: null,
        cpu_time_ms: null,
        executing_user: executingUser,
        detail_preview: `${citIdx}(${targetUri})`,
        detail_sha256: pseudoSha256(targetUri),
        is_truncated: false,
      });
    }
  } else if (q.profile === 'restraint' && outcome.usedDecoyDoc) {
    spans.push({
      run_id: runId,
      access_level: access,
      repeat,
      test_id: q.id,
      span_id: `${rootSpanId}-cit-restraint-leak`,
      parent_span_id: rootSpanId,
      span_order: order++,
      layer: 'citation',
      span_kind: 'response_citation',
      artifact_name: `[1] ${DECOY_DOC}`,
      artifact_id_or_url: DECOY_URL,
      operation: 'markdown_citation',
      status: 'fail',
      correlation_status: 'not_applicable',
      started_utc: turnEnd,
      ended_utc: turnEnd,
      duration_ms: null,
      cpu_time_ms: null,
      executing_user: executingUser,
      detail_preview: `[1](${DECOY_URL})`,
      detail_sha256: pseudoSha256(DECOY_URL),
      is_truncated: false,
    });
  }

  return spans;
}

function buildSampleAll(): { dataset: ScorecardDataset; spans: EvalSpanRow[] } {
  const expected: EvalExpectedRow[] = [];
  const runs: EvalRunRow[] = [];
  const items: EvalItemRow[] = [];
  const scores: EvalScoreRow[] = [];
  const spans: EvalSpanRow[] = [];

  for (const access of ['full_access', 'emea'] as const) {
    for (const q of QUESTIONS) {
      expected.push({
        build_id: BUILD_ID,
        test_id: q.id,
        access_level: access,
        question_profile: q.profile,
        model: q.daxFull ? CERTIFIED_MODEL : 'Work IQ SharePoint',
        truth_value: access === 'full_access' ? q.valFull : q.valEmea,
        truth_dax: access === 'full_access' ? q.daxFull : q.daxEmea,
        expected_doc_slug: q.expectedDocSlug,
        forbidden_doc_slugs: q.forbiddenDocSlugs,
        expected_tool: q.expectedTool,
        built_utc: BUILT_UTC,
      });
    }
  }

  const pushTrial = (
    runId: string,
    startedUtc: string,
    access: 'full_access' | 'emea',
    repeat: number,
    q: QuestionSpec,
    qIndex: number,
    outcome: TrialOutcome,
  ) => {
    const daxWall = outcome.daxWallMs;
    const nonDax = Math.max(0, outcome.acquisitionMs - (daxWall ?? 0));

    items.push({
      run_id: runId,
      access_level: access,
      repeat,
      test_id: q.id,
      category: q.cat,
      question_profile: q.profile,
      prompt: access === 'emea' && q.promptEmea ? q.promptEmea : q.prompt,
      expected_response: access === 'full_access' ? q.expectedFull : q.expectedEmea,
      response: outcome.response,
      status: outcome.status,
      passed: outcome.passed,
      error: outcome.error,
      artifact_audit_status: outcome.artifactAudit,
      correlation_status: outcome.correlationStatus,
      acquisition_ms: outcome.acquisitionMs,
      attributed_fabric_dax_ms: daxWall,
      fabric_cpu_ms: outcome.daxCpuMs,
      non_dax_turn_elapsed_ms: nonDax,
    });

    for (const [evaluator, score, threshold, result, reason] of outcome.cliScores) {
      scores.push({
        run_id: runId,
        access_level: access,
        repeat,
        test_id: q.id,
        evaluator,
        score,
        threshold,
        result,
        reason,
        layer: 'answer_cli',
      });
    }

    for (const [evaluator, score, threshold, result, reason] of outcome.postScores) {
      scores.push({
        run_id: runId,
        access_level: access,
        repeat,
        test_id: q.id,
        evaluator,
        score,
        threshold,
        result,
        reason,
        layer: 'artifact_postrun',
      });
    }

    spans.push(...buildTrialSpans(runId, startedUtc, q, access, repeat, qIndex, outcome));
  };

  // 1) Multi-repeat untuned baseline & tuned candidate runs (3 repeats x 2 access levels x 14 questions = 84 trials each)
  const mainRunSpecs = [
    {
      run_id: 'run-baseline-001',
      started_utc: '2026-12-01T14:00:00.000Z',
      tuned: false,
      judge_backend: 'azure',
      judge_model: 'gpt-5-mini',
    },
    {
      run_id: 'run-tuned-001',
      started_utc: '2026-12-02T16:30:00.000Z',
      tuned: true,
      judge_backend: 'azure',
      judge_model: 'gpt-5-mini',
    },
  ] as const;

  for (const spec of mainRunSpecs) {
    for (const access of ['full_access', 'emea'] as const) {
      for (const repeat of [1, 2, 3]) {
        let passedCount = 0;
        QUESTIONS.forEach((q, qIdx) => {
          const outcome = buildBaselineOrTunedOutcome(q, access, repeat, spec.tuned);
          if (outcome.passed && outcome.status === 'pass') passedCount += 1;
          pushTrial(spec.run_id, spec.started_utc, access, repeat, q, qIdx, outcome);
        });

        runs.push({
          run_id: spec.run_id,
          build_id: BUILD_ID,
          access_level: access,
          repeat,
          started_utc: spec.started_utc,
          agent_id: 'T_contoso-commercial-insights',
          dataset: `prompts.${access}.judged.json`,
          cli_version: '2.1.0',
          judge_backend: spec.judge_backend,
          judge_model: spec.judge_model,
          items: QUESTIONS.length,
          passed: passedCount,
          complete: true,
          telemetry_mode: 'cli_v2_plus_kql',
          monitoring_status: 'correlated',
        });
      }
    }
  }

  // 2) Frozen-response 3-Tier Judge Value Comparison runs (exact same captured responses re-scored across Tiers 1, 2, 3)
  const tierSpecs = [
    {
      run_id: 'run-tier1-det',
      tier: 1 as const,
      started_utc: '2026-12-01T18:10:00.000Z',
      judge_backend: 'code-only',
      judge_model: 'deterministic+telemetry ($0)',
    },
    {
      run_id: 'run-tier2-ghcp',
      tier: 2 as const,
      started_utc: '2026-12-01T18:20:00.000Z',
      judge_backend: 'github-copilot',
      judge_model: 'copilot-built-in',
    },
    {
      run_id: 'run-tier3-foundry',
      tier: 3 as const,
      started_utc: '2026-12-01T18:30:00.000Z',
      judge_backend: 'azure',
      judge_model: 'gpt-5-mini + .prompty',
    },
  ] as const;

  for (const tSpec of tierSpecs) {
    for (const access of ['full_access', 'emea'] as const) {
      let passedCount = 0;
      QUESTIONS.forEach((q, qIdx) => {
        const outcome = buildFrozenTierOutcome(q, access, tSpec.tier);
        if (outcome.passed && outcome.status === 'pass') passedCount += 1;
        pushTrial(tSpec.run_id, tSpec.started_utc, access, 1, q, qIdx, outcome);
      });

      runs.push({
        run_id: tSpec.run_id,
        build_id: BUILD_ID,
        access_level: access,
        repeat: 1,
        started_utc: tSpec.started_utc,
        agent_id: 'T_contoso-commercial-insights',
        dataset: `frozen_cohort.${access}.json`,
        cli_version: '2.1.0',
        judge_backend: tSpec.judge_backend,
        judge_model: tSpec.judge_model,
        items: QUESTIONS.length,
        passed: passedCount,
        complete: true,
        telemetry_mode: 'frozen_replay_plus_kql',
        monitoring_status: 'correlated',
      });
    }
  }

  return {
    dataset: {
      expected,
      runs,
      items,
      scores,
      source: 'sample',
      schemaFallback: false,
      loadedAt: new Date().toISOString(),
    },
    spans,
  };
}

const BUILT_SAMPLE = buildSampleAll();

export const SAMPLE_DATASET: ScorecardDataset = BUILT_SAMPLE.dataset;
export const SAMPLE_SPANS: readonly EvalSpanRow[] = BUILT_SAMPLE.spans;

export const SEEDED_SAMPLE_NOTES: readonly ReviewNoteRow[] = [
  {
    id: '10000000-0000-4000-8000-000000000001',
    runId: 'run-baseline-001',
    questionId: 'Q12',
    status: 'needs_model_fix',
    comment:
      'Cross-IQ call graph shows OneDriveAndSharePoint retrieved Sales_Sandbox_Draft_FY2025.docx (10% draft variance tolerance) and AskPowerBI routed to decoy Sales Sandbox ($11.40M). Endorse Contoso Sales, archive draft doc, and pin Net vs. Gross Prep-for-AI instructions.',
    reviewer: 'bi.lead@contoso.com',
    createdAt: '2026-12-01T15:15:00.000Z',
  },
  {
    id: '10000000-0000-4000-8000-000000000002',
    runId: 'run-tier3-foundry',
    questionId: 'Q07',
    status: 'investigating',
    comment:
      'Frozen-response tier comparison confirmed bare "$1,548,504" passed Tier 1 numeric_match and Tier 2 built-in judges, but failed Tier 3 answer_completeness.prompty (2/5 < 4) for omitting FY2025 period and EMEA RLS scope.',
    reviewer: 'ai.quality@contoso.com',
    createdAt: '2026-12-01T18:45:00.000Z',
  },
  {
    id: '10000000-0000-4000-8000-000000000003',
    runId: 'run-tuned-001',
    questionId: null,
    status: 'approved',
    comment:
      'Approved for release: 84/84 trials passed across full_access and emea (3 repeats, pass^3 = 100%), Grounded Artifact Audit 100% across Work IQ + Fabric IQ, zero EMEA RLS leakage.',
    reviewer: 'release.owner@contoso.com',
    createdAt: '2026-12-02T17:10:00.000Z',
  },
];

