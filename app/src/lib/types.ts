export interface EvalExpectedRow {
  build_id: string;
  test_id: string;
  access_level: string;
  model: string;
  truth_value: number | null;
  truth_dax: string;
  built_utc: string;
}

export interface EvalRunRow {
  run_id: string;
  build_id: string;
  access_level: string;
  repeat: number;
  started_utc: string;
  agent_id: string;
  dataset: string;
  cli_version: string;
  judge_backend: string;
  judge_model: string;
  items: number;
  passed: number;
  complete: boolean;
}

export type EvalItemStatus = 'pass' | 'fail' | 'partial' | 'error';

export interface EvalItemRow {
  run_id: string;
  access_level: string;
  repeat: number;
  test_id: string;
  category: string;
  prompt: string;
  expected_response: string;
  response: string;
  status: EvalItemStatus;
  passed: boolean;
  error: string | null;
}

export type EvalScoreResult = 'pass' | 'fail' | 'error';

export interface EvalScoreRow {
  run_id: string;
  access_level: string;
  repeat: number;
  test_id: string;
  evaluator: string;
  score: number | null;
  threshold: number | null;
  result: EvalScoreResult;
  reason: string;
}

export type ReviewStatus = 'approved' | 'needs_model_fix' | 'investigating';

export interface ReviewNoteRow {
  id: string;
  runId: string;
  questionId: string | null;
  status: ReviewStatus;
  comment: string;
  reviewer: string;
  createdAt: string;
}

export interface ScorecardDataset {
  expected: EvalExpectedRow[];
  runs: EvalRunRow[];
  items: EvalItemRow[];
  scores: EvalScoreRow[];
  source: 'live' | 'sample';
  loadedAt: string;
}

export interface WilsonInterval {
  passed: number;
  total: number;
  rate: number;
  low: number;
  high: number;
}

export interface PassPowKMetric {
  value: number | null;
  k: number;
  passedAll: number;
  totalGroups: number;
  blockedReason: string | null;
}

export interface RunSummary {
  runId: string;
  buildId: string;
  startedUtc: string;
  agentId: string;
  cliVersion: string;
  judgeBackend: string;
  judgeModel: string;
  accessLevels: string[];
  repeats: number;
  items: number;
  passed: number;
  wilson: WilsonInterval;
  passPowK: PassPowKMetric;
  complete: boolean;
}

export interface AccessLevelComparison {
  accessLevel: string;
  baseline: WilsonInterval;
  candidate: WilsonInterval;
  deltaRate: number | null;
}

export interface QuestionFlip {
  accessLevel: string;
  testId: string;
  category: string;
  prompt: string;
  baselinePassed: number;
  baselineTotal: number;
  candidatePassed: number;
  candidateTotal: number;
  direction: 'improved' | 'regressed' | 'unchanged';
}

export interface RunComparison {
  baselineRunId: string;
  candidateRunId: string;
  blocked: boolean;
  blockReason: string | null;
  baselineComplete: boolean;
  candidateComplete: boolean;
  baselineWilson: WilsonInterval;
  candidateWilson: WilsonInterval;
  deltaPassRate: number | null;
  pairedTrials: number;
  improvedTrials: number;
  regressedTrials: number;
  mcnemarP: number | null;
  byAccessLevel: AccessLevelComparison[];
  flips: QuestionFlip[];
}

export interface LiveDaxCheckResult {
  status: 'success' | 'error' | 'unavailable';
  model: string;
  dax: string;
  columns: string[];
  rows: unknown[][];
  durationMs: number;
  note: string;
  error?: string;
}

export interface AuthSnapshot {
  enabled: boolean;
  ready: boolean;
  isAuthenticated: boolean;
  email: string | null;
  error: string | null;
}
