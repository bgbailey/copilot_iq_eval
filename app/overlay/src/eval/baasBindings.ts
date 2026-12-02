// Default BaaS capability bindings (used by offline standalone preview and --minimal deployments).
// Running `apply-overlay.mjs --project <app> --full-baas` replaces this file to wire Rayfin Data
// (ReviewNote), UserDataFunctions (triggerNotebookRun, getNotebookJobStatus, syncSqlEndpoint,
// submitReviewNote), and any configured `fabric-semanticmodel` connectors in `rayfin/rayfin.yml`.
import type { ConnectorsRuntime } from '@microsoft/rayfin-connectors';

export type ReviewNoteStatusValue = 'approved' | 'needs_model_fix' | 'investigating';

export interface RawReviewNote {
  id: string;
  runId: string;
  questionId?: string | null;
  status: ReviewNoteStatusValue;
  comment: string;
  reviewer: string;
  createdAt: string | Date;
}

export interface CreateReviewNoteInput {
  runId: string;
  questionId?: string | null;
  status: ReviewNoteStatusValue;
  comment: string;
}

export interface RawDaxExecutionResult {
  status: 'success' | 'error' | 'unavailable';
  columns?: string[];
  rows?: unknown[][];
  durationMs?: number;
  error?: string;
}

export interface TriggerNotebookInput {
  workspaceId: string;
  notebookId: string;
  notebookName: string;
  goldenSet?: string;
}

export interface RawNotebookTriggerResult {
  jobInstanceId: string;
  status: 'NotStarted' | 'InProgress' | 'Completed' | 'Failed';
  location?: string;
  detail?: string;
}

export interface NotebookJobStatusInput {
  workspaceId: string;
  notebookId: string;
  jobInstanceId: string;
  notebookName: string;
}

export interface RawNotebookJobStatusResult {
  jobInstanceId: string;
  status: 'NotStarted' | 'InProgress' | 'Completed' | 'Failed';
  startTimeUtc?: string;
  endTimeUtc?: string;
  failureReason?: string;
}

export interface SyncSqlInput {
  workspaceId: string;
  sqlEndpointId: string;
  timeoutMinutes?: number;
}

export interface RawSqlSyncResult {
  status: 'Succeeded' | 'Submitted' | 'Error';
  operationId?: string;
  message?: string;
}

export interface BaasBridge {
  readonly mode: 'minimal' | 'full-baas';
  readonly hasData: boolean;
  readonly hasFunctions: boolean;
  readonly semanticModelConnectors: readonly string[];
  listReviewNotes?: (runId?: string, questionId?: string | null) => Promise<RawReviewNote[]>;
  createReviewNote?: (input: CreateReviewNoteInput) => Promise<RawReviewNote>;
  executeSemanticModelDax?: (modelName: string, dax: string) => Promise<RawDaxExecutionResult>;
  invokeTriggerNotebookRun?: (params: TriggerNotebookInput) => Promise<RawNotebookTriggerResult>;
  invokeGetNotebookJobStatus?: (params: NotebookJobStatusInput) => Promise<RawNotebookJobStatusResult>;
  invokeSyncSqlEndpoint?: (params: SyncSqlInput) => Promise<RawSqlSyncResult>;
}

export type ExtraConnectorsSchema = Record<never, never>;
export const extraConnectors: Record<string, never> = {};
export const extraConnectorRuntimes: ConnectorsRuntime | undefined = undefined;

export const baasBridge: BaasBridge = {
  mode: 'minimal',
  hasData: false,
  hasFunctions: false,
  semanticModelConnectors: [],
};
