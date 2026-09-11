/** Public API for the optional embedded bridge adapter. */
export { createEmbeddedBridgeClient, EMBEDDED_BRIDGE_PROTOCOL_VERSION } from './bridge/client.js';
export type * from './bridge/types.js';
export * from './bridge/errors.js';
export {
  BridgeAlreadyActivatedError,
  BridgeForeignBindingError,
  BridgePartialReceiptError,
  BridgePreconditionError,
  BridgeProtocolStateError,
  BridgeTerminalStateError,
} from './bridge/network.js';
export type {
  BindingActivationProof,
  BridgeNetworkStatusResult,
  NetworkAuthority,
  NetworkReceipt,
  NetworkRoute,
  NetworkSessionBinding,
  PreflightExpectations,
  PreparedNetwork,
  StartBarrierActivationInfo,
  StartBarrierStatus,
} from './bridge/network.js';
export {
  BRIDGE_NETWORK_CAPABILITY,
  BRIDGE_START_BARRIER_CAPABILITY,
} from './bridge/network.js';
