import { boolean, date, decimal, entity, int, role, text } from '@microsoft/rayfin-core';
import { Source } from '@microsoft/rayfin-connectors';

// Security boundary: this connector uses `auth.type: application` so reviewers can compare
// cross-access-level results (`full_access` vs `emea`). Deploy the Rayfin scorecard and `eval_lh`
// in a reviewer-only Fabric workspace — never grant restricted test accounts access to this app.
@role('authenticated', ['read'])
@entity()
export class eval_expected extends Source({ schema: 'dbo', table: 'eval_expected', primaryKey: [] }) {
  @text({ column: 'build_id', max: 8000 }) build_id!: string;
  @text({ column: 'test_id', max: 8000 }) test_id!: string;
  @text({ column: 'access_level', max: 8000 }) access_level!: string;
  @text({ optional: true, column: 'question_profile', max: 8000 }) question_profile?: string;
  @text({ optional: true, column: 'model', max: 8000 }) model?: string;
  @decimal({ optional: true, column: 'truth_value' }) truth_value?: number;
  @text({ optional: true, column: 'truth_dax', max: 8000 }) truth_dax?: string;
  @text({ optional: true, column: 'expected_doc_slug', max: 8000 }) expected_doc_slug?: string;
  @text({ optional: true, column: 'forbidden_doc_slugs', max: 8000 }) forbidden_doc_slugs?: string;
  @text({ optional: true, column: 'expected_tool', max: 8000 }) expected_tool?: string;
  @date({ optional: true, column: 'built_utc' }) built_utc?: Date;
}

@role('authenticated', ['read'])
@entity()
export class eval_runs extends Source({ schema: 'dbo', table: 'eval_runs', primaryKey: [] }) {
  @text({ column: 'run_id', max: 8000 }) run_id!: string;
  @text({ optional: true, column: 'build_id', max: 8000 }) build_id?: string;
  @text({ column: 'access_level', max: 8000 }) access_level!: string;
  @int({ optional: true, column: 'repeat' }) repeat?: number;
  @date({ optional: true, column: 'started_utc' }) started_utc?: Date;
  @text({ optional: true, column: 'agent_id', max: 8000 }) agent_id?: string;
  @text({ optional: true, column: 'dataset', max: 8000 }) dataset?: string;
  @text({ optional: true, column: 'cli_version', max: 8000 }) cli_version?: string;
  @text({ optional: true, column: 'judge_backend', max: 8000 }) judge_backend?: string;
  @text({ optional: true, column: 'judge_model', max: 8000 }) judge_model?: string;
  @int({ optional: true, column: 'items' }) items?: number;
  @int({ optional: true, column: 'passed' }) passed?: number;
  @boolean({ optional: true, column: 'complete' }) complete?: boolean;
  @text({ optional: true, column: 'telemetry_mode', max: 8000 }) telemetry_mode?: string;
  @text({ optional: true, column: 'monitoring_status', max: 8000 }) monitoring_status?: string;
}

@role('authenticated', ['read'])
@entity()
export class eval_items extends Source({ schema: 'dbo', table: 'eval_items', primaryKey: [] }) {
  @text({ column: 'run_id', max: 8000 }) run_id!: string;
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
  @text({ optional: true, column: 'artifact_audit_status', max: 8000 }) artifact_audit_status?: string;
  @text({ optional: true, column: 'correlation_status', max: 8000 }) correlation_status?: string;
  @decimal({ optional: true, column: 'acquisition_ms' }) acquisition_ms?: number;
  @decimal({ optional: true, column: 'attributed_fabric_dax_ms' }) attributed_fabric_dax_ms?: number;
  @decimal({ optional: true, column: 'fabric_cpu_ms' }) fabric_cpu_ms?: number;
  @decimal({ optional: true, column: 'non_dax_turn_elapsed_ms' }) non_dax_turn_elapsed_ms?: number;
}

@role('authenticated', ['read'])
@entity()
export class eval_scores extends Source({ schema: 'dbo', table: 'eval_scores', primaryKey: [] }) {
  @text({ column: 'run_id', max: 8000 }) run_id!: string;
  @text({ column: 'access_level', max: 8000 }) access_level!: string;
  @int({ optional: true, column: 'repeat' }) repeat?: number;
  @text({ column: 'test_id', max: 8000 }) test_id!: string;
  @text({ column: 'evaluator', max: 8000 }) evaluator!: string;
  @decimal({ optional: true, column: 'score' }) score?: number;
  @decimal({ optional: true, column: 'threshold' }) threshold?: number;
  @text({ optional: true, column: 'result', max: 8000 }) result?: string;
  @text({ optional: true, column: 'reason', max: 8000 }) reason?: string;
  @text({ optional: true, column: 'layer', max: 8000 }) layer?: string;
}

@role('authenticated', ['read'])
@entity()
export class eval_spans extends Source({ schema: 'dbo', table: 'eval_spans', primaryKey: [] }) {
  @text({ column: 'run_id', max: 8000 }) run_id!: string;
  @text({ column: 'access_level', max: 8000 }) access_level!: string;
  @int({ optional: true, column: 'repeat' }) repeat?: number;
  @text({ column: 'test_id', max: 8000 }) test_id!: string;
  @text({ column: 'span_id', max: 8000 }) span_id!: string;
  @text({ optional: true, column: 'parent_span_id', max: 8000 }) parent_span_id?: string;
  @int({ optional: true, column: 'span_order' }) span_order?: number;
  @text({ optional: true, column: 'layer', max: 8000 }) layer?: string;
  @text({ optional: true, column: 'span_kind', max: 8000 }) span_kind?: string;
  @text({ optional: true, column: 'artifact_name', max: 8000 }) artifact_name?: string;
  @text({ optional: true, column: 'artifact_id_or_url', max: 8000 }) artifact_id_or_url?: string;
  @text({ optional: true, column: 'operation', max: 8000 }) operation?: string;
  @text({ optional: true, column: 'status', max: 8000 }) status?: string;
  @text({ optional: true, column: 'correlation_status', max: 8000 }) correlation_status?: string;
  @date({ optional: true, column: 'started_utc' }) started_utc?: Date;
  @date({ optional: true, column: 'ended_utc' }) ended_utc?: Date;
  @decimal({ optional: true, column: 'duration_ms' }) duration_ms?: number;
  @decimal({ optional: true, column: 'cpu_time_ms' }) cpu_time_ms?: number;
  @text({ optional: true, column: 'executing_user', max: 8000 }) executing_user?: string;
  @text({ optional: true, column: 'detail_preview', max: 8000 }) detail_preview?: string;
  @text({ optional: true, column: 'detail_sha256', max: 8000 }) detail_sha256?: string;
  @boolean({ optional: true, column: 'is_truncated' }) is_truncated?: boolean;
}
