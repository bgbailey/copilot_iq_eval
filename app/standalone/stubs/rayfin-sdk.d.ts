// Minimal type stubs so the preview type-checks without the Rayfin packages.
// The real packages come with `npm create @microsoft/rayfin` (see app/README.md).
declare module '@microsoft/rayfin-client' {
  import type { ConnectorsRuntime } from '@microsoft/rayfin-connectors';
  export type Session = { isAuthenticated: boolean; user?: { email?: string } } | null;
  export interface Auth {
    getSession(): Session;
    onSessionChange(cb: (s: Session) => void): () => void;
    signOut(): Promise<void>;
  }
  export class ConnectorsRayfinClient<D, F, C> {
    constructor(
      config: { baseUrl: string; publishableKey: string; authStorage?: boolean; connectors: Record<string, unknown> },
      connectorsRuntime?: ConnectorsRuntime,
    );
    readonly auth: Auth;
    readonly data?: D;
    readonly functions?: F;
    readonly connectors: C;
    readonly schemas?: [D, F];
  }
}
declare module '@microsoft/rayfin-auth-provider-fabric' {
  import type { Auth, Session } from '@microsoft/rayfin-client';
  export interface FabricAuthOptions { workspaceId: string; projectId: string; fabricPortalUrl: string; returnOrigin: string }
  export function ensureSignedInWithFabric(auth: Auth, options: FabricAuthOptions): Promise<NonNullable<Session>>;
  export function initEmbeddedAuth(auth: Auth, options: FabricAuthOptions): Promise<Session>;
}
declare module '@microsoft/rayfin-core' {
  type Decorator = (value: unknown, context: unknown) => void;
  export interface PolicyExpression {
    and(expr: PolicyExpression): PolicyExpression;
    or(expr: PolicyExpression): PolicyExpression;
    toString(): string;
  }
  export interface PolicyOperandRef {
    eq(value: unknown): PolicyExpression;
    neq(value: unknown): PolicyExpression;
  }
  export interface ClaimsDsl {
    sub: PolicyOperandRef;
    email: PolicyOperandRef;
    role: PolicyOperandRef;
  }
  export type ItemProxy<T = unknown> = { [K in keyof T]-?: PolicyOperandRef };
  export interface RoleDeclarationOptions<TEntity extends object = object> {
    policy?(claims: ClaimsDsl, item: ItemProxy<TEntity>): PolicyExpression;
    include?: (keyof TEntity)[];
    exclude?: (keyof TEntity)[];
  }
  export type SimpleAction = 'create' | 'read' | 'update' | 'delete' | 'execute' | '*';
  export function role<TEntity extends object = object>(
    roleName: 'authenticated' | 'anonymous',
    actions: SimpleAction | SimpleAction[],
    options?: RoleDeclarationOptions<TEntity>,
  ): Decorator;
  export function entity(name?: string): Decorator;
  export function text(options?: object): Decorator;
  export function int(options?: object): Decorator;
  export function decimal(options?: object): Decorator;
  export function date(options?: object): Decorator;
  export function boolean(options?: object): Decorator;
  export function uuid(options?: object): Decorator;
  export function set(...values: unknown[]): Decorator;
}
declare module '@microsoft/rayfin-connectors' {
  export type ConnectorConfig = { connector: string; operations: readonly string[]; entities?: Record<string, readonly string[]> };
  export interface OperationRuntime {
    decodeBinary?: (data: ArrayBuffer) => unknown;
    invoke?: (ctx: unknown, next: (ctx: unknown) => Promise<unknown>) => Promise<unknown>;
  }
  export interface ConnectorRuntime {
    operations?: Record<string, OperationRuntime>;
  }
  export type ConnectorsRuntime = Record<string, ConnectorRuntime>;
  export function Source(options: { schema: string; table: string; primaryKey: readonly string[] }): new () => object;
}
declare module '@microsoft/rayfin-connector-fabric-graphql' {
  export type GraphQLBackedConnector<S, C> = { [K in keyof S]: unknown } & { readonly config?: C };
}
