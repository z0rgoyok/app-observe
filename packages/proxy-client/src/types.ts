export interface ScenarioSessionAuthority {
  readonly proxyInstanceId: string;
  readonly sessionId: string;
  readonly leaseId: string;
  readonly fencingToken: number;
}

export interface OwnedScenarioSession {
  readonly schemaVersion: number;
  readonly ownership: 'owned';
  readonly proxyInstanceId: string;
  readonly runId: string;
  readonly mode: 'scenario' | 'passthrough';
  readonly authority: ScenarioSessionAuthority;
  readonly dataPort: number;
  readonly expiresAt: string;
  readonly capability: ScenarioSessionCapability;
}

export interface ScenarioHeartbeat {
  readonly schemaVersion: number;
  readonly authority: ScenarioSessionAuthority;
  readonly expiresAt: string;
}

export interface ScenarioSessionSnapshot {
  readonly schemaVersion: number;
  readonly proxyInstanceId: string;
  readonly runId: string;
  readonly mode: string;
  readonly authority: ScenarioSessionAuthority;
  readonly dataPort: number;
  readonly expiresAt: string;
  readonly lifecycleState: string;
}

export interface ScenarioReleaseReceipt {
  readonly schemaVersion: number;
  readonly proxyInstanceId: string;
  readonly sessionId: string;
  readonly releasedActivationId: string | null;
}

export interface ScenarioEnvironmentEventPage {
  readonly [key: string]: unknown;
}

export interface ScenarioRouteDefinition {
  readonly method: string;
  readonly path: string;
}

export interface ScenarioSessionClientOptions {
  readonly controlUrl: string;
  readonly authorizationHeaders: ScenarioAuthorizationHeaders;
  readonly requestTimeoutMs?: number;
  readonly maxControlBytes?: number;
  readonly maxEventBytes?: number;
  readonly fetch?: typeof fetch;
}

export type ScenarioAuthorizationHeaders =
  | Readonly<Record<string, string>>
  | (() => Promise<Readonly<Record<string, string>>> | Readonly<Record<string, string>>);

export interface ScenarioSessionRequestOptions {
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal | undefined;
}

export interface EnvironmentEventRequest extends ScenarioSessionRequestOptions {
  readonly afterSequence: number;
  readonly waitMillis?: number;
  readonly limit?: number;
  readonly byteLimit?: number;
}

export class ScenarioSessionClientError extends Error {
  constructor(
    readonly code: string,
    readonly statusCode: number | null,
    readonly outcomeKnown: boolean,
    override readonly cause?: unknown,
  ) {
    super(code);
    this.name = 'ScenarioSessionClientError';
  }
}

export class ScenarioSessionCapability {
  private bytes: Uint8Array | null;

  constructor(value: string) {
    if (!/^[A-Za-z0-9_-]{43}$/u.test(value)) {
      throw new ScenarioSessionClientError('session.capability.invalid', null, true);
    }
    this.bytes = Buffer.from(value, 'ascii');
  }

  authorizationHeaders(): Readonly<Record<string, string>> {
    if (this.bytes === null) {
      throw new ScenarioSessionClientError('session.capability.closed', null, true);
    }
    return { Authorization: `Bearer ${Buffer.from(this.bytes).toString('ascii')}` };
  }

  close(): void {
    this.bytes?.fill(0);
    this.bytes = null;
  }

  toString(): string {
    return 'ScenarioSessionCapability([redacted])';
  }
}

export function validateScenarioRoute(route: ScenarioRouteDefinition): ScenarioRouteDefinition {
  if (!/^[A-Z]+$/u.test(route.method)) {
    throw new TypeError('scenario route method is invalid');
  }
  if (!route.path.startsWith('/') || route.path.includes('?') || route.path.includes('#')) {
    throw new TypeError('scenario route path is invalid');
  }
  return Object.freeze({ method: route.method, path: route.path });
}
