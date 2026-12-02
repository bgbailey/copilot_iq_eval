import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { COLUMNS } from '../../overlay/src/eval/generated/contract.ts';
import {
  APP_TABLES,
  camelCase,
  pascalCase,
  prepareGeneration,
} from '../../scripts/generate-entities.mjs';
import {
  apply,
  detectSemanticModelConnectors,
  parseRayfinServices,
} from '../../scripts/apply-overlay.mjs';

const METADATA_EXAMPLE = fileURLToPath(new URL('../../connectors/evals/metadata.example.json', import.meta.url));
const REVIEW_NOTE_ENTITY = fileURLToPath(new URL('../../baas/data/ReviewNote.ts', import.meta.url));
const FUNCTIONS_APP = fileURLToPath(new URL('../../baas/functions/function_app.ts', import.meta.url));
const FUNCTIONS_FALLBACK_PKG = fileURLToPath(new URL('../../baas/functions/package.json', import.meta.url));
const SCRATCH_DIR = fileURLToPath(new URL('./.scratch-entities', import.meta.url));

test('camelCase and pascalCase follow Rayfin entity naming conventions', () => {
  assert.equal(camelCase('RunId'), 'runId');
  assert.equal(camelCase('LatencyP95Ms'), 'latencyP95Ms');
  assert.equal(camelCase('FirstDaxOffsetMs'), 'firstDaxOffsetMs');
  assert.equal(pascalCase('evals'), 'Evals');
  assert.equal(pascalCase('EvalResult'), 'EvalResult');
});

test('prepareGeneration validates metadata.example.json and generates all 5 read-only entities', () => {
  const outDir = join(SCRATCH_DIR, 'out');
  const plan = prepareGeneration({
    metadata: METADATA_EXAMPLE,
    out: outDir,
    connector: 'evals',
  });

  assert.equal(plan.entities.length, APP_TABLES.length);
  assert.deepEqual(
    plan.entities.map((e) => e.className),
    APP_TABLES,
  );
  assert.match(plan.schema, /connector: 'fabric-sqlanalytics'/);
  assert.match(plan.schema, /operations: \['read'\]/);
  assert.match(plan.schema, /export type EvalsSchema = GraphQLBackedConnector</);

  for (const entity of plan.entities) {
    assert.match(entity.text, /@role\('authenticated', \['read'\]\)/);
    assert.match(entity.text, /@entity\(\)/);
    const requiredProps = Object.keys(COLUMNS[entity.className] ?? {});
    for (const prop of requiredProps) {
      assert.ok(
        entity.fields.includes(prop),
        `Entity ${entity.className} missing contract field ${prop}`,
      );
    }
  }
});

test('prepareGeneration rejects missing tables, missing columns, and incompatible SQL types', () => {
  mkdirSync(SCRATCH_DIR, { recursive: true });
  try {
    const baseMeta = JSON.parse(readFileSync(METADATA_EXAMPLE, 'utf8'));

    // 1. Missing required table
    const missingTablePath = join(SCRATCH_DIR, 'missing-table.json');
    const missingTableMeta = {
      schemas: [
        {
          schemaName: 'dbo',
          tables: baseMeta.schemas[0].tables.filter((t) => t.tableName !== 'EvalEvent'),
        },
      ],
    };
    writeFileSync(missingTablePath, JSON.stringify(missingTableMeta), 'utf8');
    assert.throws(
      () => prepareGeneration({ metadata: missingTablePath, out: SCRATCH_DIR }),
      /metadata\.json has no table\(s\) EvalEvent/,
    );

    // 2. Missing required column
    const missingColPath = join(SCRATCH_DIR, 'missing-col.json');
    const missingColMeta = structuredClone(baseMeta);
    const evalRunTable = missingColMeta.schemas[0].tables.find((t) => t.tableName === 'EvalRun');
    evalRunTable.columns = evalRunTable.columns.filter((c) => c.columnName !== 'RunId');
    writeFileSync(missingColPath, JSON.stringify(missingColMeta), 'utf8');
    assert.throws(
      () => prepareGeneration({ metadata: missingColPath, out: SCRATCH_DIR }),
      /missing required column EvalRun\.RunId/,
    );

    // 3. Incompatible SQL dataType
    const badTypePath = join(SCRATCH_DIR, 'bad-type.json');
    const badTypeMeta = structuredClone(baseMeta);
    const evalResultTable = badTypeMeta.schemas[0].tables.find((t) => t.tableName === 'EvalResult');
    const passCol = evalResultTable.columns.find((c) => c.columnName === 'LatencyMs');
    passCol.dataType = 'varchar';
    writeFileSync(badTypePath, JSON.stringify(badTypeMeta), 'utf8');
    assert.throws(
      () => prepareGeneration({ metadata: badTypePath, out: SCRATCH_DIR }),
      /Incompatible column mapping for EvalResult\.LatencyMs/,
    );
  } finally {
    rmSync(SCRATCH_DIR, { recursive: true, force: true });
  }
});

test('ReviewNote entity enforces read-only viewer role, admin+email mutation policy, and bounded @text({ max })', () => {
  const src = readFileSync(REVIEW_NOTE_ENTITY, 'utf8');
  assert.match(src, /@role\('authenticated', \['read'\]\)/);
  // Ordinary authenticated viewers must NOT have unrestricted create/update on ReviewNote.
  assert.doesNotMatch(src, /@role\('authenticated', \['read', 'create'/);
  assert.match(src, /claims\.role\.eq\('admin'\)\.and\(claims\.email\.eq\(item\.reviewer\)\)/);
  assert.match(src, /@entity\(\)/);
  const textCalls = [...src.matchAll(/@text\(([^)]*)\)/g)];
  assert.ok(textCalls.length >= 4, 'Expected at least 4 @text() columns on ReviewNote');
  for (const match of textCalls) {
    assert.match(match[1], /\bmax:\s*[1-9]\d*\b/, `Unbounded @text(${match[1]}) breaks MSSQL GraphQL metadata`);
  }
});

test('UserDataFunctions template enforces fail-closed env allowlists, caller identity, Stage 3 params, and submitReviewNote', () => {
  assert.equal(existsSync(FUNCTIONS_FALLBACK_PKG), false, 'Incomplete fallback app/baas/functions/package.json must be removed');
  const src = readFileSync(FUNCTIONS_APP, 'utf8');
  for (const envVar of [
    'CFEVAL_ALLOWED_WORKSPACE_ID',
    'CFEVAL_ALLOWED_NOTEBOOK_IDS',
    'CFEVAL_ALLOWED_SQL_ENDPOINT_ID',
    'CFEVAL_OPERATOR_UPNS',
    'CFEVAL_APPROVER_UPNS',
  ]) {
    assert.ok(src.includes(envVar), `Expected function_app.ts to enforce ${envVar}`);
  }
  assert.match(src, /function extractAuthenticatedCaller\(/);
  assert.match(src, /execution_mode:\s*\{\s*value:\s*'live_copilot_chat',\s*type:\s*'string'\s*\}/);
  assert.match(src, /publish_to_eventhouse:\s*\{\s*value:\s*true,\s*type:\s*'bool'\s*\}/);
  assert.match(src, /udf\.func\(\s*'submitReviewNote'/);
  assert.match(src, /reviewer:\s*caller/);
  assert.match(src, /ctx\.getDataClient\(\)\.ReviewNote\.create\(/);
});

test('parseRayfinServices and apply-overlay --full-baas accurately reflect disabled vs enabled services and type ConnectorsRuntime', () => {
  const fullYml = [
    'services:',
    '  data:',
    '    enabled: true',
    '    dialect: mssql',
    '  functions:',
    '    enabled: true',
    '    path: packages/functions',
    '    auth:',
    '      type: application',
    'connectors:',
    '  - name: evals',
    '    type: fabric-sqlanalytics',
    '  - name: salesAnalytics',
    '    type: fabric-semanticmodel',
    '    auth:',
    '      type: delegated',
    '    version: "1"',
    '    operations:',
    '      - name: executeQuery',
    '',
  ].join('\n');
  assert.deepEqual(detectSemanticModelConnectors(fullYml), ['salesAnalytics']);
  assert.deepEqual(parseRayfinServices(fullYml), {
    data: { enabled: true, path: null, dialect: 'mssql' },
    functions: { enabled: true, path: 'packages/functions' },
  });

  // 1. Disabled services -> hasData: false, hasFunctions: false, no Data/Functions copied, typed ConnectorsRuntime.
  const disabledRoot = join(SCRATCH_DIR, 'rayfin-disabled-services');
  mkdirSync(join(disabledRoot, 'rayfin', 'connectors', 'evals'), { recursive: true });
  mkdirSync(join(disabledRoot, 'packages', 'frontend', 'src'), { recursive: true });
  try {
    const disabledYml = [
      'services:',
      '  data:',
      '    enabled: false',
      '  functions:',
      '    enabled: false',
      'connectors:',
      '  - name: evals',
      '    type: fabric-sqlanalytics',
      '',
    ].join('\n');
    writeFileSync(join(disabledRoot, 'rayfin', 'rayfin.yml'), disabledYml, 'utf8');
    writeFileSync(join(disabledRoot, 'rayfin', 'connectors', 'evals', 'metadata.json'), readFileSync(METADATA_EXAMPLE, 'utf8'), 'utf8');
    writeFileSync(join(disabledRoot, 'packages', 'frontend', 'src', 'App.tsx'), 'export default function App() { return null; }\n', 'utf8');

    const logs = [];
    const res = apply({ project: disabledRoot, fullBaas: true, log: (m) => logs.push(m) });
    assert.equal(res.hasData, false);
    assert.equal(res.hasFunctions, false);
    assert.deepEqual(res.semanticModelConnectors, []);
    assert.equal(existsSync(join(disabledRoot, 'packages', 'data', 'src', 'ReviewNote.ts')), false);
    assert.equal(existsSync(join(disabledRoot, 'packages', 'functions', 'src', 'function_app.ts')), false);
    const bindings = readFileSync(join(disabledRoot, 'packages', 'frontend', 'src', 'eval', 'baasBindings.ts'), 'utf8');
    assert.match(bindings, /import type \{ ConnectorsRuntime \} from '@microsoft\/rayfin-connectors';/);
    assert.match(bindings, /export const extraConnectorRuntimes: ConnectorsRuntime \| undefined = undefined;/);
    assert.match(bindings, /hasData: false,/);
    assert.match(bindings, /hasFunctions: false,/);
    assert.ok(logs.some((m) => m.includes('services.data')));
  } finally {
    rmSync(disabledRoot, { recursive: true, force: true });
  }

  // 2. services.functions.enabled: true without host.json fails fast instructing `npx rayfin functions init`.
  const missingHostRoot = join(SCRATCH_DIR, 'rayfin-missing-host');
  mkdirSync(join(missingHostRoot, 'rayfin', 'connectors', 'evals'), { recursive: true });
  mkdirSync(join(missingHostRoot, 'packages', 'frontend', 'src'), { recursive: true });
  try {
    writeFileSync(join(missingHostRoot, 'rayfin', 'rayfin.yml'), fullYml, 'utf8');
    writeFileSync(join(missingHostRoot, 'rayfin', 'connectors', 'evals', 'metadata.json'), readFileSync(METADATA_EXAMPLE, 'utf8'), 'utf8');
    writeFileSync(join(missingHostRoot, 'packages', 'frontend', 'src', 'App.tsx'), 'export default function App() { return null; }\n', 'utf8');

    assert.throws(
      () => apply({ project: missingHostRoot, fullBaas: true, log: () => {} }),
      /npx rayfin functions init/,
    );
    // Fail-fast occurs before writing overlay files.
    assert.equal(existsSync(join(missingHostRoot, 'packages', 'frontend', 'src', 'eval', 'baasBindings.ts')), false);
  } finally {
    rmSync(missingHostRoot, { recursive: true, force: true });
  }

  // 3. Enabled services with initialized functions (host.json + package.json) + semantic model package in package.json.
  const readyRoot = join(SCRATCH_DIR, 'rayfin-full-baas-app');
  mkdirSync(join(readyRoot, 'rayfin', 'connectors', 'evals'), { recursive: true });
  mkdirSync(join(readyRoot, 'rayfin', 'connectors', 'salesAnalytics'), { recursive: true });
  mkdirSync(join(readyRoot, 'packages', 'frontend', 'src'), { recursive: true });
  mkdirSync(join(readyRoot, 'packages', 'functions'), { recursive: true });
  try {
    writeFileSync(join(readyRoot, 'rayfin', 'rayfin.yml'), fullYml, 'utf8');
    writeFileSync(join(readyRoot, 'rayfin', 'connectors', 'evals', 'metadata.json'), readFileSync(METADATA_EXAMPLE, 'utf8'), 'utf8');
    writeFileSync(join(readyRoot, 'rayfin', 'connectors', 'salesAnalytics', 'schema.ts'), 'export const connectorConfig = {}; export type SalesAnalyticsSchema = Record<string, unknown>;\n', 'utf8');
    writeFileSync(join(readyRoot, 'packages', 'frontend', 'src', 'App.tsx'), 'export default function App() { return null; }\n', 'utf8');
    writeFileSync(join(readyRoot, 'packages', 'functions', 'host.json'), '{"version":"2.0"}\n', 'utf8');
    writeFileSync(join(readyRoot, 'packages', 'functions', 'package.json'), '{"name":"rayfin-functions"}\n', 'utf8');

    // First run WITHOUT @microsoft/rayfin-connector-fabric-semanticmodel in package.json -> warns & omits broken import.
    const warnLogs = [];
    const noPkgRes = apply({ project: readyRoot, fullBaas: true, log: (m) => warnLogs.push(m) });
    assert.equal(noPkgRes.hasData, true);
    assert.equal(noPkgRes.hasFunctions, true);
    assert.deepEqual(noPkgRes.semanticModelConnectors, []);
    assert.ok(warnLogs.some((m) => m.includes('@microsoft/rayfin-connector-fabric-semanticmodel')));
    const noPkgBindings = readFileSync(join(readyRoot, 'packages', 'frontend', 'src', 'eval', 'baasBindings.ts'), 'utf8');
    assert.doesNotMatch(noPkgBindings, /@microsoft\/rayfin-connector-fabric-semanticmodel/);
    assert.match(noPkgBindings, /export const extraConnectorRuntimes: ConnectorsRuntime \| undefined = undefined;/);
    assert.match(noPkgBindings, /callFunction<RawReviewNote>\('submitReviewNote'/);

    // Second run WITH @microsoft/rayfin-connector-fabric-semanticmodel in package.json -> wires connector + typed ConnectorsRuntime.
    writeFileSync(
      join(readyRoot, 'packages', 'frontend', 'package.json'),
      JSON.stringify({ dependencies: { '@microsoft/rayfin-connector-fabric-semanticmodel': '1.36.2' } }),
      'utf8',
    );
    const res = apply({ project: readyRoot, fullBaas: true, log: () => {} });
    assert.equal(res.fullBaas, true);
    assert.equal(res.hasData, true);
    assert.equal(res.hasFunctions, true);
    assert.deepEqual(res.semanticModelConnectors, ['salesAnalytics']);
    assert.ok(readFileSync(join(readyRoot, 'packages', 'data', 'src', 'ReviewNote.ts'), 'utf8').includes('class ReviewNote'));
    assert.ok(readFileSync(join(readyRoot, 'packages', 'functions', 'src', 'function_app.ts'), 'utf8').includes('AudienceType.Fabric'));
    const bindings = readFileSync(join(readyRoot, 'packages', 'frontend', 'src', 'eval', 'baasBindings.ts'), 'utf8');
    assert.match(bindings, /import type \{ ConnectorsRuntime \} from '@microsoft\/rayfin-connectors';/);
    assert.match(bindings, /export const extraConnectorRuntimes: ConnectorsRuntime \| undefined = \{ salesAnalytics: fabricSemanticModel\(\) \};/);
    assert.match(bindings, /salesAnalyticsConfig/);
    assert.match(bindings, /mode: 'full-baas'/);
    assert.match(bindings, /hasData: true,/);
    assert.match(bindings, /hasFunctions: true,/);
    assert.match(bindings, /callFunction<RawReviewNote>\('submitReviewNote'/);
  } finally {
    rmSync(SCRATCH_DIR, { recursive: true, force: true });
  }
});
