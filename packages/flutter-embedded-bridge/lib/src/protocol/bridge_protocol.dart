import 'generated/app_embedded_bridge_contract.generated.dart';

const bridgeBackend = 'flutter-embedded-bridge';
const modelLevel = 'flutterSemantics';
const protocolVersion = AppEmbeddedBridgeContract.protocolVersion;
const scope = 'currentAppProcess';
const applicationNetworkBindingCapability =
    'run-scoped-application-network-binding-v1';

const bridgeCapabilities = <String>[
  'awaitIdle',
  'observeSelectors',
  'screenModelSnapshot',
  'tapSelector',
  'setTextSelector',
  'setFocusedText',
  'scrollToSelector',
  'scrollToSelectorGestureCap',
  'scrollToSelectorScrollBudget',
  'actionProofSnapshot',
  'targetSpecificReadiness',
  'shutdown',
];

const bridgeFailureCategories = <String>[
  BridgeFailureCategory.bridgeUnavailable,
  BridgeFailureCategory.protocolError,
  BridgeFailureCategory.operationTimeout,
  BridgeFailureCategory.appNotIdle,
  BridgeFailureCategory.screenModelAbsent,
  BridgeFailureCategory.selectorUnsupported,
  BridgeFailureCategory.multipleMatches,
  BridgeFailureCategory.targetAbsent,
  BridgeFailureCategory.actionUnavailable,
  BridgeFailureCategory.proofFailed,
  BridgeFailureCategory.releaseSafetyViolation,
  BridgeFailureCategory.bridgeInternalError,
  BridgeFailureCategory.bridgeInstanceMismatch,
  BridgeFailureCategory.networkBindingNotReady,
  BridgeFailureCategory.networkBindingConflict,
  BridgeFailureCategory.networkBindingStale,
  BridgeFailureCategory.networkBindingExpired,
  BridgeFailureCategory.networkBindingConsumerFailure,
];

abstract final class BridgeFailureCategory {
  static const bridgeUnavailable = 'BRIDGE_UNAVAILABLE';
  static const protocolError = 'PROTOCOL_ERROR';
  static const operationTimeout = 'OPERATION_TIMEOUT';
  static const appNotIdle = 'APP_NOT_IDLE';
  static const screenModelAbsent = 'SCREEN_MODEL_ABSENT';
  static const selectorUnsupported = 'SELECTOR_UNSUPPORTED';
  static const multipleMatches = 'MULTIPLE_MATCHES';
  static const targetAbsent = 'TARGET_ABSENT';
  static const actionUnavailable = 'ACTION_UNAVAILABLE';
  static const proofFailed = 'PROOF_FAILED';
  static const releaseSafetyViolation = 'RELEASE_SAFETY_VIOLATION';
  static const bridgeInternalError = 'BRIDGE_INTERNAL_ERROR';
  static const bridgeInstanceMismatch = 'BRIDGE_INSTANCE_MISMATCH';
  static const networkBindingNotReady = 'NETWORK_BINDING_NOT_READY';
  static const networkBindingConflict = 'NETWORK_BINDING_CONFLICT';
  static const networkBindingStale = 'NETWORK_BINDING_STALE';
  static const networkBindingExpired = 'NETWORK_BINDING_EXPIRED';
  static const networkBindingConsumerFailure =
      'NETWORK_BINDING_CONSUMER_FAILURE';
}
