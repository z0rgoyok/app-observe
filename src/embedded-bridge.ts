/** Public API for the optional embedded bridge adapter. */
export { createEmbeddedBridgeClient, EMBEDDED_BRIDGE_PROTOCOL_VERSION } from './application/bridge/client.js';
export type * from './domain/bridge/types.js';
export * from './domain/bridge/errors.js';
export {
  nodeStateCondition, textSpanCondition, scrollUntilTextsVisible, containsVisibleText,
  selectorForNode, revealRenderedTarget, scrollUntilNodeVisible,
} from './application/bridge/ui-assertions.js';
export type { NodeStateExpectation, TextSpanExpectation, TextScrollOptions, NodeScrollOptions } from './application/bridge/ui-assertions.js';
export {
  BridgeAlreadyActivatedError,
  BridgeForeignBindingError,
  BridgePartialReceiptError,
  BridgePreconditionError,
  BridgeProtocolStateError,
  BridgeTerminalStateError,
} from './application/bridge/network.js';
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
} from './application/bridge/network.js';
export {
  BRIDGE_NETWORK_CAPABILITY,
  BRIDGE_START_BARRIER_CAPABILITY,
} from './application/bridge/network.js';
export type * from './protocol/generated/bridge-dtos.js';
