import type { GraphQLBackedConnector } from '@microsoft/rayfin-connector-fabric-graphql';
import type { ConnectorConfig } from '@microsoft/rayfin-connectors';

import type { eval_expected, eval_items, eval_runs, eval_scores } from './entities.js';

export type { eval_expected, eval_items, eval_runs, eval_scores } from './entities.js';

export const connectorConfig = {
  connector: 'fabric-sqlanalytics',
  operations: ['read'],
  entities: {
    eval_expected: ['build_id', 'test_id', 'access_level', 'model', 'truth_value', 'truth_dax', 'built_utc'],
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
    ],
    eval_items: [
      'run_id',
      'access_level',
      'repeat',
      'test_id',
      'category',
      'prompt',
      'expected_response',
      'response',
      'status',
      'passed',
      'error',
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
    ],
  },
} as const satisfies ConnectorConfig;

export type EvalsSchema = GraphQLBackedConnector<
  {
    eval_expected: typeof eval_expected;
    eval_runs: typeof eval_runs;
    eval_items: typeof eval_items;
    eval_scores: typeof eval_scores;
  },
  typeof connectorConfig
>;
