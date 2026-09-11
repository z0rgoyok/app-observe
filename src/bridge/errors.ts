export class BridgeWireError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly category: string | null,
  ) {
    super(message);
    this.name = 'BridgeWireError';
  }
}

export class BridgePreflightError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BridgePreflightError';
  }
}

export class BridgeInstanceMismatchError extends Error {
  constructor(
    message: string,
    readonly expected: string,
    readonly actual: string,
  ) {
    super(message);
    this.name = 'BridgeInstanceMismatchError';
  }
}

export class BridgeActionError extends Error {
  constructor(
    message: string,
    readonly status: string,
    readonly stopReason: string | null,
    readonly matchedCount: number,
  ) {
    super(message);
    this.name = 'BridgeActionError';
  }
}

export class BridgeEnvelopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BridgeEnvelopeError';
  }
}

