// Generated from contracts/manifest.json and contracts/bridge.openapi.json by scripts/generate-contract-schema-versions.mjs.
abstract final class AppEmbeddedBridgeContract {
  static const protocolVersion = "18";
  static const maximumSerializedScreenModelBytes = 524288;
  static const maximumSerializedResponseBytes = 1048576;
  static const maximumScreenModelNodes = 2048;
  static const maximumScreenModelDepth = 256;
  static const maximumChildrenPerNode = 512;
  static const maximumTextSpansPerNode = 512;
  static const maximumTotalTextSpans = 4096;
  static const maximumStateEntriesPerNode = 64;
  static const maximumTotalStateEntries = 4096;
  static const maximumStringCodeUnits = 32768;
  static const maximumStringUtf8Bytes = 65536;
  static const maximumTotalStringUtf8Bytes = 524288;
  static const maximumJsonValues = 100000;
  static const maximumJsonContainerEntries = 4096;
  static const jsonFramingDepthPerScreenNode = 2;
  static const jsonFramingDepthOverhead = 16;
  static const maximumJsonDepth =
      maximumScreenModelDepth * jsonFramingDepthPerScreenNode +
          jsonFramingDepthOverhead;
}

abstract final class AppEmbeddedBridgePayloadPolicyReason {
  static const screenModelNodeCount = "screen-model-node-count";
  static const screenModelDepth = "screen-model-depth";
  static const screenModelChildrenPerNode = "screen-model-children-per-node";
  static const screenModelTextSpansPerNode = "screen-model-text-spans-per-node";
  static const screenModelTotalTextSpans = "screen-model-total-text-spans";
  static const screenModelStateEntriesPerNode =
      "screen-model-state-entries-per-node";
  static const screenModelTotalStateEntries =
      "screen-model-total-state-entries";
  static const matchedScreenNodeCount = "matched-screen-node-count";
  static const matchedScreenNodeStateEntries =
      "matched-screen-node-state-entries";
  static const matchedScreenNodeTotalStateEntries =
      "matched-screen-node-total-state-entries";
  static const serializedScreenModelBytes = "serialized-screen-model-bytes";
  static const screenModelBuildNodeCount = "screen-model-build-node-count";
  static const responseJsonValueCount = "response-json-value-count";
  static const responseJsonDepth = "response-json-depth";
  static const responseJsonObjectEntries = "response-json-object-entries";
  static const responseJsonArrayEntries = "response-json-array-entries";
  static const responseJsonValueType = "response-json-value-type";
  static const payloadTotalStringUtf8Bytes = "payload-total-string-utf-8-bytes";
  static const payloadStringCodeUnits = "payload-string-code-units";
  static const payloadStringUtf8Bytes = "payload-string-utf-8-bytes";
  static const serializedResponseBytes = "serialized-response-bytes";
  static const values = <String>{
    screenModelNodeCount,
    screenModelDepth,
    screenModelChildrenPerNode,
    screenModelTextSpansPerNode,
    screenModelTotalTextSpans,
    screenModelStateEntriesPerNode,
    screenModelTotalStateEntries,
    matchedScreenNodeCount,
    matchedScreenNodeStateEntries,
    matchedScreenNodeTotalStateEntries,
    serializedScreenModelBytes,
    screenModelBuildNodeCount,
    responseJsonValueCount,
    responseJsonDepth,
    responseJsonObjectEntries,
    responseJsonArrayEntries,
    responseJsonValueType,
    payloadTotalStringUtf8Bytes,
    payloadStringCodeUnits,
    payloadStringUtf8Bytes,
    serializedResponseBytes,
  };
}

final class AppEmbeddedBridgeWireShape {
  const AppEmbeddedBridgeWireShape({
    required this.requiredFields,
    required this.optionalFields,
  });

  final Set<String> requiredFields;
  final Set<String> optionalFields;

  bool accepts(Iterable<String> fields) {
    final actual = fields.toSet();
    return requiredFields.every(actual.contains) &&
        actual.every((field) =>
            requiredFields.contains(field) || optionalFields.contains(field));
  }
}

abstract final class AppEmbeddedBridgeWireShapes {
  static const networkBindingAuthority = AppEmbeddedBridgeWireShape(
    requiredFields: <String>{"runId", "bindingId", "proxyInstanceId"},
    optionalFields: <String>{},
  );
  static const networkBindingRoute = AppEmbeddedBridgeWireShape(
    requiredFields: <String>{"host", "port"},
    optionalFields: <String>{},
  );
  static const networkBindingSession = AppEmbeddedBridgeWireShape(
    requiredFields: <String>{
      "proxyInstanceId",
      "sessionId",
      "leaseId",
      "fencingToken",
      "activationId"
    },
    optionalFields: <String>{},
  );
  static const networkBindingTombstone = AppEmbeddedBridgeWireShape(
    requiredFields: <String>{
      "authority",
      "targetLocalFencingEpoch",
      "sessionBinding",
      "cause",
      "routeRevision",
      "transitionHash"
    },
    optionalFields: <String>{"restoreFailure"},
  );
  static const networkBindingReceiptPayload = AppEmbeddedBridgeWireShape(
    requiredFields: <String>{
      "protocol",
      "operation",
      "ready",
      "state",
      "authority",
      "targetLocalFencingEpoch",
      "routeRevision",
      "leaseRevision",
      "leaseRemainingMs",
      "route",
      "sessionBinding",
      "transitionHash",
      "tombstone"
    },
    optionalFields: <String>{},
  );
  static const networkBindingReceipt = AppEmbeddedBridgeWireShape(
    requiredFields: <String>{
      "protocol",
      "operation",
      "ready",
      "state",
      "authority",
      "targetLocalFencingEpoch",
      "routeRevision",
      "leaseRevision",
      "leaseRemainingMs",
      "route",
      "sessionBinding",
      "transitionHash",
      "tombstone",
      "backend",
      "modelLevel",
      "scope",
      "bridgeInstanceId"
    },
    optionalFields: <String>{},
  );
  static const networkBindingStatusRequest = AppEmbeddedBridgeWireShape(
    requiredFields: <String>{"timeoutMs", "expectedBridgeInstanceId"},
    optionalFields: <String>{},
  );
  static const networkBindingRegisterRequest = AppEmbeddedBridgeWireShape(
    requiredFields: <String>{
      "timeoutMs",
      "expectedBridgeInstanceId",
      "authority",
      "ttlMs"
    },
    optionalFields: <String>{},
  );
  static const networkBindingRenewRequest = AppEmbeddedBridgeWireShape(
    requiredFields: <String>{
      "timeoutMs",
      "expectedBridgeInstanceId",
      "authority",
      "targetLocalFencingEpoch",
      "ttlMs"
    },
    optionalFields: <String>{},
  );
  static const networkBindingMutationRequest = AppEmbeddedBridgeWireShape(
    requiredFields: <String>{
      "timeoutMs",
      "expectedBridgeInstanceId",
      "authority",
      "targetLocalFencingEpoch",
      "expectedRouteRevision"
    },
    optionalFields: <String>{},
  );
  static const networkBindingBindRequest = AppEmbeddedBridgeWireShape(
    requiredFields: <String>{
      "timeoutMs",
      "expectedBridgeInstanceId",
      "authority",
      "targetLocalFencingEpoch",
      "expectedRouteRevision",
      "route",
      "sessionBinding"
    },
    optionalFields: <String>{},
  );
  static const requestsByPath = <String, AppEmbeddedBridgeWireShape>{
    "/runtime-network/status": networkBindingStatusRequest,
    "/runtime-network/register": networkBindingRegisterRequest,
    "/runtime-network/renew": networkBindingRenewRequest,
    "/runtime-network/quiesce": networkBindingMutationRequest,
    "/runtime-network/bind": networkBindingBindRequest,
    "/runtime-network/terminal-quiesce": networkBindingMutationRequest,
    "/runtime-network/restore": networkBindingMutationRequest,
  };
}
