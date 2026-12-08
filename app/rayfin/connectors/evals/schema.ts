import type { GraphQLBackedConnector } from '@microsoft/rayfin-connector-fabric-graphql';
import type { ConnectorConfig } from '@microsoft/rayfin-connectors';

import type {
  eval_expected,
  eval_items,
  eval_runs,
  eval_scores,
  eval_spans,
} from './entities.js';

export type {
  eval_expected,
  eval_items,
  eval_runs,
  eval_scores,
  eval_spans,
} from './entities.js';

export const connectorConfig = {
  connector: 'fabric-sqlanalytics',
  operations: ['read'],
  entities: {
    eval_expected: [
      'build_id',
      'test_id',
      'access_level',
      'question_profile',
      'model',
      'truth_value',
      'truth_dax',
      'expected_doc_slug',
      'forbidden_doc_slugs',
      'expected_tool',
      'built_utc',
    ],
    eval_runs: [
      'run_id',
      'build_id',
      'access_level',
      'repeat',
      'started_utc',
      'agent_id',
      'dataset',
      'cli_version',
      'judge_backend',
      'judge_model',
      'items',
      'passed',
      'complete',
      'telemetry_mode',
      'monitoring_status',
    ],
    eval_items: [
      'run_id',
      'access_level',
      'repeat',
      'test_id',
      'category',
      'question_profile',
      'prompt',
      'expected_response',
      'response',
      'status',
      'passed',
      'error',
      'artifact_audit_status',
      'correlation_status',
      'acquisition_ms',
      'attributed_fabric_dax_ms',
      'fabric_cpu_ms',
      'non_dax_turn_elapsed_ms',
    ],
    eval_scores: [
      'run_id',
      'access_level',
      'repeat',
      'test_id',
      'evaluator',
      'score',
      'threshold',
      'result',
      'reason',
      'layer',
    ],
    eval_spans: [
      'run_id',
      'access_level',
      'repeat',
      'test_id',
      'span_id',
      'parent_span_id',
      'span_order',
      'layer',
      'span_kind',
      'artifact_name',
      'artifact_id_or_url',
      'operation',
      'status',
      'correlation_status',
      'started_utc',
      'ended_utc',
      'duration_ms',
      'cpu_time_ms',
      'executing_user',
      'detail_preview',
      'detail_sha256',
      'is_truncated',
    ],
  },
} as const satisfies ConnectorConfig;

export type EvalsSchema = GraphQLBackedConnector<
  {
    eval_expected: typeof eval_expected;
    eval_runs: typeof eval_runs;
    eval_items: typeof eval_items;
    eval_scores: typeof eval_scores;
    eval_spans: typeof eval_spans;
  },
  typeof connectorConfig
>;
