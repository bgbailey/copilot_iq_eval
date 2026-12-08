import { SAMPLE_DATASET, SEEDED_SAMPLE_NOTES } from '../data/sampleData';
import type {
  AnswerRow,
  AnswerStatus,
  AuthSnapshot,
  CaptureMode,
  CheckLayer,
  CheckResult,
  CheckRow,
  ExpectedRow,
  LiveDaxCheckResult,
  ReviewerDataset,
  ReviewNoteRow,
  ReviewStatus,
  RunSliceRow,
  SourceAuditStatus,
} from './types';

type RawRow = Record<string, unknown>;

interface PageLike {
  items: RawRow[];
  hasNextPage: boolean;
  endCursor?: string;
}

interface QueryChainLike {
  first(n: number): QueryChainLike;
  after(cursor: string): QueryChainLike;
  executePaginated?: () => Promise<PageLike>;
  execute(): Promise<RawRow[]>;
}

interface EntityClientLike {
  select(fields: string[]): QueryChainLike;
}

const NOTES_STORAGE_KEY = 'contoso.eval.reviewer.notes.v1';
const PAGE_SIZE = 500;
const MAX_ROWS = 10000;

const RUNS_FIELDS = [
  'run_slice_id',
  'run_id',
  'build_id',
  'target',
  'access_level',
  'repeat',
  'started_utc',
  'committed_utc',
  'capture_mode',
  'agent_id',
  'dataset',
  'cli_version',
  'judge_backend',
  'judge_model',
  'items',
  'passed',
  'gate_pass_rate',
  'gate_threshold',
  'gate_passed',
  'complete',
];

const ANSWERS_FIELDS = [
  'answer_id',
  'run_slice_id',
  'run_id',
  'target',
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
  'source_audit_status',
  'cited_sources_csv',
  'failed_checks_csv',
];

const CHECKS_FIELDS = [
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
];

const EXPECTED_FIELDS = [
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
];

let memoryNotes: ReviewNoteRow[] | null = null;

export function isSampleEnvEnabled(): boolean {
  return String(import.meta.env.VITE_EVAL_DATA ?? '').trim().toLowerCase() === 'sample';
}

export function hasLiveRayfinConfig(): boolean {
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

function asNullableBool(value: unknown): boolean | null {
  if (value === null || value === undefined || value === '') return null;
  return asBool(value, false);
}

function pick(row: RawRow, ...keys: string[]): unknown {
  for (const key of keys) {
    if (key in row && row[key] !== undefined) return row[key];
  }
  return undefined;
}

function asAnswerStatus(value: unknown, passed: boolean): AnswerStatus {
  const s = asStr(value).toLowerCase();
  if (s === 'pass' || s === 'fail' || s === 'partial' || s === 'error') return s;
  return passed ? 'pass' : 'fail';
}

function asSourceAuditStatus(value: unknown): SourceAuditStatus {
  const s = asStr(value).toLowerCase();
  if (s === 'pass' || s === 'fail' || s === 'not_observed' || s === 'not_applicable') return s;
  if (s === 'unverified') return 'not_observed';
  return 'not_observed';
}

function asCheckLayer(value: unknown): CheckLayer {
  const s = asStr(value).toLowerCase();
  if (s === 'source_audit' || s === 'artifact_postrun') return 'source_audit';
  return 'answer_cli';
}

function asCheckResult(value: unknown): CheckResult {
  const s = asStr(value).toLowerCase();
  if (s === 'pass' || s === 'fail' || s === 'error' || s === 'not_observed') return s;
  return 'fail';
}

function asReviewStatus(value: unknown): ReviewStatus {
  const s = asStr(value);
  if (s === 'approved' || s === 'needs_model_fix' || s === 'investigating') return s;
  return 'investigating';
}

export function asCaptureMode(value: unknown): CaptureMode {
  const s = asStr(value).trim().toLowerCase();
  if (s === 'live_a2a' || s === 'evaluate_only_replay' || s === 'synthetic_fixture') return s;
  return 'unknown';
}

function generateUuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const seg = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${seg()}${seg()}-${seg()}-4${seg().slice(1)}-a${seg().slice(1)}-${seg()}${seg()}${seg()}`;
}

async function readAllRows(entity: EntityClientLike, fields: string[]): Promise<RawRow[]> {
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

/**
 * Loads evaluation results from either the explicit Synthetic Fixture (when preferSample === true)
 * or the live eval_lh SQL analytics connector (when preferSample === false).
 *
 * CRITICAL: When preferSample === false, this function NEVER falls back to synthetic sample data.
 * Missing configuration or live connector failures throw loudly so reviewers always see a visible error.
 */
export async function loadReviewerData(preferSample: boolean): Promise<ReviewerDataset> {
  if (preferSample) {
    return { ...SAMPLE_DATASET, loadedAt: new Date().toISOString() };
  }

  if (!hasLiveRayfinConfig()) {
    throw new Error(
      'Live Fabric Lakehouse connector is not configured (VITE_RAYFIN_API_URL and VITE_RAYFIN_PUBLISHABLE_KEY are not set). Deploy with Rayfin or click "Preview Sample" to explore synthetic Contoso data.',
    );
  }

  const bridge = await import('./rayfinBridge');
  const evals = bridge.rayfinClient.connectors.evals as unknown as Record<string, EntityClientLike | undefined>;

  const runsEntity = evals.runs ?? evals.Runs;
  const answersEntity = evals.answers ?? evals.Answers;
  const checksEntity = evals.checks ?? evals.Checks;
  const expectedEntity = evals.expected ?? evals.Expected;

  if (!runsEntity || !answersEntity || !checksEntity) {
    throw new Error(
      'Required core tables (runs, answers, checks) are missing from the evals SQL analytics connector configuration.',
    );
  }

  const [rawRuns, rawAnswers, rawChecks] = await Promise.all([
    readAllRows(runsEntity, RUNS_FIELDS),
    readAllRows(answersEntity, ANSWERS_FIELDS),
    readAllRows(checksEntity, CHECKS_FIELDS),
  ]);

  let expectedRows: ExpectedRow[] = [];
  let expectedUnavailable = false;
  if (expectedEntity) {
    try {
      const rawExpected = await readAllRows(expectedEntity, EXPECTED_FIELDS);
      expectedRows = rawExpected.map((r) => ({
        expected_id: asStr(pick(r, 'expected_id', 'expectedId')),
        build_id: asStr(pick(r, 'build_id', 'buildId')),
        test_id: asStr(pick(r, 'test_id', 'testId')),
        access_level: asStr(pick(r, 'access_level', 'accessLevel')),
        question_profile: asStr(pick(r, 'question_profile', 'questionProfile'), 'fabric_kpi'),
        model: asStr(pick(r, 'model'), 'Contoso Sales'),
        truth_value: asNum(pick(r, 'truth_value', 'truthValue')),
        truth_dax: asStr(pick(r, 'truth_dax', 'truthDax')),
        expected_doc_slug: asStr(pick(r, 'expected_doc_slug', 'expectedDocSlug')),
        forbidden_doc_slugs: asStr(pick(r, 'forbidden_doc_slugs', 'forbiddenDocSlugs')),
        required_terms: asStr(pick(r, 'required_terms', 'requiredTerms')),
        built_utc: asStr(pick(r, 'built_utc', 'builtUtc')),
      }));
    } catch {
      expectedUnavailable = true;
    }
  } else {
    expectedUnavailable = true;
  }

  const allRuns: RunSliceRow[] = rawRuns.map((r) => ({
    run_slice_id: asStr(pick(r, 'run_slice_id', 'runSliceId')),
    run_id: asStr(pick(r, 'run_id', 'runId')),
    build_id: asStr(pick(r, 'build_id', 'buildId')),
    target: asStr(pick(r, 'target'), 'agent').toLowerCase(),
    access_level: asStr(pick(r, 'access_level', 'accessLevel')),
    repeat: asInt(pick(r, 'repeat'), 1),
    started_utc: asStr(pick(r, 'started_utc', 'startedUtc')),
    committed_utc: asStr(pick(r, 'committed_utc', 'committedUtc')),
    capture_mode: asCaptureMode(pick(r, 'capture_mode', 'captureMode')),
    agent_id: asStr(pick(r, 'agent_id', 'agentId')),
    dataset: asStr(pick(r, 'dataset')),
    cli_version: asStr(pick(r, 'cli_version', 'cliVersion')),
    judge_backend: asStr(pick(r, 'judge_backend', 'judgeBackend'), 'code-only'),
    judge_model: asStr(pick(r, 'judge_model', 'judgeModel'), 'deterministic'),
    items: asInt(pick(r, 'items'), 0),
    passed: asInt(pick(r, 'passed'), 0),
    gate_pass_rate: asNum(pick(r, 'gate_pass_rate', 'gatePassRate')),
    gate_threshold: asNum(pick(r, 'gate_threshold', 'gateThreshold')),
    gate_passed: asNullableBool(pick(r, 'gate_passed', 'gatePassed')),
    complete: asBool(pick(r, 'complete'), false),
  }));

  // Live mode only surfaces atomically committed runs (`committed_utc` present).
  const committedRuns = allRuns.filter((r) => r.committed_utc.trim().length > 0);
  const uncommittedHidden = allRuns.length - committedRuns.length;
  const committedSliceIds = new Set(committedRuns.map((r) => r.run_slice_id).filter(Boolean));
  const committedRunIds = new Set(committedRuns.map((r) => r.run_id).filter(Boolean));

  const isCommitted = (sliceId: string, runId: string) =>
    sliceId ? committedSliceIds.has(sliceId) : committedRunIds.has(runId);

  const answers: AnswerRow[] = rawAnswers
    .map((r) => {
      const passed = asBool(pick(r, 'passed'), false);
      return {
        answer_id: asStr(pick(r, 'answer_id', 'answerId')),
        run_slice_id: asStr(pick(r, 'run_slice_id', 'runSliceId')),
        run_id: asStr(pick(r, 'run_id', 'runId')),
        target: asStr(pick(r, 'target'), 'agent').toLowerCase(),
        access_level: asStr(pick(r, 'access_level', 'accessLevel')),
        repeat: asInt(pick(r, 'repeat'), 1),
        test_id: asStr(pick(r, 'test_id', 'testId')),
        category: asStr(pick(r, 'category')),
        question_profile: asStr(pick(r, 'question_profile', 'questionProfile'), 'fabric_kpi'),
        prompt: asStr(pick(r, 'prompt')),
        expected_response: asStr(pick(r, 'expected_response', 'expectedResponse')),
        response: asStr(pick(r, 'response')),
        status: asAnswerStatus(pick(r, 'status'), passed),
        passed,
        error: asNullableStr(pick(r, 'error')),
        source_audit_status: asSourceAuditStatus(pick(r, 'source_audit_status', 'sourceAuditStatus')),
        cited_sources_csv: asStr(pick(r, 'cited_sources_csv', 'citedSourcesCsv')),
        failed_checks_csv: asStr(pick(r, 'failed_checks_csv', 'failedChecksCsv')),
      };
    })
    .filter((a) => isCommitted(a.run_slice_id, a.run_id));

  const checks: CheckRow[] = rawChecks
    .map((r) => ({
      answer_id: asStr(pick(r, 'answer_id', 'answerId')),
      run_slice_id: asStr(pick(r, 'run_slice_id', 'runSliceId')),
      run_id: asStr(pick(r, 'run_id', 'runId')),
      target: asStr(pick(r, 'target'), 'agent').toLowerCase(),
      access_level: asStr(pick(r, 'access_level', 'accessLevel')),
      repeat: asInt(pick(r, 'repeat'), 1),
      test_id: asStr(pick(r, 'test_id', 'testId')),
      check_name: asStr(pick(r, 'check_name', 'checkName')),
      check_layer: asCheckLayer(pick(r, 'check_layer', 'checkLayer')),
      score: asNum(pick(r, 'score')),
      threshold: asNum(pick(r, 'threshold')),
      result: asCheckResult(pick(r, 'result')),
      reason: asStr(pick(r, 'reason')),
    }))
    .filter((c) => isCommitted(c.run_slice_id, c.run_id));

  return {
    runs: committedRuns,
    answers,
    checks,
    expected: expectedRows,
    source: 'live',
    expectedUnavailable,
    uncommittedHidden,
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
    // Retained in memoryNotes.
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
    reviewer: asStr(row.reviewer, 'reviewer@contoso.com'),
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
  expected: ExpectedRow,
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
      note: 'No truth DAX query is recorded for this question.',
      error: 'Missing truth_dax.',
    };
  }

  if (source === 'sample') {
    return {
      status: 'success',
      model: expected.model || 'Contoso Sales',
      dax,
      columns: ['[v]'],
      rows: [[expected.truth_value]],
      durationMs: 85,
      note: 'Simulated Synthetic Fixture response. Hosted Fabric deployments run delegated DAX through the sales semantic-model connector under your signed-in identity.',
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
        model: expected.model || 'Contoso Sales',
        dax,
        columns,
        rows: table?.rows ?? [],
        durationMs,
        note: 'Live delegated DAX check via fabric-semanticmodel under your Fabric SSO/RLS identity (historical evaluation scores are not modified).',
      };
    }
    return {
      status: 'error',
      model: expected.model || 'Contoso Sales',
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
      model: expected.model || 'Contoso Sales',
      dax,
      columns: [],
      rows: [],
      durationMs: Date.now() - started,
      note: 'Configure the optional sales fabric-semanticmodel connector in rayfin/rayfin.yml to enable live DAX verification.',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
