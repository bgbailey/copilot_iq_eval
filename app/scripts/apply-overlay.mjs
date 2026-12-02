#!/usr/bin/env node
// Apply the evaluation scorecard to a Rayfin (Fabric Apps) project created with
// `npm create @microsoft/rayfin@1.36.2`. Copies src/eval and the sample data, points
// src/eval/connectorSchema.ts at rayfin/connectors/<connector>/schema.ts, replaces App.tsx
// (the original is kept as App.template.tsx). Metadata and app columns must pass preflight
// before any project file is written.
//
// Pass `--full-baas` to also install Rayfin Data (`ReviewNote`), UserDataFunctions
// (`triggerNotebookRun`, `getNotebookJobStatus`, `syncSqlEndpoint`, `submitReviewNote`), and wire live
// `src/eval/baasBindings.ts` strictly for services that are actually enabled and initialized.
//
//   node <accelerator>/app/scripts/apply-overlay.mjs --project <your Rayfin app> [--connector evals] [--keep-app] [--full-baas]
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pascalCase, prepareGeneration, writeGeneration } from './generate-entities.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OVERLAY = resolve(HERE, '..', 'overlay');
const BAAS = resolve(HERE, '..', 'baas');
const SEMANTIC_MODEL_PKG = '@microsoft/rayfin-connector-fabric-semanticmodel';

export function findFrontend(project) {
  for (const candidate of [join(project, 'packages', 'frontend'), join(project, 'frontend'), project]) {
    if (existsSync(join(candidate, 'src'))) return candidate;
  }
  throw new Error(`No frontend src/ folder found under ${project}`);
}

export function detectDataDir(project) {
  if (existsSync(join(project, 'packages', 'data'))) return join(project, 'packages', 'data', 'src');
  if (existsSync(join(project, 'rayfin', 'data'))) return join(project, 'rayfin', 'data');
  if (existsSync(join(project, 'packages', 'frontend'))) return join(project, 'packages', 'data', 'src');
  return join(project, 'rayfin', 'data');
}

export function detectFunctionsDir(project) {
  if (existsSync(join(project, 'packages', 'functions'))) return join(project, 'packages', 'functions', 'src');
  if (existsSync(join(project, 'rayfin', 'functions'))) return join(project, 'rayfin', 'functions', 'src');
  if (existsSync(join(project, 'packages', 'frontend'))) return join(project, 'packages', 'functions', 'src');
  return join(project, 'rayfin', 'functions', 'src');
}

function unquoteYaml(val) {
  const trimmed = String(val ?? '').replace(/\s+#.*$/, '').trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/** Zero-dependency parser for `services.data` and `services.functions` in rayfin/rayfin.yml. */
export function parseRayfinServices(rayfinYmlText) {
  const result = {
    data: { enabled: false, path: null, dialect: null },
    functions: { enabled: false, path: null },
  };
  const lines = String(rayfinYmlText ?? '').split(/\r?\n/);
  let inServices = false;
  let serviceNameIndent = -1;
  let currentService = null;
  let servicePropIndent = -1;

  for (const rawLine of lines) {
    const line = rawLine.replace(/\t/g, '  ');
    if (/^\s*(#.*)?$/.test(line)) continue;
    if (/^[A-Za-z0-9_-]+\s*:/.test(line)) {
      inServices = /^services\s*:/.test(line);
      serviceNameIndent = -1;
      currentService = null;
      servicePropIndent = -1;
      continue;
    }
    if (!inServices) continue;

    const indent = line.length - line.trimStart().length;
    const trimmed = line.trimStart();

    if (serviceNameIndent === -1) serviceNameIndent = indent;
    if (indent === serviceNameIndent) {
      const svcMatch = trimmed.match(/^([A-Za-z0-9_-]+)\s*:/);
      currentService = svcMatch ? svcMatch[1] : null;
      servicePropIndent = -1;
      continue;
    }

    if ((currentService === 'data' || currentService === 'functions') && indent > serviceNameIndent) {
      if (servicePropIndent === -1) servicePropIndent = indent;
      if (indent === servicePropIndent) {
        const propMatch = trimmed.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
        if (!propMatch) continue;
        const key = propMatch[1];
        const value = unquoteYaml(propMatch[2]);
        if (key === 'enabled') {
          result[currentService].enabled = value.toLowerCase() === 'true';
        } else if (key === 'path' && value) {
          result[currentService].path = value;
        } else if (currentService === 'data' && key === 'dialect' && value) {
          result.data.dialect = value;
        }
      }
    }
  }
  return result;
}

function resolveSafeProjectSubpath(projectRoot, relPath, label) {
  const normalized = String(relPath ?? '').trim();
  if (!normalized || isAbsolute(normalized)) {
    throw new Error(`Invalid ${label} in rayfin/rayfin.yml: expected a relative path inside the project.`);
  }
  const target = resolve(projectRoot, normalized);
  const rel = relative(projectRoot, target);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`Invalid ${label} in rayfin/rayfin.yml: path "${normalized}" escapes the project root.`);
  }
  return target;
}

function resolveDataDir(projectRoot, configuredPath) {
  if (configuredPath) {
    const base = resolveSafeProjectSubpath(projectRoot, configuredPath, 'services.data.path');
    if (existsSync(join(base, 'src')) || existsSync(join(base, 'package.json'))) {
      return join(base, 'src');
    }
    return base;
  }
  return detectDataDir(projectRoot);
}

function resolveFunctionsDirs(projectRoot, configuredPath) {
  if (configuredPath) {
    const functionsRootDir = resolveSafeProjectSubpath(projectRoot, configuredPath, 'services.functions.path');
    return { functionsRootDir, functionsSrcDir: join(functionsRootDir, 'src') };
  }
  const functionsSrcDir = detectFunctionsDir(projectRoot);
  return { functionsRootDir: dirname(functionsSrcDir), functionsSrcDir };
}

export function hasPackageDependency(projectRoot, frontendDir, packageName) {
  const candidates = [...new Set([join(frontendDir, 'package.json'), join(projectRoot, 'package.json')])];
  for (const pkgPath of candidates) {
    if (!existsSync(pkgPath)) continue;
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
      for (const section of ['dependencies', 'devDependencies', 'peerDependencies']) {
        if (pkg?.[section] && typeof pkg[section] === 'object' && Object.prototype.hasOwnProperty.call(pkg[section], packageName)) {
          return true;
        }
      }
    } catch {
      // Ignore malformed manifests; treat dependency as absent.
    }
  }
  return false;
}

/** Zero-dependency parser for the top-level `connectors:` section of rayfin/rayfin.yml. */
export function detectSemanticModelConnectors(rayfinYmlText) {
  const lines = String(rayfinYmlText ?? '').split(/\r?\n/);
  let inConnectors = false;
  let connectorDashIndent = -1;
  let itemPropIndent = -1;
  let current = null;
  const entries = [];

  const flush = () => {
    if (current && current.name && current.type === 'fabric-semanticmodel') {
      entries.push(current.name);
    }
    current = null;
    itemPropIndent = -1;
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/\t/g, '  ');
    if (/^\s*(#.*)?$/.test(line)) continue;
    if (/^[A-Za-z0-9_-]+\s*:/.test(line)) {
      if (inConnectors) flush();
      inConnectors = /^connectors\s*:/.test(line);
      connectorDashIndent = -1;
      continue;
    }
    if (!inConnectors) continue;

    const indent = line.length - line.trimStart().length;
    const trimmed = line.trimStart();

    if (trimmed.startsWith('-')) {
      if (connectorDashIndent === -1) connectorDashIndent = indent;
      // Only start a new connector at the connector list's indent level (ignore nested lists like operations: - name: executeQuery).
      if (indent === connectorDashIndent) {
        flush();
        current = {};
        const inlineMatch = trimmed.match(/^-\s+([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
        if (inlineMatch) {
          itemPropIndent = line.indexOf(inlineMatch[1]);
          if (inlineMatch[1] === 'name' || inlineMatch[1] === 'type') {
            current[inlineMatch[1]] = unquoteYaml(inlineMatch[2]);
          }
        }
      }
      continue;
    }

    // Only capture direct properties of the connector object (ignore nested blocks such as auth.type: delegated).
    if (current && connectorDashIndent >= 0 && indent > connectorDashIndent) {
      if (itemPropIndent === -1) itemPropIndent = indent;
      if (indent === itemPropIndent) {
        const propMatch = trimmed.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
        if (propMatch && (propMatch[1] === 'name' || propMatch[1] === 'type')) {
          current[propMatch[1]] = unquoteYaml(propMatch[2]);
        }
      }
    }
  }
  flush();
  return [...new Set(entries)].filter((name) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name));
}

function toPosixRelative(fromDir, toPath) {
  let rel = relative(fromDir, toPath).split(sep).join('/');
  if (!rel.startsWith('.')) rel = `./${rel}`;
  return rel;
}

export function renderFullBaasBindings({
  evalDir,
  projectRoot,
  frontendDir = projectRoot,
  semanticModelConnectors = [],
  hasData = false,
  hasFunctions = false,
  hasSemanticModelPackage = hasPackageDependency(projectRoot, frontendDir, SEMANTIC_MODEL_PKG),
}) {
  const wiredConnectors = [];
  const missingSchemaConnectors = [];
  const missingPackageConnectors = [];

  for (const name of semanticModelConnectors) {
    const schemaPath = join(projectRoot, 'rayfin', 'connectors', name, 'schema.ts');
    if (!existsSync(schemaPath)) {
      missingSchemaConnectors.push(name);
      continue;
    }
    if (!hasSemanticModelPackage) {
      missingPackageConnectors.push(name);
      continue;
    }
    const importPath = toPosixRelative(evalDir, join(projectRoot, 'rayfin', 'connectors', name, 'schema'));
    wiredConnectors.push({ name, importPath, schemaType: `${pascalCase(name)}Schema` });
  }

  const dataEnabled = Boolean(hasData);
  const functionsEnabled = Boolean(hasFunctions);
  const hasSemanticModels = wiredConnectors.length > 0;
  const hasAny = dataEnabled || functionsEnabled || hasSemanticModels;

  const lines = [
    '// Full-BaaS capability bindings generated by apply-overlay.mjs --full-baas.',
    '// Reflects only services enabled and initialized in rayfin/rayfin.yml and package.json.',
    "import type { ConnectorsRuntime } from '@microsoft/rayfin-connectors';",
  ];

  if (hasSemanticModels) {
    lines.push(`import { fabricSemanticModel } from '${SEMANTIC_MODEL_PKG}';`);
    for (const c of wiredConnectors) {
      lines.push(`import { connectorConfig as ${c.name}Config, type ${c.schemaType} } from '${c.importPath}';`);
    }
  }

  lines.push(
    '',
    "export type ReviewNoteStatusValue = 'approved' | 'needs_model_fix' | 'investigating';",
    '',
    'export interface RawReviewNote {',
    '  id: string;',
    '  runId: string;',
    '  questionId?: string | null;',
    '  status: ReviewNoteStatusValue;',
    '  comment: string;',
    '  reviewer: string;',
    '  createdAt: string | Date;',
    '}',
    '',
    'export interface CreateReviewNoteInput {',
    '  runId: string;',
    '  questionId?: string | null;',
    '  status: ReviewNoteStatusValue;',
    '  comment: string;',
    '}',
    '',
    'export interface RawDaxExecutionResult {',
    "  status: 'success' | 'error' | 'unavailable';",
    '  columns?: string[];',
    '  rows?: unknown[][];',
    '  durationMs?: number;',
    '  error?: string;',
    '}',
    '',
    'export interface TriggerNotebookInput {',
    '  workspaceId: string;',
    '  notebookId: string;',
    '  notebookName: string;',
    '  goldenSet?: string;',
    '}',
    '',
    'export interface RawNotebookTriggerResult {',
    '  jobInstanceId: string;',
    "  status: 'NotStarted' | 'InProgress' | 'Completed' | 'Failed';",
    '  location?: string;',
    '  detail?: string;',
    '}',
    '',
    'export interface NotebookJobStatusInput {',
    '  workspaceId: string;',
    '  notebookId: string;',
    '  jobInstanceId: string;',
    '  notebookName: string;',
    '}',
    '',
    'export interface RawNotebookJobStatusResult {',
    '  jobInstanceId: string;',
    "  status: 'NotStarted' | 'InProgress' | 'Completed' | 'Failed';",
    '  startTimeUtc?: string;',
    '  endTimeUtc?: string;',
    '  failureReason?: string;',
    '}',
    '',
    'export interface SyncSqlInput {',
    '  workspaceId: string;',
    '  sqlEndpointId: string;',
    '  timeoutMinutes?: number;',
    '}',
    '',
    'export interface RawSqlSyncResult {',
    "  status: 'Succeeded' | 'Submitted' | 'Error';",
    '  operationId?: string;',
    '  message?: string;',
    '}',
    '',
    'export interface BaasBridge {',
    "  readonly mode: 'minimal' | 'full-baas';",
    '  readonly hasData: boolean;',
    '  readonly hasFunctions: boolean;',
    '  readonly semanticModelConnectors: readonly string[];',
    '  listReviewNotes?: (runId?: string, questionId?: string | null) => Promise<RawReviewNote[]>;',
    '  createReviewNote?: (input: CreateReviewNoteInput) => Promise<RawReviewNote>;',
    '  executeSemanticModelDax?: (modelName: string, dax: string) => Promise<RawDaxExecutionResult>;',
    '  invokeTriggerNotebookRun?: (params: TriggerNotebookInput) => Promise<RawNotebookTriggerResult>;',
    '  invokeGetNotebookJobStatus?: (params: NotebookJobStatusInput) => Promise<RawNotebookJobStatusResult>;',
    '  invokeSyncSqlEndpoint?: (params: SyncSqlInput) => Promise<RawSqlSyncResult>;',
    '}',
    '',
  );

  if (hasSemanticModels) {
    lines.push(`export type ExtraConnectorsSchema = { ${wiredConnectors.map((c) => `${c.name}: ${c.schemaType}`).join('; ')} };`);
    lines.push(`export const extraConnectors = { ${wiredConnectors.map((c) => `${c.name}: ${c.name}Config`).join(', ')} } as const;`);
    lines.push(`export const extraConnectorRuntimes: ConnectorsRuntime | undefined = { ${wiredConnectors.map((c) => `${c.name}: fabricSemanticModel()`).join(', ')} };`);
  } else {
    lines.push('export type ExtraConnectorsSchema = Record<never, never>;');
    lines.push('export const extraConnectors: Record<string, never> = {};');
    lines.push('export const extraConnectorRuntimes: ConnectorsRuntime | undefined = undefined;');
  }

  if (hasAny) {
    lines.push('');
    if (dataEnabled) {
      lines.push(
        'interface QueryBuilderLike {',
        '  where(filter: Record<string, unknown>): QueryBuilderLike;',
        "  orderBy(order: Record<string, 'asc' | 'desc'>): QueryBuilderLike;",
        '  first(n: number): QueryBuilderLike;',
        '  execute(): Promise<RawReviewNote[]>;',
        '}',
        'interface ReviewNoteEntityLike {',
        '  select(fields: string[]): QueryBuilderLike;',
        '}',
      );
    }
    if (functionsEnabled) {
      lines.push(
        'type FunctionInvoker<TResult> = { invoke: (args: Record<string, unknown>) => Promise<TResult> } | ((args: Record<string, unknown>) => Promise<TResult>);',
      );
    }
    if (hasSemanticModels) {
      lines.push(
        'interface SemanticModelConnectorLike {',
        '  executeQuery(input: { query: string }): Promise<{ status: string; table?: { columns?: Array<string | { name?: string }>; rows?: unknown[][] }; error?: { category?: string; message?: string } }>;',
        '}',
      );
    }
    lines.push('interface FullClientLike {');
    if (dataEnabled) lines.push('  data?: { ReviewNote?: ReviewNoteEntityLike };');
    if (functionsEnabled) lines.push('  functions?: Record<string, FunctionInvoker<unknown>>;');
    if (hasSemanticModels) lines.push('  connectors?: Record<string, SemanticModelConnectorLike>;');
    lines.push(
      '}',
      '',
      'async function getClient(): Promise<FullClientLike> {',
      "  const mod = await import('./rayfinClient');",
      '  return mod.rayfinClient as unknown as FullClientLike;',
      '}',
    );
  }

  if (functionsEnabled) {
    lines.push(
      '',
      'async function callFunction<T>(fnName: string, args: Record<string, unknown>): Promise<T> {',
      '  const client = await getClient();',
      '  const fn = client.functions?.[fnName];',
      '  if (!fn) {',
      '    throw new Error(`Rayfin Function "${fnName}" is not available on this client. Enable services.functions and run npx rayfin up.`);',
      '  }',
      "  if (typeof fn === 'function') return (await fn(args)) as T;",
      '  return (await fn.invoke(args)) as T;',
      '}',
    );
  }

  if (hasSemanticModels) {
    lines.push(
      '',
      'function normalizeModelKey(name: string): string {',
      "  return name.toLowerCase().replace(/[^a-z0-9]/g, '');",
      '}',
    );
  }

  lines.push(
    '',
    `const SEMANTIC_MODEL_CONNECTORS: readonly string[] = [${wiredConnectors.map((c) => `'${c.name}'`).join(', ')}];`,
    '',
    'export const baasBridge: BaasBridge = {',
    `  mode: '${hasAny ? 'full-baas' : 'minimal'}',`,
    `  hasData: ${dataEnabled},`,
    `  hasFunctions: ${functionsEnabled},`,
    '  semanticModelConnectors: SEMANTIC_MODEL_CONNECTORS,',
  );

  if (dataEnabled) {
    lines.push(
      '  async listReviewNotes(runId, questionId) {',
      '    const client = await getClient();',
      '    const entity = client.data?.ReviewNote;',
      '    if (!entity) return [];',
      "    let chain = entity.select(['id', 'runId', 'questionId', 'status', 'comment', 'reviewer', 'createdAt']);",
      '    const clauses: Record<string, unknown>[] = [];',
      '    if (runId) clauses.push({ runId: { eq: runId } });',
      '    if (questionId) clauses.push({ questionId: { eq: questionId } });',
      '    if (clauses.length === 1) chain = chain.where(clauses[0]);',
      '    else if (clauses.length > 1) chain = chain.where({ and: clauses });',
      "    return chain.orderBy({ createdAt: 'desc' }).first(200).execute();",
      '  },',
    );
  }

  if (dataEnabled && functionsEnabled) {
    lines.push(
      '  async createReviewNote(input) {',
      '    const args: Record<string, unknown> = {',
      '      runId: input.runId,',
      '      status: input.status,',
      '      comment: input.comment,',
      '    };',
      '    if (input.questionId) args.questionId = input.questionId;',
      "    return callFunction<RawReviewNote>('submitReviewNote', args);",
      '  },',
    );
  }

  if (hasSemanticModels) {
    lines.push(
      '  async executeSemanticModelDax(modelName, dax) {',
      '    const client = await getClient();',
      '    const targetKey = normalizeModelKey(modelName);',
      '    const matched = SEMANTIC_MODEL_CONNECTORS.find((c) => normalizeModelKey(c) === targetKey || normalizeModelKey(c).includes(targetKey) || targetKey.includes(normalizeModelKey(c)))',
      '      ?? (SEMANTIC_MODEL_CONNECTORS.length === 1 ? SEMANTIC_MODEL_CONNECTORS[0] : undefined);',
      '    if (!matched) {',
      '      return { status: \'unavailable\', error: `No fabric-semanticmodel connector matched "${modelName}". Configured: ${SEMANTIC_MODEL_CONNECTORS.join(", ")}.` };',
      '    }',
      '    const connector = client.connectors?.[matched];',
      '    if (!connector?.executeQuery) return { status: \'unavailable\', error: `Connector "${matched}" does not expose executeQuery.` };',
      '    const started = Date.now();',
      '    const result = await connector.executeQuery({ query: dax });',
      '    const durationMs = Date.now() - started;',
      "    if (result.status === 'success' && result.table) {",
      "      const columns = (result.table.columns ?? []).map((col) => (typeof col === 'string' ? col : (col.name ?? 'Column')));",
      "      return { status: 'success', columns, rows: result.table.rows ?? [], durationMs };",
      '    }',
      "    return { status: 'error', durationMs, error: result.error?.message ?? 'Semantic model query failed.' };",
      '  },',
    );
  }

  if (functionsEnabled) {
    lines.push(
      '  async invokeTriggerNotebookRun(params) {',
      "    const raw = await callFunction<{ jobInstanceId?: string; status?: string; location?: string }>('triggerNotebookRun', {",
      '      workspaceId: params.workspaceId,',
      '      notebookId: params.notebookId,',
      '      goldenSet: params.goldenSet,',
      '    });',
      "    const st = raw.status === 'NotStarted' || raw.status === 'InProgress' || raw.status === 'Completed' || raw.status === 'Failed' ? raw.status : 'NotStarted';",
      "    return { jobInstanceId: raw.jobInstanceId ?? '', status: st, location: raw.location };",
      '  },',
      '  async invokeGetNotebookJobStatus(params) {',
      "    const raw = await callFunction<{ jobInstanceId?: string; status?: string; startTimeUtc?: string; endTimeUtc?: string; failureReason?: string }>('getNotebookJobStatus', {",
      '      workspaceId: params.workspaceId,',
      '      notebookId: params.notebookId,',
      '      jobInstanceId: params.jobInstanceId,',
      '    });',
      "    const st = raw.status === 'NotStarted' || raw.status === 'InProgress' || raw.status === 'Completed' || raw.status === 'Failed' ? raw.status : 'InProgress';",
      '    return {',
      '      jobInstanceId: raw.jobInstanceId ?? params.jobInstanceId,',
      '      status: st,',
      '      startTimeUtc: raw.startTimeUtc,',
      '      endTimeUtc: raw.endTimeUtc,',
      '      failureReason: raw.failureReason,',
      '    };',
      '  },',
      '  async invokeSyncSqlEndpoint(params) {',
      "    const raw = await callFunction<{ status?: string; operationId?: string }>('syncSqlEndpoint', {",
      '      workspaceId: params.workspaceId,',
      '      sqlEndpointId: params.sqlEndpointId,',
      '      timeoutMinutes: params.timeoutMinutes ?? 3,',
      '    });',
      "    const st = raw.status === 'Succeeded' || raw.status === 'Submitted' ? raw.status : 'Submitted';",
      '    return { status: st, operationId: raw.operationId };',
      '  },',
    );
  }

  lines.push('};', '');

  return {
    content: lines.join('\n'),
    wiredConnectors: wiredConnectors.map((c) => c.name),
    missingSchemaConnectors,
    missingPackageConnectors,
  };
}

export function apply({ project, connector = 'evals', keepApp = false, fullBaas = false, log = console.log }) {
  const root = resolve(project);
  if (connector !== 'evals') throw new Error('The scorecard client uses connector name evals. Add the connector with --name evals.');
  const rayfinYmlPath = join(root, 'rayfin', 'rayfin.yml');
  if (!existsSync(rayfinYmlPath)) throw new Error(`${root} has no rayfin/rayfin.yml: is this a Rayfin project?`);
  const frontend = findFrontend(root);
  const src = join(frontend, 'src');
  if (!existsSync(join(src, 'App.tsx'))) throw new Error(`No React App.tsx found in ${src}; use the actual React scaffold entry before applying the overlay.`);
  const plan = prepareGeneration({ project: root, connector });

  const rayfinYml = readFileSync(rayfinYmlPath, 'utf8');
  const services = fullBaas ? parseRayfinServices(rayfinYml) : null;
  let resolvedFunctions = null;
  if (fullBaas && services?.functions.enabled) {
    resolvedFunctions = resolveFunctionsDirs(root, services.functions.path);
    const missingFiles = ['host.json', 'package.json'].filter(
      (f) => !existsSync(join(resolvedFunctions.functionsRootDir, f)),
    );
    if (missingFiles.length > 0) {
      throw new Error(
        `services.functions.enabled is true in rayfin/rayfin.yml, but ${resolvedFunctions.functionsRootDir} is missing ${missingFiles.join(' and ')}. ` +
        'Run `npx rayfin functions init` first (which generates host.json and pins the CLI-matched @microsoft/fabric-user-data-functions worker in package.json), then re-run apply-overlay.mjs --full-baas.',
      );
    }
  }

  const evalDir = join(src, 'eval');
  cpSync(join(OVERLAY, 'src', 'eval'), evalDir, { recursive: true });
  mkdirSync(join(frontend, 'public', 'sample-data'), { recursive: true });
  cpSync(join(OVERLAY, 'public', 'sample-data'), join(frontend, 'public', 'sample-data'), { recursive: true });
  const rel = toPosixRelative(evalDir, join(root, 'rayfin', 'connectors', connector, 'schema'));
  writeFileSync(join(evalDir, 'connectorSchema.ts'), [
    `// Re-exports the connector schema generated in rayfin/connectors/${connector}/schema.ts (written by apply-overlay.mjs).`,
    `export { connectorConfig } from '${rel}';`,
    `export type { ${connector.charAt(0).toUpperCase()}${connector.slice(1)}Schema as EvalsSchema } from '${rel}';`,
    '',
  ].join('\n'));
  if (!keepApp) {
    const app = join(src, 'App.tsx');
    const backup = join(src, 'App.template.tsx');
    if (existsSync(app) && !existsSync(backup) && !readFileSync(app, 'utf8').includes('./eval/EvalApp')) renameSync(app, backup);
    cpSync(join(OVERLAY, 'src', 'App.tsx'), app);
  }
  log(`Scorecard copied into ${relative(process.cwd(), src) || src}`);
  writeGeneration(plan, log);

  if (!fullBaas) {
    return {
      frontend,
      schemaImport: rel,
      fullBaas: false,
      hasData: false,
      hasFunctions: false,
      semanticModelConnectors: [],
    };
  }

  let hasData = false;
  let dataDir = null;
  if (services.data.enabled) {
    dataDir = resolveDataDir(root, services.data.path);
    mkdirSync(dataDir, { recursive: true });
    cpSync(join(BAAS, 'data', 'ReviewNote.ts'), join(dataDir, 'ReviewNote.ts'));
    cpSync(join(BAAS, 'data', 'schema.ts'), join(dataDir, 'schema.ts'));
    const dataIndexPath = join(dataDir, 'index.ts');
    if (existsSync(dataIndexPath) || dataDir.replace(/\\/g, '/').endsWith('/packages/data/src')) {
      writeFileSync(
        dataIndexPath,
        [
          "// Re-exports Rayfin data entities for Universal App package entrypoints (written by apply-overlay.mjs --full-baas).",
          "export { ReviewNote, schema, type ScorecardDataSchema } from './schema.js';",
          '',
        ].join('\n'),
      );
    }
    hasData = true;
    log(`Full-BaaS Data entities copied into ${relative(process.cwd(), dataDir) || dataDir}`);
    if (!services.data.dialect) {
      log('  note: set `dialect: mssql` under services.data in rayfin/rayfin.yml before running `npx rayfin up`.');
    }
  } else {
    log('  note: services.data.enabled is false — enable services.data (dialect: mssql) in rayfin/rayfin.yml to enable persisted ReviewNote sign-offs.');
  }

  let hasFunctions = false;
  let functionsSrcDir = null;
  if (services.functions.enabled && resolvedFunctions) {
    functionsSrcDir = resolvedFunctions.functionsSrcDir;
    const { functionsRootDir } = resolvedFunctions;
    mkdirSync(functionsSrcDir, { recursive: true });
    cpSync(join(BAAS, 'functions', 'function_app.ts'), join(functionsSrcDir, 'function_app.ts'));
    if (!existsSync(join(functionsRootDir, 'tsconfig.json'))) {
      cpSync(join(BAAS, 'functions', 'tsconfig.json'), join(functionsRootDir, 'tsconfig.json'));
    }
    hasFunctions = true;
    log(`Full-BaaS Functions copied into ${relative(process.cwd(), functionsSrcDir) || functionsSrcDir}`);
  } else {
    log('  note: services.functions.enabled is false — run `npx rayfin functions init` and enable services.functions (auth.type: application) in rayfin/rayfin.yml to enable Sync SQL, Run Eval, and server-stamped submitReviewNote.');
  }

  const declaredSemanticModels = detectSemanticModelConnectors(rayfinYml);
  const hasSemanticModelPackage = hasPackageDependency(root, frontend, SEMANTIC_MODEL_PKG);
  const bindings = renderFullBaasBindings({
    evalDir,
    projectRoot: root,
    frontendDir: frontend,
    semanticModelConnectors: declaredSemanticModels,
    hasData,
    hasFunctions,
    hasSemanticModelPackage,
  });
  writeFileSync(join(evalDir, 'baasBindings.ts'), bindings.content);
  log(`Full-BaaS bindings written to ${relative(process.cwd(), join(evalDir, 'baasBindings.ts')) || join(evalDir, 'baasBindings.ts')}`);
  if (bindings.missingSchemaConnectors.length > 0) {
    log(`  note: semantic model connector(s) ${bindings.missingSchemaConnectors.join(', ')} listed in rayfin.yml have no schema.ts yet; re-run after connector add.`);
  }
  if (bindings.missingPackageConnectors.length > 0) {
    log(`  warn: semantic model connector(s) ${bindings.missingPackageConnectors.join(', ')} omitted from baasBindings.ts because ${SEMANTIC_MODEL_PKG} is not in package.json; install it with the npm install command printed by \`npx rayfin connector add\` and re-run.`);
  }
  if (bindings.wiredConnectors.length > 0) {
    log(`  wired delegated fabric-semanticmodel connector(s): ${bindings.wiredConnectors.join(', ')}`);
  }

  return {
    frontend,
    schemaImport: rel,
    fullBaas: true,
    hasData,
    hasFunctions,
    dataDir,
    functionsDir: functionsSrcDir,
    semanticModelConnectors: bindings.wiredConnectors,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const argv = process.argv.slice(2);
  const get = (name) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  try {
    apply({
      project: get('project') ?? process.cwd(),
      connector: get('connector') ?? 'evals',
      keepApp: argv.includes('--keep-app'),
      fullBaas: argv.includes('--full-baas'),
    });
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
