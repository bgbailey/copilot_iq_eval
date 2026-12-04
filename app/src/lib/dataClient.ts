import { SAMPLE_DATASET, SEEDED_SAMPLE_NOTES } from '../data/sampleData';
import type {
  AuthSnapshot,
  EvalExpectedRow,
  EvalItemRow,
  EvalItemStatus,
  EvalRunRow,
  EvalScoreResult,
  EvalScoreRow,
  LiveDaxCheckResult,
  ReviewNoteRow,
  ReviewStatus,
  ScorecardDataset,
} from './types';

type RawRow = Record<string, unknown>;

interface PageLike {
  items: RawRow[];
  hasNextPage: boolean;
  endCursor?: string;
}

interface QueryChainLike {
  orderBy(order: Record<string, 'asc' | 'desc'>): QueryChainLike;
  first(n: number): QueryChainLike;
  after(cursor: string): QueryChainLike;
  executePaginated?: () => Promise<PageLike>;
  execute(): Promise<RawRow[]>;
}

interface EntityClientLike {
  select(fields: string[]): QueryChainLike;
}

const NOTES_STORAGE_KEY = 'contoso.eval.scorecard.reviewNotes.v2';
const PAGE_SIZE = 500;
const MAX_ROWS = 10000;

let memoryNotes: ReviewNoteRow[] | null = null;

export function hasLiveRayfinConfig(): boolean {
  const mode = String(import.meta.env.VITE_EVAL_DATA ?? 'auto').toLowerCase();
  if (mode === 'sample') return false;
  return Boolean(import.meta.env.VITE_RAYFIN_API_URL && import.meta.env.VITE_RAYFIN_PUBLISHABLE_KEY);
}

function asStr(value: unknown, fallback = ''): string {
  if (value === null || value === undefined) return fallback;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function asNullableStr(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  return asStr(value);
}

function asNum(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function asInt(value: unknown, fallback = 0): number {
  const n = asNum(value);
  return n === null ? fallback : Math.trunc(n);
}

function asBool(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const low = value.trim().toLowerCase();
    if (low === 'true' || low === '1' || low === 'yes') return true;
    if (low === 'false' || low === '0' || low === 'no') return false;
  }
  return fallback;
}

function pick(row: RawRow, ...keys: string[]): unknown {
  for (const key of keys) {
    if (key in row && row[key] !== undefined) return row[key];
  }
  return undefined;
}

function asStatus(value: unknown, passed: boolean): EvalItemStatus {
  const s = asStr(value).toLowerCase();
  if (s === 'pass' || s === 'fail' || s === 'partial' || s === 'error') return s;
  return passed ? 'pass' : 'fail';
}

function asScoreResult(value: unknown): EvalScoreResult {
  const s = asStr(value).toLowerCase();
  if (s === 'pass' || s === 'fail' || s === 'error') return s;
  return 'fail';
}

function asReviewStatus(value: unknown): ReviewStatus {
  const s = asStr(value);
  if (s === 'approved' || s === 'needs_model_fix' || s === 'investigating') return s;
  return 'investigating';
}

function generateUuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const seg = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${seg()}${seg()}-${seg()}-4${seg().slice(1)}-a${seg().slice(1)}-${seg()}${seg()}${seg()}`;
}

async function readAllRows(entity: EntityClientLike | undefined, fields: string[]): Promise<RawRow[]> {
  if (!entity) return [];
  const rows: RawRow[] = [];
  let cursor: string | undefined;
  for (;;) {
    let chain = entity.select(fields).first(PAGE_SIZE);
    if (cursor) chain = chain.after(cursor);
    if (!chain.executePaginated) {
      return chain.execute();
    }
    const page = await chain.executePaginated();
    rows.push(...page.items);
    if (!page.hasNextPage || !page.endCursor || page.endCursor === cursor || rows.length >= MAX_ROWS) {
      return rows;
    }
    cursor = page.endCursor;
  }
}

export async function initAuthSession(
  onUpdate: (snap: AuthSnapshot) => void,
): Promise<() => void> {
  if (!hasLiveRayfinConfig()) {
    onUpdate({ enabled: false, ready: true, isAuthenticated: false, email: null, error: null });
    return () => {};
  }

  let active = true;
  let unsubscribe: (() => void) | undefined;
  try {
    const bridge = await import('./rayfinBridge');
    const emit = (raw: unknown) => {
      if (!active) return;
      const session = raw as { isAuthenticated?: boolean; user?: { email?: string | null } | null } | null;
      onUpdate({
        enabled: true,
        ready: true,
        isAuthenticated: Boolean(session?.isAuthenticated),
        email: session?.user?.email ?? null,
        error: null,
      });
    };
    unsubscribe = bridge.rayfinClient.auth.onSessionChange(emit);
    await bridge.initEmbeddedAuth(bridge.rayfinClient.auth, bridge.fabricAuthOptions);
    emit(bridge.rayfinClient.auth.getSession());
  } catch (err) {
    if (active) {
      onUpdate({
        enabled: true,
        ready: true,
        isAuthenticated: false,
        email: null,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return () => {
    active = false;
    unsubscribe?.();
  };
}

export async function triggerFabricSignIn(): Promise<AuthSnapshot> {
  const bridge = await import('./rayfinBridge');
  const raw = (await bridge.ensureSignedInWithFabric(
    bridge.rayfinClient.auth,
    bridge.fabricAuthOptions,
  )) as { isAuthenticated?: boolean; user?: { email?: string | null } | null } | null;
  return {
    enabled: true,
    ready: true,
    isAuthenticated: Boolean(raw?.isAuthenticated),
    email: raw?.user?.email ?? null,
    error: null,
  };
}

export async function loadScorecardData(preferSample = false): Promise<ScorecardDataset> {
  if (preferSample || !hasLiveRayfinConfig()) {
    return { ...SAMPLE_DATASET, loadedAt: new Date().toISOString() };
  }

  const bridge = await import('./rayfinBridge');
  const evals = bridge.rayfinClient.connectors.evals as unknown as Record<string, EntityClientLike | undefined>;

  const [rawExpected, rawRuns, rawItems, rawScores] = await Promise.all([
    readAllRows(evals.eval_expected ?? evals.EvalExpected, [
      'build_id', 'test_id', 'access_level', 'model', 'truth_value', 'truth_dax', 'built_utc',
    ]),
    readAllRows(evals.eval_runs ?? evals.EvalRuns ?? evals.EvalRun, [
      'run_id', 'build_id', 'access_level', 'repeat', 'started_utc', 'agent_id',
      'dataset', 'cli_version', 'judge_backend', 'judge_model', 'items', 'passed', 'complete',
    ]),
    readAllRows(evals.eval_items ?? evals.EvalItems ?? evals.EvalItem, [
      'run_id', 'access_level', 'repeat', 'test_id', 'category', 'prompt',
      'expected_response', 'response', 'status', 'passed', 'error',
    ]),
    readAllRows(evals.eval_scores ?? evals.EvalScores ?? evals.EvalScore, [
      'run_id', 'access_level', 'repeat', 'test_id', 'evaluator', 'score', 'threshold', 'result', 'reason',
    ]),
  ]);

  const expected: EvalExpectedRow[] = rawExpected.map((r) => ({
    build_id: asStr(pick(r, 'build_id', 'buildId')),
    test_id: asStr(pick(r, 'test_id', 'testId')),
    access_level: asStr(pick(r, 'access_level', 'accessLevel')),
    model: asStr(pick(r, 'model'), 'Sales Analytics'),
    truth_value: asNum(pick(r, 'truth_value', 'truthValue')),
    truth_dax: asStr(pick(r, 'truth_dax', 'truthDax')),
    built_utc: asStr(pick(r, 'built_utc', 'builtUtc')),
  }));

  const runs: EvalRunRow[] = rawRuns.map((r) => ({
    run_id: asStr(pick(r, 'run_id', 'runId')),
    build_id: asStr(pick(r, 'build_id', 'buildId')),
    access_level: asStr(pick(r, 'access_level', 'accessLevel')),
    repeat: asInt(pick(r, 'repeat'), 1),
    started_utc: asStr(pick(r, 'started_utc', 'startedUtc')),
    agent_id: asStr(pick(r, 'agent_id', 'agentId')),
    dataset: asStr(pick(r, 'dataset')),
    cli_version: asStr(pick(r, 'cli_version', 'cliVersion')),
    judge_backend: asStr(pick(r, 'judge_backend', 'judgeBackend')),
    judge_model: asStr(pick(r, 'judge_model', 'judgeModel')),
    items: asInt(pick(r, 'items'), 0),
    passed: asInt(pick(r, 'passed'), 0),
    complete: asBool(pick(r, 'complete'), false),
  }));

  const items: EvalItemRow[] = rawItems.map((r) => {
    const passed = asBool(pick(r, 'passed'), false);
    return {
      run_id: asStr(pick(r, 'run_id', 'runId')),
      access_level: asStr(pick(r, 'access_level', 'accessLevel')),
      repeat: asInt(pick(r, 'repeat'), 1),
      test_id: asStr(pick(r, 'test_id', 'testId')),
      category: asStr(pick(r, 'category')),
      prompt: asStr(pick(r, 'prompt')),
      expected_response: asStr(pick(r, 'expected_response', 'expectedResponse')),
      response: asStr(pick(r, 'response')),
      status: asStatus(pick(r, 'status'), passed),
      passed,
      error: asNullableStr(pick(r, 'error')),
    };
  });

  const scores: EvalScoreRow[] = rawScores.map((r) => ({
    run_id: asStr(pick(r, 'run_id', 'runId')),
    access_level: asStr(pick(r, 'access_level', 'accessLevel')),
    repeat: asInt(pick(r, 'repeat'), 1),
    test_id: asStr(pick(r, 'test_id', 'testId')),
    evaluator: asStr(pick(r, 'evaluator')),
    score: asNum(pick(r, 'score')),
    threshold: asNum(pick(r, 'threshold')),
    result: asScoreResult(pick(r, 'result')),
    reason: asStr(pick(r, 'reason')),
  }));

  return {
    expected,
    runs,
    items,
    scores,
    source: 'live',
    loadedAt: new Date().toISOString(),
  };
}

function readLocalNotes(): ReviewNoteRow[] {
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      const saved = globalThis.localStorage.getItem(NOTES_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as unknown;
        if (Array.isArray(parsed)) return parsed as ReviewNoteRow[];
      }
      const seeded = [...SEEDED_SAMPLE_NOTES];
      globalThis.localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(seeded));
      return seeded;
    }
  } catch {
    // Fall back to in-memory cache when localStorage is unavailable.
  }
  if (!memoryNotes) memoryNotes = [...SEEDED_SAMPLE_NOTES];
  return [...memoryNotes];
}

function writeLocalNotes(notes: ReviewNoteRow[]): void {
  memoryNotes = [...notes];
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      globalThis.localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(notes));
    }
  } catch {
    // Safe fallback: retained in memoryNotes.
  }
}

export async function listReviewNotes(source: 'live' | 'sample'): Promise<ReviewNoteRow[]> {
  if (source === 'sample') {
    return readLocalNotes().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  const bridge = await import('./rayfinBridge');
  const rows = await bridge.rayfinClient.data.ReviewNote
    .select(['id', 'runId', 'questionId', 'status', 'comment', 'reviewer', 'createdAt'])
    .orderBy({ createdAt: 'desc' })
    .first(200)
    .execute();
  return rows.map((row) => ({
    id: asStr(row.id),
    runId: asStr(row.runId),
    questionId: asNullableStr(row.questionId),
    status: asReviewStatus(row.status),
    comment: asStr(row.comment),
    reviewer: asStr(row.reviewer, 'unknown@contoso.com'),
    createdAt: asStr(row.createdAt, new Date().toISOString()),
  }));
}

export interface CreateReviewInput {
  runId: string;
  questionId: string | null;
  status: ReviewStatus;
  comment: string;
  reviewer: string;
}

export async function createReviewNote(
  source: 'live' | 'sample',
  input: CreateReviewInput,
): Promise<ReviewNoteRow> {
  const runId = input.runId.trim();
  const comment = input.comment.trim();
  const reviewer = input.reviewer.trim();
  const questionId = input.questionId?.trim() || null;

  if (!runId) throw new Error('Run ID is required.');
  if (!comment) throw new Error('Comment is required.');
  if (!reviewer) throw new Error('Reviewer email is required.');

  const now = new Date();
  if (source === 'sample') {
    const created: ReviewNoteRow = {
      id: generateUuid(),
      runId,
      questionId,
      status: input.status,
      comment,
      reviewer,
      createdAt: now.toISOString(),
    };
    writeLocalNotes([created, ...readLocalNotes()]);
    return created;
  }

  try {
    const bridge = await import('./rayfinBridge');
    const created = await bridge.rayfinClient.data.ReviewNote.create({
      id: generateUuid(),
      runId,
      ...(questionId ? { questionId } : {}),
      status: input.status,
      comment,
      reviewer,
      createdAt: now,
    });
    return {
      id: asStr(created.id),
      runId: asStr(created.runId),
      questionId: asNullableStr(created.questionId),
      status: asReviewStatus(created.status),
      comment: asStr(created.comment),
      reviewer: asStr(created.reviewer),
      createdAt: asStr(created.createdAt, now.toISOString()),
    };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    if (/401|403|forbidden|unauthorized|policy/i.test(raw)) {
      throw new Error(
        `Write denied by ReviewNote @role policy (requires admin role claim and reviewer email matching your signed-in identity). Detail: ${raw}`,
      );
    }
    throw err;
  }
}

export async function verifyTruthDaxLive(
  source: 'live' | 'sample',
  expected: EvalExpectedRow,
): Promise<LiveDaxCheckResult> {
  const dax = expected.truth_dax.trim();
  if (!dax) {
    return {
      status: 'error',
      model: expected.model,
      dax: '',
      columns: [],
      rows: [],
      durationMs: 0,
      note: 'No truth DAX query is recorded for this test case.',
      error: 'Missing truth_dax.',
    };
  }

  if (source === 'sample') {
    return {
      status: 'success',
      model: expected.model || 'Sales Analytics',
      dax,
      columns: ['[v]'],
      rows: [[expected.truth_value]],
      durationMs: 95,
      note: 'Simulated Rayfin Local response. Hosted deployments execute delegated DAX via the sales semantic-model connector under your signed-in identity.',
    };
  }

  const started = Date.now();
  try {
    const bridge = await import('./rayfinBridge');
    const res = await bridge.rayfinClient.connectors.sales.executeQuery({ query: dax });
    const durationMs = Date.now() - started;
    if (res.status === 'success') {
      const table = res.table;
      const columns = (table?.columns ?? []).map((col) =>
        typeof col === 'string' ? col : (col as { name?: string }).name ?? 'Value',
      );
      return {
        status: 'success',
        model: expected.model || 'Sales Analytics',
        dax,
        columns,
        rows: table?.rows ?? [],
        durationMs,
        note: 'Live delegated DAX check via fabric-semanticmodel (evaluated with your Fabric SSO/RLS identity; historical scores are not modified).',
      };
    }
    return {
      status: 'error',
      model: expected.model || 'Sales Analytics',
      dax,
      columns: [],
      rows: [],
      durationMs,
      note: 'Delegated semantic model query returned an error.',
      error: res.error?.message ?? 'Semantic model query failed.',
    };
  } catch (err) {
    return {
      status: 'unavailable',
      model: expected.model || 'Sales Analytics',
      dax,
      columns: [],
      rows: [],
      durationMs: Date.now() - started,
      note: 'Configure the optional sales fabric-semanticmodel connector in rayfin/rayfin.yml to enable live DAX verification.',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
