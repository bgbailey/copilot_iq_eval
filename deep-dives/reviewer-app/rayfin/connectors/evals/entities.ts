import { boolean, date, decimal, entity, int, role, text } from '@microsoft/rayfin-core';
import { Source } from '@microsoft/rayfin-connectors';

// Security boundary: this connector uses `auth.type: application` so reviewers can compare
// cross-access-level results (`full_access` vs `emea` or `east`). Deploy `eval_lh` and this
// reviewer app inside a reviewer-only Fabric workspace and never grant test accounts access.

@role('authenticated', ['read'])
@entity()
export class runs extends Source({ schema: 'dbo', table: 'runs', primaryKey: [] }) {
  @text({ column: 'run_slice_id', max: 8000 }) run_slice_id!: string;
  @text({ column: 'run_id', max: 8000 }) run_id!: string;
  @text({ optional: true, column: 'build_id', max: 8000 }) build_id?: string;
  @text({ column: 'target', max: 8000 }) target!: string;
  @text({ optional: true, column: 'agent_variant', max: 8000 }) agent_variant?: string;
  @text({ optional: true, column: 'capture_mode', max: 8000 }) capture_mode?: string;
  @text({ optional: true, column: 'source_capture_id', max: 8000 }) source_capture_id?: string;
  @text({ column: 'access_level', max: 8000 }) access_level!: string;
  @int({ optional: true, column: 'repeat' }) repeat?: number;
  @date({ optional: true, column: 'started_utc' }) started_utc?: Date;
  @date({ optional: true, column: 'scored_utc' }) scored_utc?: Date;
  @text({ optional: true, column: 'agent_id', max: 8000 }) agent_id?: string;
  @text({ optional: true, column: 'dataset', max: 8000 }) dataset?: string;
  @text({ optional: true, column: 'suite_sha256', max: 8000 }) suite_sha256?: string;
  @text({ optional: true, column: 'cli_version', max: 8000 }) cli_version?: string;
  @text({ optional: true, column: 'judge_backend', max: 8000 }) judge_backend?: string;
  @text({ optional: true, column: 'judge_model', max: 8000 }) judge_model?: string;
  @int({ optional: true, column: 'items' }) items?: number;
  @int({ optional: true, column: 'passed' }) passed?: number;
  @boolean({ optional: true, column: 'complete' }) complete?: boolean;
  @decimal({ optional: true, column: 'gate_pass_rate' }) gate_pass_rate?: number;
  @decimal({ optional: true, column: 'gate_threshold' }) gate_threshold?: number;
  @boolean({ optional: true, column: 'gate_passed' }) gate_passed?: boolean;
  @date({ optional: true, column: 'committed_utc' }) committed_utc?: Date;
}

@role('authenticated', ['read'])
@entity()
export class answers extends Source({ schema: 'dbo', table: 'answers', primaryKey: [] }) {
  @text({ column: 'answer_id', max: 8000 }) answer_id!: string;
  @text({ column: 'run_slice_id', max: 8000 }) run_slice_id!: string;
  @text({ column: 'run_id', max: 8000 }) run_id!: string;
  @text({ column: 'target', max: 8000 }) target!: string;
  @text({ optional: true, column: 'capture_mode', max: 8000 }) capture_mode?: string;
  @text({ column: 'access_level', max: 8000 }) access_level!: string;
  @int({ optional: true, column: 'repeat' }) repeat?: number;
  @text({ column: 'test_id', max: 8000 }) test_id!: string;
  @text({ optional: true, column: 'category', max: 8000 }) category?: string;
  @text({ optional: true, column: 'question_profile', max: 8000 }) question_profile?: string;
  @text({ optional: true, column: 'prompt', max: 8000 }) prompt?: string;
  @text({ optional: true, column: 'expected_response', max: 8000 }) expected_response?: string;
  @text({ optional: true, column: 'response', max: 8000 }) response?: string;
  @text({ optional: true, column: 'status', max: 8000 }) status?: string;
  @boolean({ optional: true, column: 'passed' }) passed?: boolean;
  @text({ optional: true, column: 'error', max: 8000 }) error?: string;
  @int({ optional: true, column: 'citations_count' }) citations_count?: number;
  @text({ optional: true, column: 'cited_sources_csv', max: 8000 }) cited_sources_csv?: string;
  @text({ optional: true, column: 'source_audit_status', max: 8000 }) source_audit_status?: string;
  @text({ optional: true, column: 'failed_checks_csv', max: 8000 }) failed_checks_csv?: string;
}

@role('authenticated', ['read'])
@entity()
export class checks extends Source({ schema: 'dbo', table: 'checks', primaryKey: [] }) {
  @text({ optional: true, column: 'check_id', max: 8000 }) check_id?: string;
  @text({ column: 'answer_id', max: 8000 }) answer_id!: string;
  @text({ optional: true, column: 'run_slice_id', max: 8000 }) run_slice_id?: string;
  @text({ column: 'run_id', max: 8000 }) run_id!: string;
  @text({ optional: true, column: 'target', max: 8000 }) target?: string;
  @text({ column: 'access_level', max: 8000 }) access_level!: string;
  @int({ optional: true, column: 'repeat' }) repeat?: number;
  @text({ column: 'test_id', max: 8000 }) test_id!: string;
  @text({ column: 'check_name', max: 8000 }) check_name!: string;
  @text({ optional: true, column: 'check_layer', max: 8000 }) check_layer?: string;
  @decimal({ optional: true, column: 'score' }) score?: number;
  @decimal({ optional: true, column: 'threshold' }) threshold?: number;
  @text({ optional: true, column: 'result', max: 8000 }) result?: string;
  @text({ optional: true, column: 'reason', max: 8000 }) reason?: string;
}

@role('authenticated', ['read'])
@entity()
export class expected extends Source({ schema: 'dbo', table: 'expected', primaryKey: [] }) {
  @text({ optional: true, column: 'expected_id', max: 8000 }) expected_id?: string;
  @text({ column: 'build_id', max: 8000 }) build_id!: string;
  @text({ column: 'test_id', max: 8000 }) test_id!: string;
  @text({ column: 'access_level', max: 8000 }) access_level!: string;
  @text({ optional: true, column: 'question_profile', max: 8000 }) question_profile?: string;
  @text({ optional: true, column: 'model', max: 8000 }) model?: string;
  @decimal({ optional: true, column: 'truth_value' }) truth_value?: number;
  @text({ optional: true, column: 'truth_dax', max: 8000 }) truth_dax?: string;
  @text({ optional: true, column: 'expected_doc_slug', max: 8000 }) expected_doc_slug?: string;
  @text({ optional: true, column: 'forbidden_doc_slugs', max: 8000 }) forbidden_doc_slugs?: string;
  @text({ optional: true, column: 'required_terms', max: 8000 }) required_terms?: string;
  @date({ optional: true, column: 'built_utc' }) built_utc?: Date;
}

@role('authenticated', ['read'])
@entity()
export class trace_turns extends Source({ schema: 'dbo', table: 'trace_turns', primaryKey: [] }) {
  @text({ column: 'answer_id', max: 8000 }) answer_id!: string;
  @text({ optional: true, column: 'run_slice_id', max: 8000 }) run_slice_id?: string;
  @text({ column: 'run_id', max: 8000 }) run_id!: string;
  @text({ column: 'target', max: 8000 }) target!: string;
  @text({ optional: true, column: 'access_level', max: 8000 }) access_level?: string;
  @int({ optional: true, column: 'repeat' }) repeat?: number;
  @text({ optional: true, column: 'test_id', max: 8000 }) test_id?: string;
  @text({ optional: true, column: 'capture_mode', max: 8000 }) capture_mode?: string;
  @text({ optional: true, column: 'trace_id', max: 8000 }) trace_id?: string;
  @text({ optional: true, column: 'trace_status', max: 8000 }) trace_status?: string;
  @text({ optional: true, column: 'trace_match_method', max: 8000 }) trace_match_method?: string;
  @text({ optional: true, column: 'trace_confidence', max: 8000 }) trace_confidence?: string;
  @int({ optional: true, column: 'trace_candidates' }) trace_candidates?: number;
  @text({ optional: true, column: 'agent_name', max: 8000 }) agent_name?: string;
  @text({ optional: true, column: 'models_csv', max: 8000 }) models_csv?: string;
  @text({ optional: true, column: 'conversation_id', max: 8000 }) conversation_id?: string;
  @int({ optional: true, column: 'input_tokens' }) input_tokens?: number;
  @int({ optional: true, column: 'output_tokens' }) output_tokens?: number;
  @int({ optional: true, column: 'model_calls' }) model_calls?: number;
  @int({ optional: true, column: 'tool_calls' }) tool_calls?: number;
  @int({ optional: true, column: 'agent_errors' }) agent_errors?: number;
  @date({ optional: true, column: 'agent_start_utc' }) agent_start_utc?: Date;
  @date({ optional: true, column: 'agent_end_utc' }) agent_end_utc?: Date;
  @decimal({ optional: true, column: 'client_ms' }) client_ms?: number;
  @decimal({ optional: true, column: 'agent_ms' }) agent_ms?: number;
  @decimal({ optional: true, column: 'model_ms' }) model_ms?: number;
  @decimal({ optional: true, column: 'tool_ms' }) tool_ms?: number;
  @decimal({ optional: true, column: 'dax_ms' }) dax_ms?: number;
  @decimal({ optional: true, column: 'dax_cpu_ms' }) dax_cpu_ms?: number;
  @decimal({ optional: true, column: 'other_agent_ms' }) other_agent_ms?: number;
  @decimal({ optional: true, column: 'client_overhead_ms' }) client_overhead_ms?: number;
  @int({ optional: true, column: 'dax_queries' }) dax_queries?: number;
  @text({ optional: true, column: 'dax_status', max: 8000 }) dax_status?: string;
  @text({ optional: true, column: 'dax_match_method', max: 8000 }) dax_match_method?: string;
  @text({ optional: true, column: 'dax_confidence', max: 8000 }) dax_confidence?: string;
  @text({ optional: true, column: 'semantic_models_csv', max: 8000 }) semantic_models_csv?: string;
  @boolean({ optional: true, column: 'certified_model_hit' }) certified_model_hit?: boolean;
  @boolean({ optional: true, column: 'decoy_model_hit' }) decoy_model_hit?: boolean;
  @text({ optional: true, column: 'otel_prompt_text', max: 8000 }) otel_prompt_text?: string;
  @text({ optional: true, column: 'otel_response_text', max: 8000 }) otel_response_text?: string;
  @boolean({ optional: true, column: 'prompt_matches_answer' }) prompt_matches_answer?: boolean;
  @boolean({ optional: true, column: 'response_matches_answer' }) response_matches_answer?: boolean;
  @boolean({ optional: true, column: 'messages_truncated' }) messages_truncated?: boolean;
  @date({ optional: true, column: 'loaded_utc' }) loaded_utc?: Date;
}

@role('authenticated', ['read'])
@entity()
export class trace_spans extends Source({ schema: 'dbo', table: 'trace_spans', primaryKey: [] }) {
  @text({ column: 'span_row_id', max: 8000 }) span_row_id!: string;
  @text({ column: 'answer_id', max: 8000 }) answer_id!: string;
  @text({ column: 'run_id', max: 8000 }) run_id!: string;
  @text({ column: 'target', max: 8000 }) target!: string;
  @text({ optional: true, column: 'trace_id', max: 8000 }) trace_id?: string;
  @text({ optional: true, column: 'layer', max: 8000 }) layer?: string;
  @text({ optional: true, column: 'name', max: 8000 }) name?: string;
  @date({ optional: true, column: 'start_utc' }) start_utc?: Date;
  @date({ optional: true, column: 'end_utc' }) end_utc?: Date;
  @decimal({ optional: true, column: 'offset_ms' }) offset_ms?: number;
  @decimal({ optional: true, column: 'duration_ms' }) duration_ms?: number;
  @text({ optional: true, column: 'parent_id', max: 8000 }) parent_id?: string;
  @text({ optional: true, column: 'status', max: 8000 }) status?: string;
  @text({ optional: true, column: 'match_method', max: 8000 }) match_method?: string;
  @text({ optional: true, column: 'confidence', max: 8000 }) confidence?: string;
  @text({ optional: true, column: 'detail', max: 8000 }) detail?: string;
  @decimal({ optional: true, column: 'cpu_ms' }) cpu_ms?: number;
  @int({ optional: true, column: 'input_tokens' }) input_tokens?: number;
  @int({ optional: true, column: 'output_tokens' }) output_tokens?: number;
  @boolean({ optional: true, column: 'is_decoy' }) is_decoy?: boolean;
  @date({ optional: true, column: 'loaded_utc' }) loaded_utc?: Date;
}

@role('authenticated', ['read'])
@entity()
export class telemetry_health extends Source({ schema: 'dbo', table: 'telemetry_health', primaryKey: [] }) {
  @text({ column: 'health_id', max: 8000 }) health_id!: string;
  @text({ column: 'run_id', max: 8000 }) run_id!: string;
  @text({ column: 'target', max: 8000 }) target!: string;
  @text({ optional: true, column: 'capture_mode', max: 8000 }) capture_mode?: string;
  @int({ optional: true, column: 'turns' }) turns?: number;
  @int({ optional: true, column: 'traces_linked' }) traces_linked?: number;
  @int({ optional: true, column: 'traces_ambiguous' }) traces_ambiguous?: number;
  @int({ optional: true, column: 'traces_pending' }) traces_pending?: number;
  @int({ optional: true, column: 'traces_none' }) traces_none?: number;
  @int({ optional: true, column: 'method_conversation_id' }) method_conversation_id?: number;
  @int({ optional: true, column: 'method_prompt_user_window' }) method_prompt_user_window?: number;
  @int({ optional: true, column: 'method_prompt_window' }) method_prompt_window?: number;
  @int({ optional: true, column: 'method_user_window' }) method_user_window?: number;
  @int({ optional: true, column: 'method_window_only' }) method_window_only?: number;
  @int({ optional: true, column: 'dax_linked_turns' }) dax_linked_turns?: number;
  @int({ optional: true, column: 'dax_queries' }) dax_queries?: number;
  @int({ optional: true, column: 'dax_ambiguous' }) dax_ambiguous?: number;
  @int({ optional: true, column: 'decoy_hits' }) decoy_hits?: number;
  @date({ optional: true, column: 'otel_latest_utc' }) otel_latest_utc?: Date;
  @date({ optional: true, column: 'dax_latest_utc' }) dax_latest_utc?: Date;
  @decimal({ optional: true, column: 'otel_lag_min' }) otel_lag_min?: number;
  @decimal({ optional: true, column: 'dax_lag_min' }) dax_lag_min?: number;
  @text({ optional: true, column: 'status', max: 8000 }) status?: string;
  @text({ optional: true, column: 'message', max: 8000 }) message?: string;
  @date({ optional: true, column: 'committed_utc' }) committed_utc?: Date;
}
