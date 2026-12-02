// Capability adapter for Fabric Apps full-BaaS features (ReviewNote entity, delegated
// fabric-semanticmodel DAX verification, and UserDataFunctions notebook/SQL triggers).
// Works 100% offline in sample mode and degrades gracefully in --minimal live deployments.
import { baasBridge, type RawReviewNote, type ReviewNoteStatusValue } from './baasBindings';
import type { DataSource } from './loadState';

export type ReviewNoteStatus = ReviewNoteStatusValue;

export interface ReviewNoteRecord {
  id: string;
  runId: string;
  questionId: string | null;
  status: ReviewNoteStatus;
  comment: string;
  reviewer: string;
  createdAt: string;
}

export interface LiveDaxVerification {
  modelName: string;
  dax: string;
  status: 'success' | 'error' | 'unavailable';
  columns?: string[];
  rows?: unknown[][];
  rowCount?: number;
  durationMs?: number;
  identityNote: string;
  error?: string;
}

export interface NotebookJobStatus {
  jobInstanceId: string;
  notebookName: string;
  status: 'NotStarted' | 'InProgress' | 'Completed' | 'Failed';
  startedAt: string;
  detail?: string;
}

export interface SqlSyncResult {
  status: 'Succeeded' | 'Submitted' | 'Error';
  message: string;
  syncedAt: string;
}

export interface BaasCapabilities {
  mode: 'simulated' | 'live-full' | 'live-minimal';
  hasData: boolean;
  hasFunctions: boolean;
  canReadNotes: boolean;
  canWriteNotes: boolean;
  canRunFunctions: boolean;
  canVerifyDax: boolean;
  semanticModelConnectors: readonly string[];
}

export function getBaasCapabilities(source: DataSource): BaasCapabilities {
  if (source === 'sample') {
    return {
      mode: 'simulated',
      hasData: true,
      hasFunctions: true,
      canReadNotes: true,
      canWriteNotes: true,
      canRunFunctions: true,
      canVerifyDax: true,
      semanticModelConnectors: ['Sales Analytics', 'Finance', 'Operations'],
    };
  }
  const canReadNotes = baasBridge.hasData && Boolean(baasBridge.listReviewNotes);
  const canWriteNotes = baasBridge.hasData && baasBridge.hasFunctions && Boolean(baasBridge.createReviewNote);
  const canRunFunctions = baasBridge.hasFunctions && Boolean(baasBridge.invokeTriggerNotebookRun);
  const canVerifyDax = baasBridge.semanticModelConnectors.length > 0 && Boolean(baasBridge.executeSemanticModelDax);
  const hasAny = baasBridge.hasData || baasBridge.hasFunctions || canVerifyDax;
  return {
    mode: hasAny ? 'live-full' : 'live-minimal',
    hasData: baasBridge.hasData,
    hasFunctions: baasBridge.hasFunctions,
    canReadNotes,
    canWriteNotes,
    canRunFunctions,
    canVerifyDax,
    semanticModelConnectors: baasBridge.semanticModelConnectors,
  };
}

const NOTES_STORAGE_KEY = 'cfeval.scorecard.reviewNotes.v1';

const SEEDED_SAMPLE_NOTES: readonly ReviewNoteRecord[] = [
  {
    id: '2f59d6d0-8c34-4a51-9b19-1c0a6e110002',
    runId: 'run-20261025-090000-01-baseline',
    questionId: 'Q02',
    status: 'needs_model_fix',
    comment: 'Gross vs. Net Revenue disambiguation missing in Sales Analytics measure descriptions; Copilot routed revenue lookup to Finance. Updated measure synonyms and AI instructions before Run 6.',
    reviewer: 'bi.engineer@contoso.com',
    createdAt: '2026-10-26T16:20:00.000Z',
  },
  {
    id: '9e2c11a8-4b75-4f22-8f64-7a882b110008',
    runId: 'run-20261101-100000-08-tuned',
    questionId: null,
    status: 'approved',
    comment: 'Approved for release: 8/8 paired pass rate (0 regressions vs. baseline), zero decoy hits, and verified engine DAX routing across Sales Analytics, Finance, and Operations.',
    reviewer: 'release.lead@contoso.com',
    createdAt: '2026-11-01T14:35:00.000Z',
  },
];

let memorySampleNotes: ReviewNoteRecord[] | null = null;

function generateUuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const hex = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-a${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

function readSampleNotes(): ReviewNoteRecord[] {
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      const raw = globalThis.localStorage.getItem(NOTES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) return parsed as ReviewNoteRecord[];
      }
      const seeded = [...SEEDED_SAMPLE_NOTES];
      globalThis.localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(seeded));
      return seeded;
    }
  } catch {
    // Fall back to in-memory storage when localStorage is unavailable or blocked.
  }
  if (!memorySampleNotes) memorySampleNotes = [...SEEDED_SAMPLE_NOTES];
  return [...memorySampleNotes];
}

function writeSampleNotes(notes: ReviewNoteRecord[]): void {
  memorySampleNotes = [...notes];
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      globalThis.localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(notes));
    }
  } catch {
    // Safe fallback: already retained in memorySampleNotes.
  }
}

function normalizeNote(raw: RawReviewNote): ReviewNoteRecord {
  const createdAt = raw.createdAt instanceof Date
    ? raw.createdAt.toISOString()
    : String(raw.createdAt ?? new Date().toISOString());
  const status: ReviewNoteStatus =
    raw.status === 'approved' || raw.status === 'needs_model_fix' || raw.status === 'investigating'
      ? raw.status
      : 'investigating';
  return {
    id: String(raw.id),
    runId: String(raw.runId),
    questionId: raw.questionId ? String(raw.questionId) : null,
    status,
    comment: String(raw.comment ?? ''),
    reviewer: String(raw.reviewer ?? 'unknown@contoso.com'),
    createdAt,
  };
}

function sortNotesNewestFirst(notes: ReviewNoteRecord[]): ReviewNoteRecord[] {
  return [...notes].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export interface ListNotesFilter {
  runId?: string;
  questionId?: string | null;
}

export async function listNotes(source: DataSource, filter?: ListNotesFilter): Promise<ReviewNoteRecord[]> {
  let rows: ReviewNoteRecord[];
  if (source === 'sample') {
    rows = readSampleNotes();
  } else if (baasBridge.hasData && baasBridge.listReviewNotes) {
    const raw = await baasBridge.listReviewNotes(filter?.runId, filter?.questionId);
    rows = raw.map(normalizeNote);
  } else {
    return [];
  }
  const filtered = rows.filter((n) => {
    if (filter?.runId && n.runId !== filter.runId) return false;
    if (filter && 'questionId' in filter && filter.questionId !== undefined) {
      return (n.questionId ?? null) === filter.questionId;
    }
    return true;
  });
  return sortNotesNewestFirst(filtered);
}

export interface SaveNoteInput {
  runId: string;
  questionId: string | null;
  status: ReviewNoteStatus;
  comment: string;
  /** Used only in offline sample preview; ignored in live mode where the server stamps caller identity. */
  reviewer?: string;
}

export async function saveNote(source: DataSource, input: SaveNoteInput): Promise<ReviewNoteRecord> {
  const comment = input.comment.trim();
  const runId = input.runId.trim();
  if (!runId) throw new Error('Run ID is required for a review note.');
  if (!comment) throw new Error('Please enter a review comment before saving.');

  const questionId = input.questionId && input.questionId.trim() ? input.questionId.trim() : null;

  if (source === 'sample') {
    const now = new Date();
    const record: ReviewNoteRecord = {
      id: generateUuid(),
      runId,
      questionId,
      status: input.status,
      comment,
      reviewer: input.reviewer?.trim() || 'reviewer@contoso.com',
      createdAt: now.toISOString(),
    };
    const existing = readSampleNotes();
    writeSampleNotes([record, ...existing]);
    return record;
  }

  if (!baasBridge.hasData || !baasBridge.hasFunctions || !baasBridge.createReviewNote) {
    throw new Error('ReviewNote persistence requires both services.data and services.functions (submitReviewNote) enabled with --full-baas.');
  }

  // Live writes invoke the server-side `submitReviewNote` Function; never send a client-forged reviewer.
  const created = await baasBridge.createReviewNote({
    runId,
    questionId,
    status: input.status,
    comment,
  });
  return normalizeNote(created);
}

function simulatedDaxPreview(modelName: string, dax: string): { columns: string[]; rows: unknown[][] } {
  const lower = dax.toLowerCase();
  if (lower.includes('gross revenue') && (lower.includes('quarter') || lower.includes('q4') || lower.includes('latest') || lower.includes('max('))) {
    return { columns: ['Period', '[Gross Revenue]'], rows: [['Q4 FY2025', 3410000]] };
  }
  if (lower.includes('gross revenue')) {
    return { columns: ['Fiscal Year', '[Gross Revenue]'], rows: [['FY2025', 12840000]] };
  }
  if (lower.includes('net revenue')) {
    return { columns: ['Fiscal Year', '[Net Revenue]'], rows: [['FY2025', 11950000]] };
  }
  if (lower.includes('units') || lower.includes('quantity')) {
    return { columns: ['Quarter', '[Units Sold]'], rows: [['Q2 FY2025', 48210]] };
  }
  if (lower.includes('margin')) {
    return { columns: ['Fiscal Year', '[Gross Margin %]'], rows: [['FY2025', 41.6]] };
  }
  if (lower.includes('resolution') || lower.includes('mttr') || lower.includes('hours')) {
    return { columns: ['Severity', '[Avg Resolution Hours]'], rows: [['Sev1', 6.4]] };
  }
  if (lower.includes('incident') || lower.includes('sev1')) {
    return { columns: ['Severity', '[Sev1 Incidents]'], rows: [['Sev1', 312]] };
  }
  return {
    columns: ['Semantic Model', 'Value'],
    rows: [[modelName || 'Contoso Semantic Model', 12840000]],
  };
}

export async function verifyReferenceDaxLive(
  source: DataSource,
  modelName: string,
  dax: string,
): Promise<LiveDaxVerification> {
  const query = dax.trim();
  if (!query) {
    return {
      modelName,
      dax,
      status: 'error',
      identityNote: 'No reference DAX expression is attached to this question.',
      error: 'Reference DAX is empty.',
    };
  }

  if (source === 'sample') {
    const preview = simulatedDaxPreview(modelName, query);
    return {
      modelName: modelName || 'Sales Analytics',
      dax: query,
      status: 'success',
      columns: preview.columns,
      rows: preview.rows,
      rowCount: preview.rows.length,
      durationMs: 142,
      identityNote: 'Simulated delegated viewer preview — live Fabric Apps uses fabric-semanticmodel SSO/RLS',
    };
  }

  if (!baasBridge.executeSemanticModelDax || baasBridge.semanticModelConnectors.length === 0) {
    return {
      modelName,
      dax: query,
      status: 'unavailable',
      identityNote: 'Live DAX verification requires a delegated fabric-semanticmodel connector configured with `apply-overlay.mjs --full-baas`.',
      error: 'No fabric-semanticmodel connector is configured in this deployment.',
    };
  }

  const started = Date.now();
  try {
    const res = await baasBridge.executeSemanticModelDax(modelName, query);
    const durationMs = res.durationMs ?? (Date.now() - started);
    if (res.status === 'success') {
      const rows = res.rows ?? [];
      return {
        modelName,
        dax: query,
        status: 'success',
        columns: res.columns ?? [],
        rows,
        rowCount: rows.length,
        durationMs,
        identityNote: 'Live delegated viewer query via fabric-semanticmodel (caller SSO/RLS applied — read-only check; historical verdicts unchanged).',
      };
    }
    return {
      modelName,
      dax: query,
      status: res.status,
      durationMs,
      identityNote: 'Delegated viewer query via fabric-semanticmodel did not return rows.',
      error: res.error ?? 'Semantic model query failed.',
    };
  } catch (err) {
    return {
      modelName,
      dax: query,
      status: 'error',
      durationMs: Date.now() - started,
      identityNote: 'Delegated viewer query via fabric-semanticmodel encountered an error.',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

const simulatedJobs = new Map<string, { notebookName: string; startedAt: string; polls: number; goldenSet: string }>();

export interface TriggerNotebookParams {
  notebookName: string;
  workspaceId?: string;
  notebookId?: string;
  goldenSet?: string;
}

export async function triggerNotebookRun(
  source: DataSource,
  params: TriggerNotebookParams,
): Promise<NotebookJobStatus> {
  const startedAt = new Date().toISOString();
  const notebookName = params.notebookName.trim() || '01_run_evaluation';
  const goldenSet = params.goldenSet?.trim() || 'contoso-smoke.yaml';

  if (source === 'sample') {
    const jobInstanceId = generateUuid();
    simulatedJobs.set(jobInstanceId, { notebookName, startedAt, polls: 0, goldenSet });
    return {
      jobInstanceId,
      notebookName,
      status: 'NotStarted',
      startedAt,
      detail: `Simulated Fabric Jobs API RunNotebook queued for ${goldenSet} (HTTP 202). Poll status to watch completion.`,
    };
  }

  if (!baasBridge.hasFunctions || !baasBridge.invokeTriggerNotebookRun) {
    return {
      jobInstanceId: '',
      notebookName,
      status: 'Failed',
      startedAt,
      detail: 'Notebook trigger requires Rayfin Functions (AudienceType.Fabric). Deploy with `apply-overlay.mjs --full-baas` and enable `services.functions`.',
    };
  }

  const workspaceId = (params.workspaceId ?? import.meta.env.VITE_FABRIC_WORKSPACE_ID ?? '').trim();
  const notebookId = (params.notebookId ?? import.meta.env.VITE_EVAL_NOTEBOOK_ID ?? '').trim();
  if (!workspaceId || !notebookId) {
    return {
      jobInstanceId: '',
      notebookName,
      status: 'Failed',
      startedAt,
      detail: 'Workspace ID and Notebook ID are required (configure VITE_FABRIC_WORKSPACE_ID / VITE_EVAL_NOTEBOOK_ID or enter them in the Run Eval drawer).',
    };
  }

  try {
    const res = await baasBridge.invokeTriggerNotebookRun({
      workspaceId,
      notebookId,
      notebookName,
      goldenSet,
    });
    return {
      jobInstanceId: res.jobInstanceId,
      notebookName,
      status: res.status,
      startedAt,
      detail: res.detail ?? (res.location ? `Job instance submitted (${res.jobInstanceId}).` : `Job ${res.jobInstanceId} submitted.`),
    };
  } catch (err) {
    return {
      jobInstanceId: '',
      notebookName,
      status: 'Failed',
      startedAt,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

export interface GetNotebookJobStatusParams {
  jobInstanceId: string;
  notebookName: string;
  workspaceId?: string;
  notebookId?: string;
}

export async function getNotebookJobStatus(
  source: DataSource,
  params: GetNotebookJobStatusParams,
): Promise<NotebookJobStatus> {
  const nowIso = new Date().toISOString();
  if (source === 'sample') {
    const entry = simulatedJobs.get(params.jobInstanceId);
    if (!entry) {
      return {
        jobInstanceId: params.jobInstanceId,
        notebookName: params.notebookName,
        status: 'Completed',
        startedAt: nowIso,
        detail: 'Simulated notebook job completed.',
      };
    }
    entry.polls += 1;
    if (entry.polls === 1) {
      return {
        jobInstanceId: params.jobInstanceId,
        notebookName: entry.notebookName,
        status: 'InProgress',
        startedAt: entry.startedAt,
        detail: `Simulated Spark session running ${entry.goldenSet} and collecting SemanticModelLogs DAX trace…`,
      };
    }
    return {
      jobInstanceId: params.jobInstanceId,
      notebookName: entry.notebookName,
      status: 'Completed',
      startedAt: entry.startedAt,
      detail: `Simulated notebook run completed (${entry.goldenSet}). Trigger Sync SQL or Refresh to view latest telemetry.`,
    };
  }

  if (!baasBridge.hasFunctions || !baasBridge.invokeGetNotebookJobStatus) {
    return {
      jobInstanceId: params.jobInstanceId,
      notebookName: params.notebookName,
      status: 'Failed',
      startedAt: nowIso,
      detail: 'Rayfin Functions are not enabled in this deployment.',
    };
  }

  const workspaceId = (params.workspaceId ?? import.meta.env.VITE_FABRIC_WORKSPACE_ID ?? '').trim();
  const notebookId = (params.notebookId ?? import.meta.env.VITE_EVAL_NOTEBOOK_ID ?? '').trim();
  try {
    const res = await baasBridge.invokeGetNotebookJobStatus({
      workspaceId,
      notebookId,
      jobInstanceId: params.jobInstanceId,
      notebookName: params.notebookName,
    });
    return {
      jobInstanceId: res.jobInstanceId || params.jobInstanceId,
      notebookName: params.notebookName,
      status: res.status,
      startedAt: res.startTimeUtc ?? nowIso,
      detail: res.failureReason
        ? `Job failed: ${res.failureReason}`
        : res.endTimeUtc
          ? `Finished at ${res.endTimeUtc}.`
          : `Status: ${res.status}`,
    };
  } catch (err) {
    return {
      jobInstanceId: params.jobInstanceId,
      notebookName: params.notebookName,
      status: 'Failed',
      startedAt: nowIso,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

export interface SyncSqlEndpointParams {
  workspaceId?: string;
  sqlEndpointId?: string;
  timeoutMinutes?: number;
}

export async function syncSqlEndpoint(
  source: DataSource,
  params?: SyncSqlEndpointParams,
): Promise<SqlSyncResult> {
  const syncedAt = new Date().toISOString();
  if (source === 'sample') {
    return {
      status: 'Succeeded',
      message: 'Simulated SQL analytics endpoint metadata sync succeeded across 5 OneLake tables (EvalRun, EvalQuestion, EvalResult, FabricIqQuery, EvalEvent).',
      syncedAt,
    };
  }

  if (!baasBridge.hasFunctions || !baasBridge.invokeSyncSqlEndpoint) {
    return {
      status: 'Error',
      message: 'SQL sync requires Rayfin Functions (AudienceType.Fabric). Deploy with `--full-baas` or run `python -m cfeval sync-sql`.',
      syncedAt,
    };
  }

  const workspaceId = (params?.workspaceId ?? import.meta.env.VITE_FABRIC_WORKSPACE_ID ?? '').trim();
  const sqlEndpointId = (params?.sqlEndpointId ?? import.meta.env.VITE_EVAL_SQL_ENDPOINT_ID ?? '').trim();
  if (!workspaceId || !sqlEndpointId) {
    return {
      status: 'Error',
      message: 'Configure VITE_FABRIC_WORKSPACE_ID and VITE_EVAL_SQL_ENDPOINT_ID to trigger SQL endpoint metadata sync from the app.',
      syncedAt,
    };
  }

  try {
    const res = await baasBridge.invokeSyncSqlEndpoint({
      workspaceId,
      sqlEndpointId,
      timeoutMinutes: params?.timeoutMinutes ?? 3,
    });
    return {
      status: res.status,
      message: res.message ?? (res.operationId ? `Metadata sync ${res.status.toLowerCase()} (operation ${res.operationId}).` : `Metadata sync ${res.status.toLowerCase()}.`),
      syncedAt,
    };
  } catch (err) {
    return {
      status: 'Error',
      message: err instanceof Error ? err.message : String(err),
      syncedAt,
    };
  }
}
