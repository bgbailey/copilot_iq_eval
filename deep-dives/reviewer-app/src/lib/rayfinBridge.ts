import { ConnectorsRayfinClient } from '@microsoft/rayfin-client';
import { ensureSignedInWithFabric, initEmbeddedAuth } from '@microsoft/rayfin-auth-provider-fabric';
import { fabricSemanticModel } from '@microsoft/rayfin-connector-fabric-semanticmodel';
import type { ConnectorsRuntime } from '@microsoft/rayfin-connectors';
import type { ScorecardDataSchema } from '../../rayfin/data/schema';
import { connectorConfig as evalsConfig, type EvalsSchema } from '../../rayfin/connectors/evals/schema';
import { connectorConfig as salesConfig, type SalesSchema } from '../../rayfin/connectors/sales/schema';

export type AppConnectorsSchema = {
  evals: EvalsSchema;
  sales: SalesSchema;
};

const connectorsRuntime: ConnectorsRuntime = {
  sales: fabricSemanticModel(),
};

export const rayfinClient = new ConnectorsRayfinClient<
  ScorecardDataSchema,
  Record<string, never>,
  AppConnectorsSchema
>(
  {
    baseUrl: import.meta.env.VITE_RAYFIN_API_URL ?? '',
    publishableKey: import.meta.env.VITE_RAYFIN_PUBLISHABLE_KEY ?? '',
    authStorage: true,
    connectors: {
      evals: evalsConfig,
      sales: salesConfig,
    },
  },
  connectorsRuntime,
);

export const fabricAuthOptions = {
  workspaceId: import.meta.env.VITE_FABRIC_WORKSPACE_ID ?? '',
  projectId: import.meta.env.VITE_FABRIC_ITEM_ID ?? '',
  fabricPortalUrl: import.meta.env.VITE_FABRIC_PORTAL_URL ?? 'https://app.fabric.microsoft.com',
  returnOrigin: typeof window !== 'undefined' ? window.location.origin : '',
};

export { ensureSignedInWithFabric, initEmbeddedAuth };
