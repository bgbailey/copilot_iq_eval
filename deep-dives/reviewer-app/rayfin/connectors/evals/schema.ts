import type { GraphQLBackedConnector } from '@microsoft/rayfin-connector-fabric-graphql';
import type { ConnectorConfig } from '@microsoft/rayfin-connectors';

import type { answers, checks, expected, runs } from './entities.js';

export type { answers, checks, expected, runs } from './entities.js';

export const connectorConfig = {
  connector: 'fabric-sqlanalytics',
  operations: ['read'],
  entities: {
    runs: [
      'run_slice_id',
      'run_id',
      'build_id',
      'target',
      'agent_variant',
      'capture_mode',
      'source_capture_id',
      'access_level',
      'repeat',
      'started_utc',
      'scored_utc',
      'agent_id',
      'dataset',
      'suite_sha256',
      'cli_version',
      'judge_backend',
      'judge_model',
      'items',
      'passed',
      'complete',
      'gate_pass_rate',
      'gate_threshold',
      'gate_passed',
      'committed_utc',
    ],
    answers: [
      'answer_id',
      'run_slice_id',
      'run_id',
      'target',
      'capture_mode',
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
      'citations_count',
      'cited_sources_csv',
      'source_audit_status',
      'failed_checks_csv',
    ],
    checks: [
      'check_id',
      'answer_id',
      'run_slice_id',
      'run_id',
      'target',
      'access_level',
      'repeat',
      'test_id',
      'check_name',
      'check_layer',
      'score',
      'threshold',
      'result',
      'reason',
    ],
    expected: [
      'expected_id',
      'build_id',
      'test_id',
      'access_level',
      'question_profile',
      'model',
      'truth_value',
      'truth_dax',
      'expected_doc_slug',
      'forbidden_doc_slugs',
      'required_terms',
      'built_utc',
    ],
  },
} as const satisfies ConnectorConfig;

export type EvalsSchema = GraphQLBackedConnector<
  {
    runs: typeof runs;
    answers: typeof answers;
    checks: typeof checks;
    expected: typeof expected;
  },
  typeof connectorConfig
>;
