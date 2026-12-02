// Rayfin UserDataFunctions for the Copilot x Fabric IQ Evaluation Scorecard.
// Uses application authentication (`services.functions.auth.type: application`) with
// `AudienceType.Fabric` so Fabric REST calls run under the app owner identity and never expose tokens.
// Every privileged operation enforces fail-closed server-side caller & resource allowlists from
// Functions app environment variables and stamps authoritative reviewer identity server-side.
import { randomUUID } from 'node:crypto';
import {
  AudienceType,
  UserDataFunctions,
  type RayfinContext,
} from '@microsoft/fabric-user-data-functions';

export type ReviewNoteStatusValue = 'approved' | 'needs_model_fix' | 'investigating';

export interface ReviewNoteEntity {
  id: string;
  runId: string;
  questionId?: string;
  status: ReviewNoteStatusValue;
  comment: string;
  reviewer: string;
  createdAt: Date;
}

export type ScorecardDataSchema = {
  ReviewNote: ReviewNoteEntity;
};

const FABRIC_API = 'https://api.fabric.microsoft.com/v1';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_GOLDEN_SET_RE = /^[A-Za-z0-9._/-]{1,128}$/;
const VALID_REVIEW_STATUSES = new Set<ReviewNoteStatusValue>(['approved', 'needs_model_fix', 'investigating']);

type IdentityBag = Record<string, unknown>;
type ContextWithIdentity = {
  user?: IdentityBag;
  claims?: IdentityBag;
  identity?: IdentityBag;
  accessToken?: string;
};

function assertUuid(label: string, value: string): string {
  const trimmed = String(value ?? '').trim();
  if (!UUID_RE.test(trimmed)) {
    throw new Error(`Invalid ${label}: expected a canonical UUID.`);
  }
  return trimmed;
}

function assertBoundedString(label: string, value: string, maxLen: number): string {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) {
    throw new Error(`Invalid ${label}: value is required.`);
  }
  if (trimmed.length > maxLen) {
    throw new Error(`Invalid ${label}: exceeds maximum length of ${maxLen} characters.`);
  }
  return trimmed;
}

function assertReviewStatus(value: string): ReviewNoteStatusValue {
  const trimmed = String(value ?? '').trim() as ReviewNoteStatusValue;
  if (!VALID_REVIEW_STATUSES.has(trimmed)) {
    throw new Error('Invalid status: expected approved, needs_model_fix, or investigating.');
  }
  return trimmed;
}

function sanitizeGoldenSet(value?: string): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (!SAFE_GOLDEN_SET_RE.test(trimmed) || trimmed.includes('..')) {
    throw new Error('Invalid goldenSet path: only alphanumeric, ., _, -, and / characters are allowed.');
  }
  return trimmed;
}

function parseSingleUuidEnv(envName: string): string {
  const raw = String(process.env[envName] ?? '').trim();
  if (!raw || !UUID_RE.test(raw)) {
    throw new Error(`403 Forbidden: Server allowlist ${envName} is not configured with a valid UUID.`);
  }
  return raw.toLowerCase();
}

function parseUuidListEnv(envName: string): Set<string> {
  const raw = String(process.env[envName] ?? '').trim();
  const entries = raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (entries.length === 0 || entries.some((entry) => !UUID_RE.test(entry))) {
    throw new Error(`403 Forbidden: Server allowlist ${envName} is not configured with valid UUIDs.`);
  }
  return new Set(entries.map((entry) => entry.toLowerCase()));
}

function parseUpnList(raw: string | undefined): Set<string> {
  return new Set(
    String(raw ?? '')
      .split(',')
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean),
  );
}

function assertAllowedWorkspaceId(workspaceId: string): string {
  const wsId = assertUuid('workspaceId', workspaceId);
  const allowed = parseSingleUuidEnv('CFEVAL_ALLOWED_WORKSPACE_ID');
  if (wsId.toLowerCase() !== allowed) {
    throw new Error('403 Forbidden: Requested workspaceId is not allowed by CFEVAL_ALLOWED_WORKSPACE_ID.');
  }
  return wsId;
}

function assertAllowedNotebookId(notebookId: string): string {
  const nbId = assertUuid('notebookId', notebookId);
  const allowed = parseUuidListEnv('CFEVAL_ALLOWED_NOTEBOOK_IDS');
  if (!allowed.has(nbId.toLowerCase())) {
    throw new Error('403 Forbidden: Requested notebookId is not in CFEVAL_ALLOWED_NOTEBOOK_IDS.');
  }
  return nbId;
}

function assertAllowedSqlEndpointId(sqlEndpointId: string): string {
  const sqlId = assertUuid('sqlEndpointId', sqlEndpointId);
  const allowed = parseSingleUuidEnv('CFEVAL_ALLOWED_SQL_ENDPOINT_ID');
  if (sqlId.toLowerCase() !== allowed) {
    throw new Error('403 Forbidden: Requested sqlEndpointId is not allowed by CFEVAL_ALLOWED_SQL_ENDPOINT_ID.');
  }
  return sqlId;
}

function pickIdentityClaim(bag: unknown): string | null {
  if (!bag || typeof bag !== 'object') return null;
  const record = bag as IdentityBag;
  for (const key of ['upn', 'preferred_username', 'email', 'sub']) {
    const val = record[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim().toLowerCase();
    }
  }
  return null;
}

function decodeRuntimeJwtPayload(token: string): IdentityBag | null {
  const raw = token.trim().replace(/^Bearer\s+/i, '');
  const parts = raw.split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const decoded = Buffer.from(parts[1], 'base64url').toString('utf8');
    const parsed = JSON.parse(decoded) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as IdentityBag) : null;
  } catch {
    return null;
  }
}

// Reads caller identity strictly from the server-verified invocation context, never request arguments.
function extractAuthenticatedCaller(ctx: unknown): string {
  const record = (ctx && typeof ctx === 'object' ? ctx : {}) as ContextWithIdentity;
  const fromContext =
    pickIdentityClaim(record.user) ??
    pickIdentityClaim(record.claims) ??
    pickIdentityClaim(record.identity);
  if (fromContext) return fromContext;

  if (typeof record.accessToken === 'string' && record.accessToken.trim().length > 0) {
    const fromToken = pickIdentityClaim(decodeRuntimeJwtPayload(record.accessToken));
    if (fromToken) return fromToken;
  }

  throw new Error('403 Forbidden: Authenticated caller identity is missing or unverifiable.');
}

function assertOperatorCaller(ctx: unknown, operation: string): string {
  const caller = extractAuthenticatedCaller(ctx);
  const operators = parseUpnList(process.env.CFEVAL_OPERATOR_UPNS);
  if (operators.size === 0) {
    throw new Error('403 Forbidden: CFEVAL_OPERATOR_UPNS is not configured on the Functions host.');
  }
  if (!operators.has(caller)) {
    throw new Error(`403 Forbidden: Caller is not authorized for ${operation}.`);
  }
  return caller;
}

function assertApproverCaller(caller: string): void {
  const configuredApprovers = parseUpnList(process.env.CFEVAL_APPROVER_UPNS);
  const allowlist = configuredApprovers.size > 0
    ? configuredApprovers
    : parseUpnList(process.env.CFEVAL_OPERATOR_UPNS);
  if (allowlist.size === 0) {
    throw new Error('403 Forbidden: Neither CFEVAL_APPROVER_UPNS nor CFEVAL_OPERATOR_UPNS is configured on the Functions host.');
  }
  if (!allowlist.has(caller)) {
    throw new Error('403 Forbidden: Caller is not authorized to record approved release sign-offs.');
  }
}

function extractJobInstanceId(location: string, bodyId?: unknown): string {
  if (typeof bodyId === 'string' && UUID_RE.test(bodyId.trim())) {
    return bodyId.trim();
  }
  const match = location.match(/\/jobs\/instances\/([0-9a-f-]{36})(?:[/?#]|$)/i);
  return match ? match[1] : '';
}

async function readSanitizedError(resp: Response): Promise<string> {
  try {
    const data = (await resp.json()) as { message?: string; errorCode?: string; error?: { message?: string } };
    const msg = data.message ?? data.error?.message ?? data.errorCode;
    if (msg) return `Fabric API error (${resp.status}): ${String(msg).slice(0, 300)}`;
  } catch {
    // Fall back to HTTP status text when response body is not JSON.
  }
  return `Fabric API error (${resp.status} ${resp.statusText || 'request failed'})`;
}

const udf = new UserDataFunctions();

udf.func(
  'triggerNotebookRun',
  async (
    ctx: RayfinContext<ScorecardDataSchema, AudienceType.Fabric>,
    workspaceId: string,
    notebookId: string,
    goldenSet: string = '',
  ): Promise<{ jobInstanceId: string; status: string; location: string }> => {
    assertOperatorCaller(ctx, 'triggerNotebookRun');
    const wsId = assertAllowedWorkspaceId(workspaceId);
    const nbId = assertAllowedNotebookId(notebookId);
    const safeGoldenSet = sanitizeGoldenSet(goldenSet);

    const parameters: Record<string, { value: string | boolean; type: 'string' | 'bool' }> = {
      execution_mode: { value: 'live_copilot_chat', type: 'string' },
      publish_to_eventhouse: { value: true, type: 'bool' },
    };
    if (safeGoldenSet) {
      parameters.golden_set = { value: safeGoldenSet, type: 'string' };
    }
    const payload = { executionData: { parameters } };

    const resp = await fetch(
      `${FABRIC_API}/workspaces/${wsId}/items/${nbId}/jobs/instances?jobType=RunNotebook`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ctx.Tokens.Fabric}`,
          'Content-Type': 'application/json',
          'x-ms-fabric-skill': 'spark-cli',
        },
        body: JSON.stringify(payload),
      },
    );

    if (!resp.ok) {
      throw new Error(await readSanitizedError(resp));
    }

    const location = resp.headers.get('location') ?? resp.headers.get('Location') ?? '';
    let body: { id?: string; status?: string } = {};
    try {
      if (resp.status !== 202 || resp.headers.get('content-type')?.includes('json')) {
        body = (await resp.json()) as { id?: string; status?: string };
      }
    } catch {
      body = {};
    }

    const jobInstanceId = extractJobInstanceId(location, body.id);
    const status = body.status ?? (resp.status === 202 ? 'NotStarted' : 'InProgress');
    return { jobInstanceId, status, location };
  },
  [],
);

udf.func(
  'getNotebookJobStatus',
  async (
    ctx: RayfinContext<ScorecardDataSchema, AudienceType.Fabric>,
    workspaceId: string,
    notebookId: string,
    jobInstanceId: string,
  ): Promise<{
    jobInstanceId: string;
    status: string;
    startTimeUtc: string | null;
    endTimeUtc: string | null;
    failureReason: string | null;
  }> => {
    assertOperatorCaller(ctx, 'getNotebookJobStatus');
    const wsId = assertAllowedWorkspaceId(workspaceId);
    const nbId = assertAllowedNotebookId(notebookId);
    const jobId = assertUuid('jobInstanceId', jobInstanceId);

    const resp = await fetch(
      `${FABRIC_API}/workspaces/${wsId}/items/${nbId}/jobs/instances/${jobId}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${ctx.Tokens.Fabric}`,
          'x-ms-fabric-skill': 'spark-cli',
        },
      },
    );

    if (!resp.ok) {
      throw new Error(await readSanitizedError(resp));
    }

    const data = (await resp.json()) as {
      id?: string;
      status?: string;
      startTimeUtc?: string;
      endTimeUtc?: string;
      failureReason?: { message?: string } | string | null;
    };

    const failureReason = typeof data.failureReason === 'string'
      ? data.failureReason
      : data.failureReason?.message ?? null;

    return {
      jobInstanceId: data.id ?? jobId,
      status: data.status ?? 'InProgress',
      startTimeUtc: data.startTimeUtc ?? null,
      endTimeUtc: data.endTimeUtc ?? null,
      failureReason,
    };
  },
  [],
);

udf.func(
  'syncSqlEndpoint',
  async (
    ctx: RayfinContext<ScorecardDataSchema, AudienceType.Fabric>,
    workspaceId: string,
    sqlEndpointId: string,
    timeoutMinutes: number = 3,
  ): Promise<{ status: 'Succeeded' | 'Submitted'; operationId: string | null }> => {
    assertOperatorCaller(ctx, 'syncSqlEndpoint');
    const wsId = assertAllowedWorkspaceId(workspaceId);
    const sqlId = assertAllowedSqlEndpointId(sqlEndpointId);
    const clampedTimeout = Math.max(1, Math.min(15, Math.floor(timeoutMinutes ?? 3)));

    const resp = await fetch(
      `${FABRIC_API}/workspaces/${wsId}/sqlEndpoints/${sqlId}/refreshMetadata`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ctx.Tokens.Fabric}`,
          'Content-Type': 'application/json',
          'x-ms-fabric-skill': 'sqldw-cli',
        },
        body: JSON.stringify({ timeout: { timeUnit: 'Minutes', value: clampedTimeout } }),
      },
    );

    if (resp.status !== 200 && resp.status !== 202) {
      throw new Error(await readSanitizedError(resp));
    }

    const operationId = resp.headers.get('x-ms-operation-id') ?? resp.headers.get('X-Ms-Operation-Id') ?? null;
    return {
      status: resp.status === 202 ? 'Submitted' : 'Succeeded',
      operationId,
    };
  },
  [],
);

udf.func(
  'submitReviewNote',
  async (
    ctx: RayfinContext<ScorecardDataSchema>,
    runId: string,
    status: ReviewNoteStatusValue,
    comment: string,
    questionId: string = '',
  ): Promise<ReviewNoteEntity> => {
    const caller = extractAuthenticatedCaller(ctx);
    const cleanRunId = assertBoundedString('runId', runId, 128);
    const cleanStatus = assertReviewStatus(status);
    const cleanComment = assertBoundedString('comment', comment, 2000);
    const cleanQuestionId = questionId != null && String(questionId).trim()
      ? assertBoundedString('questionId', String(questionId), 64)
      : undefined;

    if (cleanStatus === 'approved') {
      assertApproverCaller(caller);
    }

    const createdAt = new Date();
    const record: Omit<ReviewNoteEntity, 'questionId'> & { questionId?: string } = {
      id: randomUUID(),
      runId: cleanRunId,
      status: cleanStatus,
      comment: cleanComment,
      reviewer: caller,
      createdAt,
    };
    if (cleanQuestionId) {
      record.questionId = cleanQuestionId;
    }

    return await ctx.getDataClient().ReviewNote.create(record);
  },
  [],
);

export default udf;
