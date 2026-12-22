import { ConnectorsRayfinClient } from '@microsoft/rayfin-client';
import { ensureSignedInWithFabric, initEmbeddedAuth } from '@microsoft/rayfin-auth-provider-fabric';
import { fabricSemanticModel } from '@microsoft/rayfin-connector-fabric-semanticmodel';
import type { ConnectorsRuntime } from '@microsoft/rayfin-connectors';
import type { TrackerDataSchema } from '../../rayfin/data/schema';
import { connectorConfig as salesConfig, type SalesSchema } from '../../rayfin/connectors/sales/schema';

type AppConnectorsSchema = {
  sales: SalesSchema;
};

const connectorsRuntime: ConnectorsRuntime = {
  sales: fabricSemanticModel(),
};

export const client = new ConnectorsRayfinClient<TrackerDataSchema, Record<string, never>, AppConnectorsSchema>(
  {
    baseUrl: import.meta.env.VITE_RAYFIN_API_URL ?? '',
    publishableKey: import.meta.env.VITE_RAYFIN_PUBLISHABLE_KEY ?? '',
    authStorage: true,
    connectors: { sales: salesConfig },
  },
  connectorsRuntime,
);

const fabricAuthOptions = {
  workspaceId: import.meta.env.VITE_FABRIC_WORKSPACE_ID ?? '',
  projectId: import.meta.env.VITE_FABRIC_ITEM_ID ?? '',
  fabricPortalUrl: import.meta.env.VITE_FABRIC_PORTAL_URL ?? 'https://app.fabric.microsoft.com',
  returnOrigin: window.location.origin,
};

export const initAuth = () => initEmbeddedAuth(client.auth, fabricAuthOptions);
export const signIn = () => ensureSignedInWithFabric(client.auth, fabricAuthOptions);
