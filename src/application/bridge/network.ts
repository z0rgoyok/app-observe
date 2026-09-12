import type { BridgeRequests } from '../../protocol/generated/bridge-dtos.js';
export * from '../../domain/bridge/network-types.js';
export {
  networkReceiptFromWire, startBarrierStatusFromWire,
  validateNetworkAuthority, validateSessionBinding,
} from '../../infrastructure/bridge/network-wire.js';

import {
  BridgeForeignBindingError, BridgePartialReceiptError,
  BridgePreconditionError, BridgeProtocolStateError, BridgeTerminalStateError,
} from '../../domain/bridge/network-types.js';
import type {
  BindingActivationProof, BridgeNetworkStatusResult, BridgeWireTransport,
  NetworkAuthority, NetworkReceipt, NetworkRoute, NetworkSessionBinding,
  PreflightExpectations, PreparedNetwork, StartBarrierActivationInfo,
} from '../../domain/bridge/network-types.js';
import {
  activationEqual, networkReceiptFromWire, startBarrierStatusFromWire,
  validateNetworkAuthority, validateSessionBinding,
} from '../../infrastructure/bridge/network-wire.js';
import {
  assertActivationProof, assertExistingActivation, assertExpectations,
  assertPreparationState, assertPreparedNetwork, bindingMatches,
} from './network-checks.js';

/**
 * Bounded protocol implementation. Экземпляр не делает I/O на создании;
 * каждое публичное действие принимает свой deadline (мс) и AbortSignal.
 */
export class BridgeNetworkProtocol {
  constructor(
    private readonly transport: BridgeWireTransport,
    private readonly instanceId: () => string,
  ) {}

  /** Read-only: network + start-barrier status. Без mutation. */
  async readStatus(): Promise<BridgeNetworkStatusResult> {
    const networkBody = await this.transport.post('/runtime-network/status', {});
    const network = networkReceiptFromWire(networkBody);
    const barrierBody = await this.transport.post('/runtime-start-barrier/status', {});
    const startBarrier = startBarrierStatusFromWire(barrierBody);
    return { network, startBarrier };
  }

  /**
   * Preflight: read-only статусы плюс сверка ожиданий. Ничего не мутирует.
   * Несовпадение ожиданий — typed ошибка с фактическими статусами.
   */
  async preflight(
    expectations: PreflightExpectations = {},
  ): Promise<BridgeNetworkStatusResult> {
    const result = await this.readStatus();
    assertExpectations(expectations, result);
    return result;
  }

  /**
   * register → quiesce → bind одной bounded последовательностью.
   * Никогда не активирует start barrier. Уже bound тем же authority/route/
   * sessionBinding — reconciliation без mutation; чужой binding — ошибка.
   */
  async prepareNetwork(
    options: {
      authority: NetworkAuthority;
      route: NetworkRoute;
      sessionBinding: NetworkSessionBinding;
      ttlMs: number;
    },
  ): Promise<PreparedNetwork> {
    validateNetworkAuthority(options.authority);
    validateSessionBinding(options.sessionBinding);
    if (options.route.port <= 0 || options.route.port > 65535) {
      throw new BridgeProtocolStateError('route port is invalid');
    }
    const { network } = await this.readStatus();
    const instanceId = this.instanceId();
    if (network.state === 'bound') {
      if (bindingMatches(network, options)) {
        // Полное совпадение: повторная подготовка без mutation.
        return {
          instanceId,
          authority: options.authority,
          route: options.route,
          sessionBinding: options.sessionBinding,
          targetLocalFencingEpoch: network.targetLocalFencingEpoch,
          routeRevision: network.routeRevision,
          receipt: network,
        };
      }
      throw new BridgeForeignBindingError(
        'network is already bound by another authority/route/sessionBinding',
        network,
      );
    }
    assertPreparationState(network, options.authority);

    // base (или base c нашей authority после потерянного register-response).
    const register = await this.mutation('register', {
      authority: options.authority,
      ttlMs: options.ttlMs,
    }, network);
    const epoch = register.targetLocalFencingEpoch;
    const quiesce = await this.mutation('quiesce', {
      authority: options.authority,
      targetLocalFencingEpoch: epoch,
      expectedRouteRevision: register.routeRevision,
    }, register);
    const bind = await this.mutation('bind', {
      authority: options.authority,
      targetLocalFencingEpoch: epoch,
      expectedRouteRevision: quiesce.routeRevision,
      route: options.route,
      sessionBinding: options.sessionBinding,
    }, quiesce);
    if (bind.state !== 'bound') {
      throw new BridgePartialReceiptError(
        `bind receipt reported state '${bind.state}' instead of 'bound'`,
        'bind',
        bind,
      );
    }
    return {
      instanceId,
      authority: options.authority,
      route: options.route,
      sessionBinding: options.sessionBinding,
      targetLocalFencingEpoch: epoch,
      routeRevision: bind.routeRevision,
      receipt: bind,
    };
  }

  private async mutation<Phase extends 'register' | 'quiesce' | 'bind'>(
    phase: Phase,
    payload: Omit<BridgeRequests[`/runtime-network/${Phase}`], 'timeoutMs' | 'expectedBridgeInstanceId'>,
    lastConfirmed: NetworkReceipt,
  ): Promise<NetworkReceipt> {
    try {
      const body = await this.transport.post(`/runtime-network/${phase}`, payload);
      return networkReceiptFromWire(body);
    } catch (error) {
      throw new BridgePartialReceiptError(
        `${phase} mutation response lost: ${(error as Error).message}`,
        phase, lastConfirmed,
      );
    }
  }

  /**
   * Активирует start barrier для уже подготовленной сети. Уже activated тем же
   * mapping — proof без mutation; activated чужим/недоказанным — ошибка.
   */
  async activate(
    options: {
      prepared: PreparedNetwork;
      baselineId: string;
      adapterId: string;
      mappingDigest: string;
    },
  ): Promise<BindingActivationProof> {
    const { network, startBarrier } = await this.readStatus();
    assertPreparedNetwork(network, options.prepared, this.instanceId());
    const expected: StartBarrierActivationInfo = {
      baselineId: options.baselineId,
      adapterId: options.adapterId,
      mappingDigest: options.mappingDigest,
    };
    if (startBarrier.state === 'closed') {
      throw new BridgeTerminalStateError(
        'start barrier is closed',
        'closed',
      );
    }
    if (startBarrier.state === 'activated') {
      assertExistingActivation(startBarrier.activation, expected, network);
      return { networkReceipt: network, startBarrierStatus: startBarrier };
    }
    const body = await this.transport.post('/runtime-start-barrier/activate', {
      baselineId: options.baselineId,
      adapterId: options.adapterId,
      mappingDigest: options.mappingDigest,
    }).catch((error: unknown) => {
      throw new BridgePartialReceiptError(
        `activate mutation response lost: ${(error as Error).message}`,
        'activate',
        startBarrier,
      );
    });
    const activated = startBarrierStatusFromWire(body);
    if (activated.state !== 'activated') {
      throw new BridgePartialReceiptError(
        `activate receipt reported state '${activated.state}' instead of 'activated'`,
        'activate',
        activated,
      );
    }
    if (
      activated.activation === null ||
      !activationEqual(activated.activation, expected)
    ) {
      throw new BridgePreconditionError(
        'activate receipt does not carry the expected mapping proof',
      );
    }
    assertActivationProof(activated.activation, network);
    return { networkReceipt: network, startBarrierStatus: activated };
  }
}
