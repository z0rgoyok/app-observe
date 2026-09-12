import 'dart:convert';

import '../protocol/generated/app_embedded_bridge_contract.generated.dart';
import '../domain/bridge_error.dart';
import '../protocol/bridge_protocol.dart';
import '../domain/screen_model.dart';

abstract final class BridgePayloadSizePolicy {
  static const maximumSerializedScreenModelBytes =
      AppEmbeddedBridgeContract.maximumSerializedScreenModelBytes;
  static const maximumSerializedResponseBytes =
      AppEmbeddedBridgeContract.maximumSerializedResponseBytes;
  static const maximumScreenModelNodes =
      AppEmbeddedBridgeContract.maximumScreenModelNodes;
  static const maximumScreenModelDepth =
      AppEmbeddedBridgeContract.maximumScreenModelDepth;
  static const maximumChildrenPerNode =
      AppEmbeddedBridgeContract.maximumChildrenPerNode;
  static const maximumStateEntriesPerNode =
      AppEmbeddedBridgeContract.maximumStateEntriesPerNode;
  static const maximumTotalStateEntries =
      AppEmbeddedBridgeContract.maximumTotalStateEntries;
  static const maximumStringCodeUnits =
      AppEmbeddedBridgeContract.maximumStringCodeUnits;
  static const maximumStringUtf8Bytes =
      AppEmbeddedBridgeContract.maximumStringUtf8Bytes;
  static const maximumTotalStringUtf8Bytes =
      AppEmbeddedBridgeContract.maximumTotalStringUtf8Bytes;
  static const maximumJsonValues = AppEmbeddedBridgeContract.maximumJsonValues;
  static const maximumJsonContainerEntries =
      AppEmbeddedBridgeContract.maximumJsonContainerEntries;
  static const maximumJsonDepth = AppEmbeddedBridgeContract.maximumJsonDepth;
}

abstract final class BridgeScreenModelShapePolicy {
  static void validate(ScreenModel model) {
    final strings = _StringBudget();
    strings.add(model.screenId);
    strings.add(model.source);
    final pending = <_ScreenNodeAtDepth>[_ScreenNodeAtDepth(model.root, 1)];
    var nodeCount = 0;
    var stateEntryCount = 0;

    while (pending.isNotEmpty) {
      final current = pending.removeLast();
      nodeCount += 1;
      _require(
        nodeCount <= BridgePayloadSizePolicy.maximumScreenModelNodes,
        AppEmbeddedBridgePayloadPolicyReason.screenModelNodeCount,
        'screen model node count',
      );
      _require(
        current.depth <= BridgePayloadSizePolicy.maximumScreenModelDepth,
        AppEmbeddedBridgePayloadPolicyReason.screenModelDepth,
        'screen model depth',
      );
      _require(
        current.node.children.length <=
            BridgePayloadSizePolicy.maximumChildrenPerNode,
        AppEmbeddedBridgePayloadPolicyReason.screenModelChildrenPerNode,
        'screen model children per node',
      );
      _require(
        current.node.state.length <=
            BridgePayloadSizePolicy.maximumStateEntriesPerNode,
        AppEmbeddedBridgePayloadPolicyReason.screenModelStateEntriesPerNode,
        'screen model state entries per node',
      );
      stateEntryCount += current.node.state.length;
      _require(
        stateEntryCount <= BridgePayloadSizePolicy.maximumTotalStateEntries,
        AppEmbeddedBridgePayloadPolicyReason.screenModelTotalStateEntries,
        'screen model total state entries',
      );
      _addNodeStrings(current.node, strings);
      for (final child in current.node.children) {
        pending.add(_ScreenNodeAtDepth(child, current.depth + 1));
      }
    }
  }

  static void validateSummaries(List<ScreenNode> nodes) {
    _require(
      nodes.length <= BridgePayloadSizePolicy.maximumScreenModelNodes,
      AppEmbeddedBridgePayloadPolicyReason.matchedScreenNodeCount,
      'matched screen node count',
    );
    final strings = _StringBudget();
    var stateEntryCount = 0;
    for (final node in nodes) {
      _require(
        node.state.length <= BridgePayloadSizePolicy.maximumStateEntriesPerNode,
        AppEmbeddedBridgePayloadPolicyReason.matchedScreenNodeStateEntries,
        'matched screen node state entries',
      );
      stateEntryCount += node.state.length;
      _require(
        stateEntryCount <= BridgePayloadSizePolicy.maximumTotalStateEntries,
        AppEmbeddedBridgePayloadPolicyReason.matchedScreenNodeTotalStateEntries,
        'matched screen node total state entries',
      );
      _addNodeStrings(node, strings);
    }
  }

  static void validateSerializedJson(Map<String, Object?> modelJson) {
    final byteCount = utf8.encode(jsonEncode(modelJson)).length;
    _require(
      byteCount <= BridgePayloadSizePolicy.maximumSerializedScreenModelBytes,
      AppEmbeddedBridgePayloadPolicyReason.serializedScreenModelBytes,
      'serialized screen model bytes',
    );
  }

  static void ensureBuildNodeCount(int nodeCount) {
    _require(
      nodeCount <= BridgePayloadSizePolicy.maximumScreenModelNodes,
      AppEmbeddedBridgePayloadPolicyReason.screenModelBuildNodeCount,
      'screen model build node count',
    );
  }

  static void _addNodeStrings(ScreenNode node, _StringBudget strings) {
    strings
      ..add(node.stableId)
      ..add(node.testTag)
      ..add(node.accessibilityId)
      ..add(node.text)
      ..add(node.contentDescription)
      ..add(node.role)
      ..add(node.source);
    for (final entry in node.state.entries) {
      strings
        ..add(entry.key)
        ..add(entry.value);
    }
  }
}

abstract final class BridgeJsonShapePolicy {
  static void validate(Map<String, Object?> body) {
    final strings = _StringBudget();
    final pending = <_JsonValueAtDepth>[_JsonValueAtDepth(body, 1)];
    var valueCount = 0;

    while (pending.isNotEmpty) {
      final current = pending.removeLast();
      valueCount += 1;
      _require(
        valueCount <= BridgePayloadSizePolicy.maximumJsonValues,
        AppEmbeddedBridgePayloadPolicyReason.responseJsonValueCount,
        'response JSON value count',
      );
      _require(
        current.depth <= BridgePayloadSizePolicy.maximumJsonDepth,
        AppEmbeddedBridgePayloadPolicyReason.responseJsonDepth,
        'response JSON depth',
      );
      final value = current.value;
      if (value == null || value is num || value is bool) continue;
      if (value is String) {
        strings.add(value);
        continue;
      }
      if (value is Map<String, Object?>) {
        _require(
          value.length <= BridgePayloadSizePolicy.maximumJsonContainerEntries,
          AppEmbeddedBridgePayloadPolicyReason.responseJsonObjectEntries,
          'response JSON object entries',
        );
        for (final entry in value.entries) {
          // Response field names are producer-owned and already bounded by
          // JSON value/container limits. Counting the same structural keys
          // once per screen node would consume the application-value string
          // budget even when the model itself passed its stricter policy.
          strings.validate(entry.key);
          pending.add(_JsonValueAtDepth(entry.value, current.depth + 1));
        }
        continue;
      }
      if (value is List<Object?>) {
        _require(
          value.length <= BridgePayloadSizePolicy.maximumJsonContainerEntries,
          AppEmbeddedBridgePayloadPolicyReason.responseJsonArrayEntries,
          'response JSON array entries',
        );
        for (final item in value) {
          pending.add(_JsonValueAtDepth(item, current.depth + 1));
        }
        continue;
      }
      _fail(
        AppEmbeddedBridgePayloadPolicyReason.responseJsonValueType,
        'response JSON value type',
      );
    }
  }
}

final class _StringBudget {
  var _totalUtf8Bytes = 0;

  void add(String? value) {
    if (value == null) return;
    final utf8Bytes = validate(value);
    _totalUtf8Bytes += utf8Bytes;
    _require(
      _totalUtf8Bytes <= BridgePayloadSizePolicy.maximumTotalStringUtf8Bytes,
      AppEmbeddedBridgePayloadPolicyReason.payloadTotalStringUtf8Bytes,
      'payload total string UTF-8 bytes',
    );
  }

  int validate(String value) {
    _require(
      value.length <= BridgePayloadSizePolicy.maximumStringCodeUnits,
      AppEmbeddedBridgePayloadPolicyReason.payloadStringCodeUnits,
      'payload string code units',
    );
    final utf8Bytes = utf8.encode(value).length;
    _require(
      utf8Bytes <= BridgePayloadSizePolicy.maximumStringUtf8Bytes,
      AppEmbeddedBridgePayloadPolicyReason.payloadStringUtf8Bytes,
      'payload string UTF-8 bytes',
    );
    return utf8Bytes;
  }
}

final class _ScreenNodeAtDepth {
  const _ScreenNodeAtDepth(this.node, this.depth);

  final ScreenNode node;
  final int depth;
}

final class _JsonValueAtDepth {
  const _JsonValueAtDepth(this.value, this.depth);

  final Object? value;
  final int depth;
}

void _require(bool condition, String reason, String limit) {
  if (!condition) _fail(reason, limit);
}

Never _fail(String reason, String limit) {
  assert(AppEmbeddedBridgePayloadPolicyReason.values.contains(reason));
  throw BridgeFailure(
    category: BridgeFailureCategory.bridgeInternalError,
    message: 'Flutter bridge payload exceeds bounded policy: $limit; '
        'serialized response maximum is '
        '${BridgePayloadSizePolicy.maximumSerializedResponseBytes} bytes',
    parameters: <String, String>{'payloadPolicyReason': reason},
    statusCode: 500,
  );
}
