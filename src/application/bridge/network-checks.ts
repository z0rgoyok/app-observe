import {
  BridgeAlreadyActivatedError, BridgeForeignBindingError,
  BridgePartialReceiptError, BridgePreconditionError,
} from '../../domain/bridge/network-types.js';
import type {
  BridgeNetworkStatusResult, NetworkReceipt, PreflightExpectations,
  PreparedNetwork, StartBarrierActivationInfo,
} from '../../domain/bridge/network-types.js';
import {
  activationEqual, authorityEqual, routeEqual, sessionBindingEqual,
} from '../../infrastructure/bridge/network-wire.js';

function assertOptionalMatch<T>(
  actual: T | null,
  expected: T | null | undefined,
  equal: (actual: T, expected: T) => boolean,
  message: string,
): void {
  if (expected === undefined) return;
  const matches = actual === null || expected === null
    ? actual === expected
    : equal(actual, expected);
  if (!matches) throw new BridgePreconditionError(message);
}

export function assertExpectations(
  expectations: PreflightExpectations,
  result: BridgeNetworkStatusResult,
): void {
  const { network, startBarrier } = result;
  if (expectations.networkState !== undefined && network.state !== expectations.networkState) {
    throw new BridgePreconditionError(
      `network state ${network.state} != expected ${expectations.networkState}`,
    );
  }
  assertOptionalMatch(network.authority, expectations.authority, authorityEqual,
    'network authority does not match expectation');
  assertOptionalMatch(network.route, expectations.route, routeEqual,
    'network route does not match expectation');
  assertOptionalMatch(network.sessionBinding, expectations.sessionBinding, sessionBindingEqual,
    'network sessionBinding does not match expectation');
  if (expectations.startBarrierState !== undefined && startBarrier.state !== expectations.startBarrierState) {
    throw new BridgePreconditionError(
      `start barrier state ${startBarrier.state} != expected ${expectations.startBarrierState}`,
    );
  }
  assertOptionalMatch(startBarrier.activation, expectations.activatedMapping, activationEqual,
    'start barrier activation mapping does not match expectation');
}

export function bindingMatches(
  network: NetworkReceipt,
  expected: Pick<PreparedNetwork, 'authority' | 'route' | 'sessionBinding'>,
): boolean {
  return network.authority !== null && network.route !== null && network.sessionBinding !== null
    && authorityEqual(network.authority, expected.authority)
    && routeEqual(network.route, expected.route)
    && sessionBindingEqual(network.sessionBinding, expected.sessionBinding);
}

export function assertPreparationState(
  network: NetworkReceipt,
  authority: PreparedNetwork['authority'],
): void {
  if (network.authority !== null && !authorityEqual(network.authority, authority)) {
    throw new BridgeForeignBindingError(
      `network is owned by another authority (state ${network.state})`, network,
    );
  }
  if (network.authority !== null && authorityEqual(network.authority, authority) && network.state !== 'base') {
    throw new BridgePartialReceiptError(
      `network is in intermediate state '${network.state}' for the same authority; a previous mutation receipt was lost`,
      'prepareNetwork', network,
    );
  }
}

export function assertPreparedNetwork(
  network: NetworkReceipt,
  prepared: PreparedNetwork,
  currentInstance: string,
): void {
  if (currentInstance !== prepared.instanceId) {
    throw new BridgePreconditionError(
      `prepared network belongs to bridge instance '${prepared.instanceId}' but current instance is '${currentInstance}'; activation refused (stale PreparedNetwork)`,
    );
  }
  if (network.state !== 'bound') {
    throw new BridgePreconditionError(`network state is '${network.state}', activation requires 'bound'`);
  }
  if (!bindingMatches(network, prepared)) {
    throw new BridgePreconditionError('network binding does not match prepared network; activation refused');
  }
  if (network.targetLocalFencingEpoch !== prepared.targetLocalFencingEpoch) {
    throw new BridgePreconditionError(
      `fencing epoch mismatch: current ${network.targetLocalFencingEpoch} != prepared ${prepared.targetLocalFencingEpoch}`,
    );
  }
  if (network.routeRevision !== prepared.routeRevision) {
    throw new BridgePreconditionError(
      `route revision mismatch: current ${network.routeRevision} != prepared ${prepared.routeRevision}`,
    );
  }
  if (network.transitionHash !== prepared.receipt.transitionHash) {
    throw new BridgePreconditionError('network transition hash does not match prepared network receipt; activation refused');
  }
}

export function assertActivationProof(activation: StartBarrierActivationInfo, network: NetworkReceipt): void {
  if (activation.networkTransitionHash !== undefined && activation.networkTransitionHash !== network.transitionHash) {
    throw new BridgePreconditionError('activation proof networkTransitionHash does not match current network transition hash');
  }
}

export function assertExistingActivation(
  activation: StartBarrierActivationInfo | null,
  expected: StartBarrierActivationInfo,
  network: NetworkReceipt,
): void {
  if (activation === null) {
    throw new BridgeAlreadyActivatedError('start barrier is activated but activation proof is unavailable', null);
  }
  if (!activationEqual(activation, expected)) {
    throw new BridgeAlreadyActivatedError('start barrier is already activated by another mapping', activation);
  }
  assertActivationProof(activation, network);
}
