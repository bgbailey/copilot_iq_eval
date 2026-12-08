export type QuestionProfile = 'fabric_kpi' | 'workiq_policy' | 'cross_iq' | 'restraint';

export type ArtifactAuditStatus = 'pass' | 'fail' | 'unverified' | 'not_applicable';

export type CorrelationStatus =
  | 'matched_unique'
  | 'matched_multi'
  | 'ambiguous_overlap'
  | 'none_observed'
  | 'unsequenced_concurrency'
  | 'monitoring_error'
  | 'monitoring_unconfigured'
  | 'not_applicable';

export type ScoreLayer = 'answer_cli' | 'artifact_postrun';

export type SpanLayer = 'turn' | 'workiq' | 'mcp' | 'fabric' | 'citation';

export type SpanKind =
  | 'a2a_turn'
  | 'retrieval_query'
  | 'retrieval_hit'
  | 'tool_call'
  | 'dax_query'
  | 'response_citation';

export interface EvalExpectedRow {
  build_id: string;
  test_id: string;
  access_level: string;
  question_profile: QuestionProfile;
  model: string;
  truth_value: number | null;
  truth_dax: string;
  expected_doc_slug: string;
  forbidden_doc_slugs: string;
  expected_tool: string;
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
  telemetry_mode: string;
  monitoring_status: string;
}

export type EvalItemStatus = 'pass' | 'fail' | 'partial' | 'error';

export interface EvalItemRow {
  run_id: string;
  access_level: string;
  repeat: number;
  test_id: string;
  category: string;
  question_profile: QuestionProfile;
  prompt: string;
  expected_response: string;
  response: string;
  status: EvalItemStatus;
  passed: boolean;
  error: string | null;
  artifact_audit_status: ArtifactAuditStatus;
  correlation_status: CorrelationStatus;
  acquisition_ms: number | null;
  attributed_fabric_dax_ms: number | null;
  fabric_cpu_ms: number | null;
  non_dax_turn_elapsed_ms: number | null;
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
  layer: ScoreLayer;
}

export interface EvalSpanRow {
  run_id: string;
  access_level: string;
  repeat: number;
  test_id: string;
  span_id: string;
  parent_span_id: string | null;
  span_order: number;
  layer: SpanLayer;
  span_kind: SpanKind;
  artifact_name: string;
  artifact_id_or_url: string;
  operation: string;
  status: string;
  correlation_status: string;
  started_utc: string;
  ended_utc: string;
  duration_ms: number | null;
  cpu_time_ms: number | null;
  executing_user: string;
  detail_preview: string;
  detail_sha256: string;
  is_truncated: boolean;
}

export interface RunSpansResult {
  runId: string;
  spans: EvalSpanRow[];
  spansTruncated: boolean;
  spansUnavailable: boolean;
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
  schemaFallback?: boolean;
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

export interface ArtifactAuditSummary {
  passCount: number;
  failCount: number;
  unverifiedCount: number;
  notApplicableCount: number;
  auditedCount: number;
  totalItems: number;
  rate: number | null;
}

export interface RunSummary {
  runId: string;
  buildId: string;
  startedUtc: string;
  agentId: string;
  cliVersion: string;
  judgeBackend: string;
  judgeModel: string;
  telemetryMode: string;
  monitoringStatus: string;
  accessLevels: string[];
  repeats: number;
  items: number;
  passed: number;
  wilson: WilsonInterval;
  passPowK: PassPowKMetric;
  artifactAudit: ArtifactAuditSummary;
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
  questionProfile: QuestionProfile;
  prompt: string;
  baselinePassed: number;
  baselineTotal: number;
  candidatePassed: number;
  candidateTotal: number;
  baselineAuditPass: number;
  candidateAuditPass: number;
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
  baselineAudit: ArtifactAuditSummary;
  candidateAudit: ArtifactAuditSummary;
  deltaPassRate: number | null;
  pairedTrials: number;
  improvedTrials: number;
  regressedTrials: number;
  mcnemarP: number | null;
  byAccessLevel: AccessLevelComparison[];
  flips: QuestionFlip[];
}

export type TierCatchCategory = 'all_pass' | 'tier1' | 'tier2_unique' | 'tier3_unique' | 'mixed';

export interface TierTrialRow {
  accessLevel: string;
  repeat: number;
  testId: string;
  category: string;
  questionProfile: QuestionProfile;
  prompt: string;
  response: string;
  expectedResponse: string;
  artifactAuditStatus: ArtifactAuditStatus;
  tier1Passed: boolean;
  tier2Passed: boolean;
  tier3Passed: boolean;
  tier1Reason: string;
  tier2Reason: string;
  tier3Reason: string;
  caughtBy: TierCatchCategory;
}

export interface TierColumnMetrics {
  runId: string;
  judgeBackend: string;
  judgeModel: string;
  wilson: WilsonInterval;
  caughtFailures: number;
  uniqueCatches: number;
  artifactAudit: ArtifactAuditSummary;
}

export interface JudgeTierComparison {
  available: boolean;
  frozenCohortVerified: boolean;
  pairedCount: number;
  tier1: TierColumnMetrics;
  tier2: TierColumnMetrics;
  tier3: TierColumnMetrics;
  rows: TierTrialRow[];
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
