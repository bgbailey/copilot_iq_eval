export type AnswerStatus = 'pass' | 'fail' | 'partial' | 'error';

export type SourceAuditStatus = 'pass' | 'fail' | 'not_observed' | 'not_applicable';

export type CheckLayer = 'answer_cli' | 'source_audit';

export type CheckResult = 'pass' | 'fail' | 'error' | 'not_observed';

export type ReviewStatus = 'approved' | 'needs_model_fix' | 'investigating';

export type CaptureMode = 'live_a2a' | 'evaluate_only_replay' | 'synthetic_fixture' | 'unknown';

export type TraceStatus =
  | 'matched_unique'
  | 'matched_multi'
  | 'matched'
  | 'ambiguous_overlap'
  | 'none_observed'
  | 'telemetry_pending'
  | 'telemetry_unconfigured'
  | 'not_applicable';

export type MatchConfidence = 'exact' | 'high' | 'medium' | 'low' | '';

export type TelemetryHealthStatus =
  | 'complete'
  | 'partial'
  | 'pending'
  | 'unconfigured'
  | 'not_applicable';

export type SpanLayer = 'agent' | 'model' | 'tool' | 'dax';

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

export interface TraceTurnRow {
  answer_id: string;
  run_slice_id: string;
  run_id: string;
  target: string;
  access_level: string;
  repeat: number;
  test_id: string;
  capture_mode: CaptureMode;
  trace_id: string;
  trace_status: TraceStatus;
  trace_match_method: string;
  trace_confidence: MatchConfidence;
  trace_candidates: number;
  agent_name: string;
  models_csv: string;
  conversation_id: string;
  input_tokens: number | null;
  output_tokens: number | null;
  model_calls: number;
  tool_calls: number;
  agent_errors: number;
  agent_start_utc: string;
  agent_end_utc: string;
  client_ms: number | null;
  agent_ms: number | null;
  model_ms: number | null;
  tool_ms: number | null;
  dax_ms: number | null;
  dax_cpu_ms: number | null;
  other_agent_ms: number | null;
  client_overhead_ms: number | null;
  dax_queries: number;
  dax_status: TraceStatus;
  dax_match_method: string;
  dax_confidence: MatchConfidence;
  semantic_models_csv: string;
  certified_model_hit: boolean | null;
  decoy_model_hit: boolean | null;
  otel_prompt_text: string;
  otel_response_text: string;
  prompt_matches_answer: boolean | null;
  response_matches_answer: boolean | null;
  messages_truncated: boolean;
  loaded_utc: string;
}

export interface TraceSpanRow {
  span_row_id: string;
  answer_id: string;
  run_id: string;
  target: string;
  trace_id: string;
  layer: SpanLayer;
  name: string;
  start_utc: string;
  end_utc: string;
  offset_ms: number;
  duration_ms: number | null;
  parent_id: string;
  status: string;
  match_method: string;
  confidence: MatchConfidence;
  detail: string;
  cpu_ms: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  is_decoy: boolean | null;
  loaded_utc: string;
}

export interface TelemetryHealthRow {
  health_id: string;
  run_id: string;
  target: string;
  capture_mode: CaptureMode;
  turns: number;
  traces_linked: number;
  traces_ambiguous: number;
  traces_pending: number;
  traces_none: number;
  method_conversation_id: number;
  method_prompt_user_window: number;
  method_prompt_window: number;
  method_user_window: number;
  method_window_only: number;
  dax_linked_turns: number;
  dax_queries: number;
  dax_ambiguous: number;
  decoy_hits: number;
  otel_latest_utc: string;
  dax_latest_utc: string;
  otel_lag_min: number | null;
  dax_lag_min: number | null;
  status: TelemetryHealthStatus;
  message: string;
  committed_utc: string;
}

export interface ReviewerDataset {
  runs: RunSliceRow[];
  answers: AnswerRow[];
  checks: CheckRow[];
  expected: ExpectedRow[];
  traceTurns: TraceTurnRow[];
  traceSpans: TraceSpanRow[];
  telemetryHealth: TelemetryHealthRow[];
  source: 'live' | 'sample';
  expectedUnavailable: boolean;
  telemetryUnavailable: boolean;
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
