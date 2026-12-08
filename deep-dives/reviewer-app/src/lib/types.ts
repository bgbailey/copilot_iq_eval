export type AnswerStatus = 'pass' | 'fail' | 'partial' | 'error';

export type SourceAuditStatus = 'pass' | 'fail' | 'not_observed' | 'not_applicable';

export type CheckLayer = 'answer_cli' | 'source_audit';

export type CheckResult = 'pass' | 'fail' | 'error' | 'not_observed';

export type ReviewStatus = 'approved' | 'needs_model_fix' | 'investigating';

export type CaptureMode = 'live_a2a' | 'evaluate_only_replay' | 'synthetic_fixture' | 'unknown';

export interface RunSliceRow {
  run_slice_id: string;
  run_id: string;
  build_id: string;
  target: string;
  access_level: string;
  repeat: number;
  started_utc: string;
  committed_utc: string;
  capture_mode: CaptureMode;
  agent_id: string;
  dataset: string;
  cli_version: string;
  judge_backend: string;
  judge_model: string;
  items: number;
  passed: number;
  gate_pass_rate: number | null;
  gate_threshold: number | null;
  gate_passed: boolean | null;
  complete: boolean;
}

export interface AnswerRow {
  answer_id: string;
  run_slice_id: string;
  run_id: string;
  target: string;
  access_level: string;
  repeat: number;
  test_id: string;
  category: string;
  question_profile: string;
  prompt: string;
  expected_response: string;
  response: string;
  status: AnswerStatus;
  passed: boolean;
  error: string | null;
  source_audit_status: SourceAuditStatus;
  cited_sources_csv: string;
  failed_checks_csv: string;
}

export interface CheckRow {
  answer_id: string;
  run_slice_id: string;
  run_id: string;
  target: string;
  access_level: string;
  repeat: number;
  test_id: string;
  check_name: string;
  check_layer: CheckLayer;
  score: number | null;
  threshold: number | null;
  result: CheckResult;
  reason: string;
}

export interface ExpectedRow {
  expected_id?: string;
  build_id: string;
  test_id: string;
  access_level: string;
  question_profile: string;
  model: string;
  truth_value: number | null;
  truth_dax: string;
  expected_doc_slug: string;
  forbidden_doc_slugs: string;
  required_terms: string;
  built_utc: string;
}

export interface ReviewNoteRow {
  id: string;
  runId: string;
  questionId: string | null;
  status: ReviewStatus;
  comment: string;
  reviewer: string;
  createdAt: string;
}

export interface ReviewerDataset {
  runs: RunSliceRow[];
  answers: AnswerRow[];
  checks: CheckRow[];
  expected: ExpectedRow[];
  source: 'live' | 'sample';
  expectedUnavailable: boolean;
  uncommittedHidden: number;
  loadedAt: string;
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
