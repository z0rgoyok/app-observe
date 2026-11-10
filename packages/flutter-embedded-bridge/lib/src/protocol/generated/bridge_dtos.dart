// Generated from contracts/bridge.openapi.json. Run npm run contracts:generate.

enum SelectorKindDto {
  stableId("stableId"),
  testTag("testTag"),
  accessibilityId("accessibilityId"),
  text("text"),
  contentDescription("contentDescription"),
  role("role");

  const SelectorKindDto(this.value);
  final String value;
  String toJson() => value;
  static SelectorKindDto fromJson(String value) => values.firstWhere(
    (entry) => entry.value == value,
    orElse: () => throw FormatException('Invalid SelectorKindDto: $value'),
  );
}

enum ObservationKindDto {
  text("text"),
  contentDescription("contentDescription"),
  testTag("testTag"),
  resourceId("resourceId"),
  clickable("clickable");

  const ObservationKindDto(this.value);
  final String value;
  String toJson() => value;
  static ObservationKindDto fromJson(String value) => values.firstWhere(
    (entry) => entry.value == value,
    orElse: () => throw FormatException('Invalid ObservationKindDto: $value'),
  );
}

enum ObservationMatchDto {
  exact("exact"),
  contains("contains");

  const ObservationMatchDto(this.value);
  final String value;
  String toJson() => value;
  static ObservationMatchDto fromJson(String value) => values.firstWhere(
    (entry) => entry.value == value,
    orElse: () => throw FormatException('Invalid ObservationMatchDto: $value'),
  );
}

enum NetworkBindingStateDto {
  base("base"),
  quiesced("quiesced"),
  bound("bound"),
  terminalQuiesced("terminalQuiesced"),
  restoreFailed("restoreFailed"),
  terminalizationFailed("terminalizationFailed"),
  terminated("terminated");

  const NetworkBindingStateDto(this.value);
  final String value;
  String toJson() => value;
  static NetworkBindingStateDto fromJson(String value) => values.firstWhere(
    (entry) => entry.value == value,
    orElse: () => throw FormatException('Invalid NetworkBindingStateDto: $value'),
  );
}

enum StartBarrierStateDto {
  waiting("waiting"),
  activated("activated"),
  closed("closed");

  const StartBarrierStateDto(this.value);
  final String value;
  String toJson() => value;
  static StartBarrierStateDto fromJson(String value) => values.firstWhere(
    (entry) => entry.value == value,
    orElse: () => throw FormatException('Invalid StartBarrierStateDto: $value'),
  );
}

enum VisibilityKindDto {
  presented("presented"),
  fullInteractionSafe("fullInteractionSafe");

  const VisibilityKindDto(this.value);
  final String value;
  String toJson() => value;
  static VisibilityKindDto fromJson(String value) => values.firstWhere(
    (entry) => entry.value == value,
    orElse: () => throw FormatException('Invalid VisibilityKindDto: $value'),
  );
}

final class SelectorDto {
  const SelectorDto({
    required this.kind,
    required this.value,
  });

  final SelectorKindDto kind;
  final String value;

  factory SelectorDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["kind","value"], ["kind","value"], null);
      return SelectorDto(
        kind: SelectorKindDto.fromJson(json["kind"] as String),
        value: json["value"] as String,
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid SelectorDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "kind": kind.toJson(),
    "value": value,
  };
}

final class BoundsDto {
  const BoundsDto({
    required this.left,
    required this.top,
    required this.right,
    required this.bottom,
  });

  final double left;
  final double top;
  final double right;
  final double bottom;

  factory BoundsDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["left","top","right","bottom"], ["left","top","right","bottom"], ["left","top","right","bottom"]);
      return BoundsDto(
        left: (json["left"] as num).toDouble(),
        top: (json["top"] as num).toDouble(),
        right: (json["right"] as num).toDouble(),
        bottom: (json["bottom"] as num).toDouble(),
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid BoundsDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "left": left,
    "top": top,
    "right": right,
    "bottom": bottom,
  };
}

final class TextSpanDto {
  const TextSpanDto({
    required this.start,
    required this.end,
    required this.text,
    required this.colorHex,
  });

  final int start;
  final int end;
  final String text;
  final String? colorHex;

  factory TextSpanDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["start","end","text","colorHex"], ["start","end","text"], ["start","end","text","colorHex"]);
      return TextSpanDto(
        start: json["start"] as int,
        end: json["end"] as int,
        text: json["text"] as String,
        colorHex: json["colorHex"] == null ? null : json["colorHex"] as String,
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid TextSpanDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "start": start,
    "end": end,
    "text": text,
    "colorHex": colorHex,
  };
}

final class UiNodeDto {
  const UiNodeDto({
    required this.stableId,
    required this.testTag,
    required this.accessibilityId,
    required this.text,
    required this.contentDescription,
    required this.role,
    required this.state,
    required this.bounds,
    required this.visible,
    required this.scrollable,
    required this.clickable,
    required this.enabled,
    required this.source,
    this.children,
    this.textSpans,
  });

  final String? stableId;
  final String? testTag;
  final String? accessibilityId;
  final String? text;
  final String? contentDescription;
  final String? role;
  final Map<String, String> state;
  final BoundsDto? bounds;
  final bool? visible;
  final bool? scrollable;
  final bool? clickable;
  final bool? enabled;
  final String? source;
  final List<UiNodeDto>? children;
  final List<TextSpanDto>? textSpans;

  factory UiNodeDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["stableId","testTag","accessibilityId","text","contentDescription","role","state","bounds","visible","scrollable","clickable","enabled","source"], ["state","children","textSpans"], ["stableId","testTag","accessibilityId","text","contentDescription","role","state","bounds","visible","scrollable","clickable","enabled","source","children","textSpans"]);
      return UiNodeDto(
        stableId: json["stableId"] == null ? null : json["stableId"] as String,
        testTag: json["testTag"] == null ? null : json["testTag"] as String,
        accessibilityId: json["accessibilityId"] == null ? null : json["accessibilityId"] as String,
        text: json["text"] == null ? null : json["text"] as String,
        contentDescription: json["contentDescription"] == null ? null : json["contentDescription"] as String,
        role: json["role"] == null ? null : json["role"] as String,
        state: (json["state"] as Map<String, Object?>).map((key, value) => MapEntry(key, value as String)),
        bounds: json["bounds"] == null ? null : BoundsDto.fromJson(json["bounds"] as Map<String, Object?>),
        visible: json["visible"] == null ? null : json["visible"] as bool,
        scrollable: json["scrollable"] == null ? null : json["scrollable"] as bool,
        clickable: json["clickable"] == null ? null : json["clickable"] as bool,
        enabled: json["enabled"] == null ? null : json["enabled"] as bool,
        source: json["source"] == null ? null : json["source"] as String,
        children: json["children"] == null ? null : (json["children"] as List<Object?>).map((value) => UiNodeDto.fromJson(value as Map<String, Object?>)).toList(),
        textSpans: json["textSpans"] == null ? null : (json["textSpans"] as List<Object?>).map((value) => TextSpanDto.fromJson(value as Map<String, Object?>)).toList(),
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid UiNodeDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "stableId": stableId,
    "testTag": testTag,
    "accessibilityId": accessibilityId,
    "text": text,
    "contentDescription": contentDescription,
    "role": role,
    "state": state,
    "bounds": bounds?.toJson(),
    "visible": visible,
    "scrollable": scrollable,
    "clickable": clickable,
    "enabled": enabled,
    "source": source,
    if (children != null) "children": children?.map((value) => value.toJson()).toList(),
    if (textSpans != null) "textSpans": textSpans?.map((value) => value.toJson()).toList(),
  };
}

final class ScreenModelDto {
  const ScreenModelDto({
    required this.screenId,
    required this.source,
    required this.capturedAtEpochMs,
    required this.root,
  });

  final String? screenId;
  final String source;
  final int capturedAtEpochMs;
  final UiNodeDto root;

  factory ScreenModelDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["screenId","source","capturedAtEpochMs","root"], ["source","capturedAtEpochMs","root"], ["screenId","source","capturedAtEpochMs","root"]);
      return ScreenModelDto(
        screenId: json["screenId"] == null ? null : json["screenId"] as String,
        source: json["source"] as String,
        capturedAtEpochMs: json["capturedAtEpochMs"] as int,
        root: UiNodeDto.fromJson(json["root"] as Map<String, Object?>),
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid ScreenModelDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "screenId": screenId,
    "source": source,
    "capturedAtEpochMs": capturedAtEpochMs,
    "root": root.toJson(),
  };
}

final class ObservationProjectionDto {
  const ObservationProjectionDto({
    required this.queryId,
    required this.matchedCount,
    required this.nodes,
  });

  final String queryId;
  final int matchedCount;
  final List<UiNodeDto> nodes;

  factory ObservationProjectionDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["queryId","matchedCount","nodes"], ["queryId","matchedCount","nodes"], ["queryId","matchedCount","nodes"]);
      return ObservationProjectionDto(
        queryId: json["queryId"] as String,
        matchedCount: json["matchedCount"] as int,
        nodes: (json["nodes"] as List<Object?>).map((value) => UiNodeDto.fromJson(value as Map<String, Object?>)).toList(),
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid ObservationProjectionDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "queryId": queryId,
    "matchedCount": matchedCount,
    "nodes": nodes.map((value) => value.toJson()).toList(),
  };
}

final class ObservationQueryDto {
  const ObservationQueryDto({
    required this.id,
    required this.kind,
    required this.value,
    required this.match,
    required this.normalizeWhitespace,
    this.within,
  });

  final String id;
  final ObservationKindDto kind;
  final String value;
  final ObservationMatchDto match;
  final bool normalizeWhitespace;
  final SelectorDto? within;

  factory ObservationQueryDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["id","kind","value","match","normalizeWhitespace"], ["id","kind","value","match","normalizeWhitespace"], null);
      return ObservationQueryDto(
        id: json["id"] as String,
        kind: ObservationKindDto.fromJson(json["kind"] as String),
        value: json["value"] as String,
        match: ObservationMatchDto.fromJson(json["match"] as String),
        normalizeWhitespace: json["normalizeWhitespace"] as bool,
        within: json["within"] == null ? null : SelectorDto.fromJson(json["within"] as Map<String, Object?>),
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid ObservationQueryDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "id": id,
    "kind": kind.toJson(),
    "value": value,
    "match": match.toJson(),
    "normalizeWhitespace": normalizeWhitespace,
    if (within != null) "within": within?.toJson(),
  };
}

final class NetworkHealthDto {
  const NetworkHealthDto({
    required this.ready,
    required this.protocol,
    required this.maxSerializedMutationMs,
  });

  final bool ready;
  final String protocol;
  final int? maxSerializedMutationMs;

  factory NetworkHealthDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["ready","protocol","maxSerializedMutationMs"], ["ready","protocol"], ["ready","protocol","maxSerializedMutationMs"]);
      return NetworkHealthDto(
        ready: json["ready"] as bool,
        protocol: json["protocol"] as String,
        maxSerializedMutationMs: json["maxSerializedMutationMs"] == null ? null : json["maxSerializedMutationMs"] as int,
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid NetworkHealthDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "ready": ready,
    "protocol": protocol,
    "maxSerializedMutationMs": maxSerializedMutationMs,
  };
}

final class StartBarrierHealthDto {
  const StartBarrierHealthDto({
    required this.ready,
    required this.protocol,
    required this.state,
  });

  final bool ready;
  final String protocol;
  final StartBarrierStateDto state;

  factory StartBarrierHealthDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["ready","protocol","state"], ["ready","protocol","state"], ["ready","protocol","state"]);
      return StartBarrierHealthDto(
        ready: json["ready"] as bool,
        protocol: json["protocol"] as String,
        state: StartBarrierStateDto.fromJson(json["state"] as String),
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid StartBarrierHealthDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "ready": ready,
    "protocol": protocol,
    "state": state.toJson(),
  };
}

final class HealthResponseDto {
  const HealthResponseDto({
    required this.backend,
    required this.modelLevel,
    required this.scope,
    required this.bridgeInstanceId,
    required this.bridgeVersion,
    required this.protocolVersion,
    required this.capabilities,
    required this.failureCategories,
    required this.processHealth,
    required this.networkBinding,
    required this.startBarrier,
  });

  final String backend;
  final String modelLevel;
  final String scope;
  final String bridgeInstanceId;
  final String bridgeVersion;
  final String protocolVersion;
  final List<String> capabilities;
  final List<String> failureCategories;
  final String processHealth;
  final NetworkHealthDto networkBinding;
  final StartBarrierHealthDto startBarrier;

  factory HealthResponseDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["backend","modelLevel","scope","bridgeInstanceId","bridgeVersion","protocolVersion","capabilities","failureCategories","processHealth","networkBinding","startBarrier"], ["backend","modelLevel","scope","bridgeInstanceId","bridgeVersion","protocolVersion","capabilities","failureCategories","processHealth","networkBinding","startBarrier"], ["backend","modelLevel","scope","bridgeInstanceId","bridgeVersion","protocolVersion","capabilities","failureCategories","processHealth","networkBinding","startBarrier"]);
      return HealthResponseDto(
        backend: json["backend"] as String,
        modelLevel: json["modelLevel"] as String,
        scope: json["scope"] as String,
        bridgeInstanceId: json["bridgeInstanceId"] as String,
        bridgeVersion: json["bridgeVersion"] as String,
        protocolVersion: json["protocolVersion"] as String,
        capabilities: (json["capabilities"] as List<Object?>).map((value) => value as String).toList(),
        failureCategories: (json["failureCategories"] as List<Object?>).map((value) => value as String).toList(),
        processHealth: json["processHealth"] as String,
        networkBinding: NetworkHealthDto.fromJson(json["networkBinding"] as Map<String, Object?>),
        startBarrier: StartBarrierHealthDto.fromJson(json["startBarrier"] as Map<String, Object?>),
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid HealthResponseDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "backend": backend,
    "modelLevel": modelLevel,
    "scope": scope,
    "bridgeInstanceId": bridgeInstanceId,
    "bridgeVersion": bridgeVersion,
    "protocolVersion": protocolVersion,
    "capabilities": capabilities.map((value) => value).toList(),
    "failureCategories": failureCategories.map((value) => value).toList(),
    "processHealth": processHealth,
    "networkBinding": networkBinding.toJson(),
    "startBarrier": startBarrier.toJson(),
  };
}

final class ObserveResponseDto {
  const ObserveResponseDto({
    required this.backend,
    required this.modelLevel,
    required this.scope,
    required this.bridgeInstanceId,
    required this.screenId,
    required this.source,
    required this.capturedAtEpochMs,
    required this.projections,
  });

  final String backend;
  final String modelLevel;
  final String scope;
  final String bridgeInstanceId;
  final String? screenId;
  final String source;
  final int capturedAtEpochMs;
  final List<ObservationProjectionDto> projections;

  factory ObserveResponseDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["backend","modelLevel","scope","bridgeInstanceId","screenId","source","capturedAtEpochMs","projections"], ["backend","modelLevel","scope","bridgeInstanceId","source","capturedAtEpochMs","projections"], ["backend","modelLevel","scope","bridgeInstanceId","screenId","source","capturedAtEpochMs","projections"]);
      return ObserveResponseDto(
        backend: json["backend"] as String,
        modelLevel: json["modelLevel"] as String,
        scope: json["scope"] as String,
        bridgeInstanceId: json["bridgeInstanceId"] as String,
        screenId: json["screenId"] == null ? null : json["screenId"] as String,
        source: json["source"] as String,
        capturedAtEpochMs: json["capturedAtEpochMs"] as int,
        projections: (json["projections"] as List<Object?>).map((value) => ObservationProjectionDto.fromJson(value as Map<String, Object?>)).toList(),
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid ObserveResponseDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "backend": backend,
    "modelLevel": modelLevel,
    "scope": scope,
    "bridgeInstanceId": bridgeInstanceId,
    "screenId": screenId,
    "source": source,
    "capturedAtEpochMs": capturedAtEpochMs,
    "projections": projections.map((value) => value.toJson()).toList(),
  };
}

final class SnapshotResponseDto {
  const SnapshotResponseDto({
    required this.backend,
    required this.modelLevel,
    required this.scope,
    required this.bridgeInstanceId,
    required this.snapshot,
  });

  final String backend;
  final String modelLevel;
  final String scope;
  final String bridgeInstanceId;
  final ScreenModelDto snapshot;

  factory SnapshotResponseDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["backend","modelLevel","scope","bridgeInstanceId","snapshot"], ["backend","modelLevel","scope","bridgeInstanceId","snapshot"], ["backend","modelLevel","scope","bridgeInstanceId","snapshot"]);
      return SnapshotResponseDto(
        backend: json["backend"] as String,
        modelLevel: json["modelLevel"] as String,
        scope: json["scope"] as String,
        bridgeInstanceId: json["bridgeInstanceId"] as String,
        snapshot: ScreenModelDto.fromJson(json["snapshot"] as Map<String, Object?>),
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid SnapshotResponseDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "backend": backend,
    "modelLevel": modelLevel,
    "scope": scope,
    "bridgeInstanceId": bridgeInstanceId,
    "snapshot": snapshot.toJson(),
  };
}

final class ActionResponseDto {
  const ActionResponseDto({
    required this.backend,
    required this.modelLevel,
    required this.scope,
    required this.bridgeInstanceId,
    required this.status,
    required this.stopReason,
    required this.attempts,
    required this.screenId,
    required this.source,
    required this.matchedCount,
    required this.nodes,
    required this.proofSnapshot,
  });

  final String backend;
  final String modelLevel;
  final String scope;
  final String bridgeInstanceId;
  final String status;
  final String? stopReason;
  final int attempts;
  final String? screenId;
  final String source;
  final int matchedCount;
  final List<UiNodeDto> nodes;
  final ScreenModelDto proofSnapshot;

  factory ActionResponseDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["backend","modelLevel","scope","bridgeInstanceId","status","stopReason","attempts","screenId","source","matchedCount","nodes","proofSnapshot"], ["backend","modelLevel","scope","bridgeInstanceId","status","attempts","source","matchedCount","nodes","proofSnapshot"], ["backend","modelLevel","scope","bridgeInstanceId","status","stopReason","attempts","screenId","source","matchedCount","nodes","proofSnapshot"]);
      return ActionResponseDto(
        backend: json["backend"] as String,
        modelLevel: json["modelLevel"] as String,
        scope: json["scope"] as String,
        bridgeInstanceId: json["bridgeInstanceId"] as String,
        status: json["status"] as String,
        stopReason: json["stopReason"] == null ? null : json["stopReason"] as String,
        attempts: json["attempts"] as int,
        screenId: json["screenId"] == null ? null : json["screenId"] as String,
        source: json["source"] as String,
        matchedCount: json["matchedCount"] as int,
        nodes: (json["nodes"] as List<Object?>).map((value) => UiNodeDto.fromJson(value as Map<String, Object?>)).toList(),
        proofSnapshot: ScreenModelDto.fromJson(json["proofSnapshot"] as Map<String, Object?>),
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid ActionResponseDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "backend": backend,
    "modelLevel": modelLevel,
    "scope": scope,
    "bridgeInstanceId": bridgeInstanceId,
    "status": status,
    "stopReason": stopReason,
    "attempts": attempts,
    "screenId": screenId,
    "source": source,
    "matchedCount": matchedCount,
    "nodes": nodes.map((value) => value.toJson()).toList(),
    "proofSnapshot": proofSnapshot.toJson(),
  };
}

final class ScrollBudgetDto {
  const ScrollBudgetDto({
    required this.requestedGestureCap,
    required this.appliedGestureCap,
    required this.performedSwipes,
  });

  final int requestedGestureCap;
  final int appliedGestureCap;
  final int performedSwipes;

  factory ScrollBudgetDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["requestedGestureCap","appliedGestureCap","performedSwipes"], ["requestedGestureCap","appliedGestureCap","performedSwipes"], ["requestedGestureCap","appliedGestureCap","performedSwipes"]);
      return ScrollBudgetDto(
        requestedGestureCap: json["requestedGestureCap"] as int,
        appliedGestureCap: json["appliedGestureCap"] as int,
        performedSwipes: json["performedSwipes"] as int,
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid ScrollBudgetDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "requestedGestureCap": requestedGestureCap,
    "appliedGestureCap": appliedGestureCap,
    "performedSwipes": performedSwipes,
  };
}

final class ScrollResponseDto {
  const ScrollResponseDto({
    required this.backend,
    required this.modelLevel,
    required this.scope,
    required this.bridgeInstanceId,
    required this.status,
    required this.stopReason,
    required this.attempts,
    required this.screenId,
    required this.source,
    required this.matchedCount,
    required this.nodes,
    required this.proofSnapshot,
    required this.scrollBudget,
  });

  final String backend;
  final String modelLevel;
  final String scope;
  final String bridgeInstanceId;
  final String status;
  final String? stopReason;
  final int attempts;
  final String? screenId;
  final String source;
  final int matchedCount;
  final List<UiNodeDto> nodes;
  final ScreenModelDto proofSnapshot;
  final ScrollBudgetDto scrollBudget;

  factory ScrollResponseDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["backend","modelLevel","scope","bridgeInstanceId","status","stopReason","attempts","screenId","source","matchedCount","nodes","proofSnapshot","scrollBudget"], ["backend","modelLevel","scope","bridgeInstanceId","status","attempts","source","matchedCount","nodes","proofSnapshot","scrollBudget"], ["backend","modelLevel","scope","bridgeInstanceId","status","stopReason","attempts","screenId","source","matchedCount","nodes","proofSnapshot","scrollBudget"]);
      return ScrollResponseDto(
        backend: json["backend"] as String,
        modelLevel: json["modelLevel"] as String,
        scope: json["scope"] as String,
        bridgeInstanceId: json["bridgeInstanceId"] as String,
        status: json["status"] as String,
        stopReason: json["stopReason"] == null ? null : json["stopReason"] as String,
        attempts: json["attempts"] as int,
        screenId: json["screenId"] == null ? null : json["screenId"] as String,
        source: json["source"] as String,
        matchedCount: json["matchedCount"] as int,
        nodes: (json["nodes"] as List<Object?>).map((value) => UiNodeDto.fromJson(value as Map<String, Object?>)).toList(),
        proofSnapshot: ScreenModelDto.fromJson(json["proofSnapshot"] as Map<String, Object?>),
        scrollBudget: ScrollBudgetDto.fromJson(json["scrollBudget"] as Map<String, Object?>),
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid ScrollResponseDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "backend": backend,
    "modelLevel": modelLevel,
    "scope": scope,
    "bridgeInstanceId": bridgeInstanceId,
    "status": status,
    "stopReason": stopReason,
    "attempts": attempts,
    "screenId": screenId,
    "source": source,
    "matchedCount": matchedCount,
    "nodes": nodes.map((value) => value.toJson()).toList(),
    "proofSnapshot": proofSnapshot.toJson(),
    "scrollBudget": scrollBudget.toJson(),
  };
}

final class StatusResponseDto {
  const StatusResponseDto({
    required this.backend,
    required this.modelLevel,
    required this.scope,
    required this.bridgeInstanceId,
    required this.status,
  });

  final String backend;
  final String modelLevel;
  final String scope;
  final String bridgeInstanceId;
  final String status;

  factory StatusResponseDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["backend","modelLevel","scope","bridgeInstanceId","status"], ["backend","modelLevel","scope","bridgeInstanceId","status"], ["backend","modelLevel","scope","bridgeInstanceId","status"]);
      return StatusResponseDto(
        backend: json["backend"] as String,
        modelLevel: json["modelLevel"] as String,
        scope: json["scope"] as String,
        bridgeInstanceId: json["bridgeInstanceId"] as String,
        status: json["status"] as String,
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid StatusResponseDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "backend": backend,
    "modelLevel": modelLevel,
    "scope": scope,
    "bridgeInstanceId": bridgeInstanceId,
    "status": status,
  };
}

final class ErrorDto {
  const ErrorDto({
    required this.category,
    required this.message,
    required this.parameters,
    this.exceptionClass,
    this.stackTrace,
  });

  final String category;
  final String message;
  final Map<String, String> parameters;
  final String? exceptionClass;
  final String? stackTrace;

  factory ErrorDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["category","message","parameters"], ["category","message","parameters","exceptionClass","stackTrace"], ["category","message","parameters","exceptionClass","stackTrace"]);
      return ErrorDto(
        category: json["category"] as String,
        message: json["message"] as String,
        parameters: (json["parameters"] as Map<String, Object?>).map((key, value) => MapEntry(key, value as String)),
        exceptionClass: json["exceptionClass"] == null ? null : json["exceptionClass"] as String,
        stackTrace: json["stackTrace"] == null ? null : json["stackTrace"] as String,
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid ErrorDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "category": category,
    "message": message,
    "parameters": parameters,
    if (exceptionClass != null) "exceptionClass": exceptionClass,
    if (stackTrace != null) "stackTrace": stackTrace,
  };
}

final class ErrorResponseDto {
  const ErrorResponseDto({
    required this.backend,
    required this.modelLevel,
    required this.scope,
    required this.bridgeInstanceId,
    required this.error,
  });

  final String backend;
  final String modelLevel;
  final String scope;
  final String bridgeInstanceId;
  final ErrorDto error;

  factory ErrorResponseDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["backend","modelLevel","scope","bridgeInstanceId","error"], ["backend","modelLevel","scope","bridgeInstanceId","error"], ["backend","modelLevel","scope","bridgeInstanceId","error"]);
      return ErrorResponseDto(
        backend: json["backend"] as String,
        modelLevel: json["modelLevel"] as String,
        scope: json["scope"] as String,
        bridgeInstanceId: json["bridgeInstanceId"] as String,
        error: ErrorDto.fromJson(json["error"] as Map<String, Object?>),
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid ErrorResponseDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "backend": backend,
    "modelLevel": modelLevel,
    "scope": scope,
    "bridgeInstanceId": bridgeInstanceId,
    "error": error.toJson(),
  };
}

final class NetworkAuthorityDto {
  const NetworkAuthorityDto({
    required this.runId,
    required this.bindingId,
    required this.proxyInstanceId,
  });

  final String runId;
  final String bindingId;
  final String proxyInstanceId;

  factory NetworkAuthorityDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["runId","bindingId","proxyInstanceId"], ["runId","bindingId","proxyInstanceId"], ["runId","bindingId","proxyInstanceId"]);
      return NetworkAuthorityDto(
        runId: json["runId"] as String,
        bindingId: json["bindingId"] as String,
        proxyInstanceId: json["proxyInstanceId"] as String,
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid NetworkAuthorityDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "runId": runId,
    "bindingId": bindingId,
    "proxyInstanceId": proxyInstanceId,
  };
}

final class NetworkRouteDto {
  const NetworkRouteDto({
    required this.host,
    required this.port,
  });

  final String host;
  final int port;

  factory NetworkRouteDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["host","port"], ["host","port"], ["host","port"]);
      return NetworkRouteDto(
        host: json["host"] as String,
        port: json["port"] as int,
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid NetworkRouteDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "host": host,
    "port": port,
  };
}

final class NetworkSessionBindingDto {
  const NetworkSessionBindingDto({
    required this.proxyInstanceId,
    required this.sessionId,
    required this.leaseId,
    required this.fencingToken,
    required this.activationId,
  });

  final String proxyInstanceId;
  final String sessionId;
  final String leaseId;
  final int fencingToken;
  final String activationId;

  factory NetworkSessionBindingDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["proxyInstanceId","sessionId","leaseId","fencingToken","activationId"], ["proxyInstanceId","sessionId","leaseId","fencingToken","activationId"], ["proxyInstanceId","sessionId","leaseId","fencingToken","activationId"]);
      return NetworkSessionBindingDto(
        proxyInstanceId: json["proxyInstanceId"] as String,
        sessionId: json["sessionId"] as String,
        leaseId: json["leaseId"] as String,
        fencingToken: json["fencingToken"] as int,
        activationId: json["activationId"] as String,
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid NetworkSessionBindingDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "proxyInstanceId": proxyInstanceId,
    "sessionId": sessionId,
    "leaseId": leaseId,
    "fencingToken": fencingToken,
    "activationId": activationId,
  };
}

final class NetworkTombstoneDto {
  const NetworkTombstoneDto({
    required this.authority,
    required this.targetLocalFencingEpoch,
    required this.sessionBinding,
    required this.cause,
    required this.routeRevision,
    required this.transitionHash,
    this.restoreFailure,
  });

  final NetworkAuthorityDto? authority;
  final int targetLocalFencingEpoch;
  final NetworkSessionBindingDto? sessionBinding;
  final String cause;
  final int routeRevision;
  final String transitionHash;
  final String? restoreFailure;

  factory NetworkTombstoneDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["authority","targetLocalFencingEpoch","sessionBinding","cause","routeRevision","transitionHash"], ["targetLocalFencingEpoch","cause","routeRevision","transitionHash","restoreFailure"], ["authority","targetLocalFencingEpoch","sessionBinding","cause","routeRevision","transitionHash","restoreFailure"]);
      return NetworkTombstoneDto(
        authority: json["authority"] == null ? null : NetworkAuthorityDto.fromJson(json["authority"] as Map<String, Object?>),
        targetLocalFencingEpoch: json["targetLocalFencingEpoch"] as int,
        sessionBinding: json["sessionBinding"] == null ? null : NetworkSessionBindingDto.fromJson(json["sessionBinding"] as Map<String, Object?>),
        cause: json["cause"] as String,
        routeRevision: json["routeRevision"] as int,
        transitionHash: json["transitionHash"] as String,
        restoreFailure: json["restoreFailure"] == null ? null : json["restoreFailure"] as String,
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid NetworkTombstoneDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "authority": authority?.toJson(),
    "targetLocalFencingEpoch": targetLocalFencingEpoch,
    "sessionBinding": sessionBinding?.toJson(),
    "cause": cause,
    "routeRevision": routeRevision,
    "transitionHash": transitionHash,
    if (restoreFailure != null) "restoreFailure": restoreFailure,
  };
}

final class NetworkReceiptPayloadDto {
  const NetworkReceiptPayloadDto({
    required this.protocol,
    required this.operation,
    required this.ready,
    required this.state,
    required this.authority,
    required this.targetLocalFencingEpoch,
    required this.routeRevision,
    required this.leaseRevision,
    required this.leaseRemainingMs,
    required this.route,
    required this.sessionBinding,
    required this.transitionHash,
    required this.tombstone,
  });

  final String protocol;
  final String operation;
  final bool ready;
  final NetworkBindingStateDto state;
  final NetworkAuthorityDto? authority;
  final int targetLocalFencingEpoch;
  final int routeRevision;
  final int leaseRevision;
  final int? leaseRemainingMs;
  final NetworkRouteDto? route;
  final NetworkSessionBindingDto? sessionBinding;
  final String transitionHash;
  final NetworkTombstoneDto? tombstone;

  factory NetworkReceiptPayloadDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["protocol","operation","ready","state","authority","targetLocalFencingEpoch","routeRevision","leaseRevision","leaseRemainingMs","route","sessionBinding","transitionHash","tombstone"], ["protocol","operation","ready","state","targetLocalFencingEpoch","routeRevision","leaseRevision","transitionHash"], ["protocol","operation","ready","state","authority","targetLocalFencingEpoch","routeRevision","leaseRevision","leaseRemainingMs","route","sessionBinding","transitionHash","tombstone"]);
      return NetworkReceiptPayloadDto(
        protocol: json["protocol"] as String,
        operation: json["operation"] as String,
        ready: json["ready"] as bool,
        state: NetworkBindingStateDto.fromJson(json["state"] as String),
        authority: json["authority"] == null ? null : NetworkAuthorityDto.fromJson(json["authority"] as Map<String, Object?>),
        targetLocalFencingEpoch: json["targetLocalFencingEpoch"] as int,
        routeRevision: json["routeRevision"] as int,
        leaseRevision: json["leaseRevision"] as int,
        leaseRemainingMs: json["leaseRemainingMs"] == null ? null : json["leaseRemainingMs"] as int,
        route: json["route"] == null ? null : NetworkRouteDto.fromJson(json["route"] as Map<String, Object?>),
        sessionBinding: json["sessionBinding"] == null ? null : NetworkSessionBindingDto.fromJson(json["sessionBinding"] as Map<String, Object?>),
        transitionHash: json["transitionHash"] as String,
        tombstone: json["tombstone"] == null ? null : NetworkTombstoneDto.fromJson(json["tombstone"] as Map<String, Object?>),
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid NetworkReceiptPayloadDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "protocol": protocol,
    "operation": operation,
    "ready": ready,
    "state": state.toJson(),
    "authority": authority?.toJson(),
    "targetLocalFencingEpoch": targetLocalFencingEpoch,
    "routeRevision": routeRevision,
    "leaseRevision": leaseRevision,
    "leaseRemainingMs": leaseRemainingMs,
    "route": route?.toJson(),
    "sessionBinding": sessionBinding?.toJson(),
    "transitionHash": transitionHash,
    "tombstone": tombstone?.toJson(),
  };
}

final class NetworkReceiptDto {
  const NetworkReceiptDto({
    required this.protocol,
    required this.operation,
    required this.ready,
    required this.state,
    required this.authority,
    required this.targetLocalFencingEpoch,
    required this.routeRevision,
    required this.leaseRevision,
    required this.leaseRemainingMs,
    required this.route,
    required this.sessionBinding,
    required this.transitionHash,
    required this.tombstone,
    required this.backend,
    required this.modelLevel,
    required this.scope,
    required this.bridgeInstanceId,
  });

  final String protocol;
  final String operation;
  final bool ready;
  final NetworkBindingStateDto state;
  final NetworkAuthorityDto? authority;
  final int targetLocalFencingEpoch;
  final int routeRevision;
  final int leaseRevision;
  final int? leaseRemainingMs;
  final NetworkRouteDto? route;
  final NetworkSessionBindingDto? sessionBinding;
  final String transitionHash;
  final NetworkTombstoneDto? tombstone;
  final String backend;
  final String modelLevel;
  final String scope;
  final String bridgeInstanceId;

  factory NetworkReceiptDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["protocol","operation","ready","state","authority","targetLocalFencingEpoch","routeRevision","leaseRevision","leaseRemainingMs","route","sessionBinding","transitionHash","tombstone","backend","modelLevel","scope","bridgeInstanceId"], ["protocol","operation","ready","state","targetLocalFencingEpoch","routeRevision","leaseRevision","transitionHash","backend","modelLevel","scope","bridgeInstanceId"], ["protocol","operation","ready","state","authority","targetLocalFencingEpoch","routeRevision","leaseRevision","leaseRemainingMs","route","sessionBinding","transitionHash","tombstone","backend","modelLevel","scope","bridgeInstanceId"]);
      return NetworkReceiptDto(
        protocol: json["protocol"] as String,
        operation: json["operation"] as String,
        ready: json["ready"] as bool,
        state: NetworkBindingStateDto.fromJson(json["state"] as String),
        authority: json["authority"] == null ? null : NetworkAuthorityDto.fromJson(json["authority"] as Map<String, Object?>),
        targetLocalFencingEpoch: json["targetLocalFencingEpoch"] as int,
        routeRevision: json["routeRevision"] as int,
        leaseRevision: json["leaseRevision"] as int,
        leaseRemainingMs: json["leaseRemainingMs"] == null ? null : json["leaseRemainingMs"] as int,
        route: json["route"] == null ? null : NetworkRouteDto.fromJson(json["route"] as Map<String, Object?>),
        sessionBinding: json["sessionBinding"] == null ? null : NetworkSessionBindingDto.fromJson(json["sessionBinding"] as Map<String, Object?>),
        transitionHash: json["transitionHash"] as String,
        tombstone: json["tombstone"] == null ? null : NetworkTombstoneDto.fromJson(json["tombstone"] as Map<String, Object?>),
        backend: json["backend"] as String,
        modelLevel: json["modelLevel"] as String,
        scope: json["scope"] as String,
        bridgeInstanceId: json["bridgeInstanceId"] as String,
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid NetworkReceiptDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "protocol": protocol,
    "operation": operation,
    "ready": ready,
    "state": state.toJson(),
    "authority": authority?.toJson(),
    "targetLocalFencingEpoch": targetLocalFencingEpoch,
    "routeRevision": routeRevision,
    "leaseRevision": leaseRevision,
    "leaseRemainingMs": leaseRemainingMs,
    "route": route?.toJson(),
    "sessionBinding": sessionBinding?.toJson(),
    "transitionHash": transitionHash,
    "tombstone": tombstone?.toJson(),
    "backend": backend,
    "modelLevel": modelLevel,
    "scope": scope,
    "bridgeInstanceId": bridgeInstanceId,
  };
}

final class StartBarrierActivationDto {
  const StartBarrierActivationDto({
    required this.baselineId,
    required this.adapterId,
    required this.mappingDigest,
    required this.networkTransitionHash,
  });

  final String baselineId;
  final String adapterId;
  final String mappingDigest;
  final String networkTransitionHash;

  factory StartBarrierActivationDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["baselineId","adapterId","mappingDigest","networkTransitionHash"], ["baselineId","adapterId","mappingDigest","networkTransitionHash"], ["baselineId","adapterId","mappingDigest","networkTransitionHash"]);
      return StartBarrierActivationDto(
        baselineId: json["baselineId"] as String,
        adapterId: json["adapterId"] as String,
        mappingDigest: json["mappingDigest"] as String,
        networkTransitionHash: json["networkTransitionHash"] as String,
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid StartBarrierActivationDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "baselineId": baselineId,
    "adapterId": adapterId,
    "mappingDigest": mappingDigest,
    "networkTransitionHash": networkTransitionHash,
  };
}

final class StartBarrierResponseDto {
  const StartBarrierResponseDto({
    required this.backend,
    required this.modelLevel,
    required this.scope,
    required this.bridgeInstanceId,
    required this.protocol,
    required this.operation,
    required this.ready,
    required this.state,
    required this.activation,
  });

  final String backend;
  final String modelLevel;
  final String scope;
  final String bridgeInstanceId;
  final String protocol;
  final String operation;
  final bool ready;
  final StartBarrierStateDto state;
  final StartBarrierActivationDto? activation;

  factory StartBarrierResponseDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["backend","modelLevel","scope","bridgeInstanceId","protocol","operation","ready","state","activation"], ["backend","modelLevel","scope","bridgeInstanceId","protocol","operation","ready","state"], ["backend","modelLevel","scope","bridgeInstanceId","protocol","operation","ready","state","activation"]);
      return StartBarrierResponseDto(
        backend: json["backend"] as String,
        modelLevel: json["modelLevel"] as String,
        scope: json["scope"] as String,
        bridgeInstanceId: json["bridgeInstanceId"] as String,
        protocol: json["protocol"] as String,
        operation: json["operation"] as String,
        ready: json["ready"] as bool,
        state: StartBarrierStateDto.fromJson(json["state"] as String),
        activation: json["activation"] == null ? null : StartBarrierActivationDto.fromJson(json["activation"] as Map<String, Object?>),
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid StartBarrierResponseDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "backend": backend,
    "modelLevel": modelLevel,
    "scope": scope,
    "bridgeInstanceId": bridgeInstanceId,
    "protocol": protocol,
    "operation": operation,
    "ready": ready,
    "state": state.toJson(),
    "activation": activation?.toJson(),
  };
}

final class HealthRequestDto {
  const HealthRequestDto({
    this.timeoutMs,
  });

  final int? timeoutMs;

  factory HealthRequestDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, [], ["timeoutMs"], null);
      return HealthRequestDto(
        timeoutMs: json["timeoutMs"] == null ? null : json["timeoutMs"] as int,
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid HealthRequestDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    if (timeoutMs != null) "timeoutMs": timeoutMs,
  };
}

final class InstanceRequestDto {
  const InstanceRequestDto({
    this.timeoutMs,
    required this.expectedBridgeInstanceId,
  });

  final int? timeoutMs;
  final String expectedBridgeInstanceId;

  factory InstanceRequestDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["expectedBridgeInstanceId"], ["timeoutMs","expectedBridgeInstanceId"], null);
      return InstanceRequestDto(
        timeoutMs: json["timeoutMs"] == null ? null : json["timeoutMs"] as int,
        expectedBridgeInstanceId: json["expectedBridgeInstanceId"] as String,
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid InstanceRequestDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    if (timeoutMs != null) "timeoutMs": timeoutMs,
    "expectedBridgeInstanceId": expectedBridgeInstanceId,
  };
}

final class ObserveRequestDto {
  const ObserveRequestDto({
    this.timeoutMs,
    required this.expectedBridgeInstanceId,
    required this.queries,
  });

  final int? timeoutMs;
  final String expectedBridgeInstanceId;
  final List<ObservationQueryDto> queries;

  factory ObserveRequestDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["expectedBridgeInstanceId","queries"], ["timeoutMs","expectedBridgeInstanceId","queries"], null);
      return ObserveRequestDto(
        timeoutMs: json["timeoutMs"] == null ? null : json["timeoutMs"] as int,
        expectedBridgeInstanceId: json["expectedBridgeInstanceId"] as String,
        queries: (json["queries"] as List<Object?>).map((value) => ObservationQueryDto.fromJson(value as Map<String, Object?>)).toList(),
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid ObserveRequestDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    if (timeoutMs != null) "timeoutMs": timeoutMs,
    "expectedBridgeInstanceId": expectedBridgeInstanceId,
    "queries": queries.map((value) => value.toJson()).toList(),
  };
}

final class TapRequestDto {
  const TapRequestDto({
    this.timeoutMs,
    required this.expectedBridgeInstanceId,
    required this.selector,
  });

  final int? timeoutMs;
  final String expectedBridgeInstanceId;
  final SelectorDto selector;

  factory TapRequestDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["expectedBridgeInstanceId","selector"], ["timeoutMs","expectedBridgeInstanceId","selector"], null);
      return TapRequestDto(
        timeoutMs: json["timeoutMs"] == null ? null : json["timeoutMs"] as int,
        expectedBridgeInstanceId: json["expectedBridgeInstanceId"] as String,
        selector: SelectorDto.fromJson(json["selector"] as Map<String, Object?>),
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid TapRequestDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    if (timeoutMs != null) "timeoutMs": timeoutMs,
    "expectedBridgeInstanceId": expectedBridgeInstanceId,
    "selector": selector.toJson(),
  };
}

final class SetTextRequestDto {
  const SetTextRequestDto({
    this.timeoutMs,
    required this.expectedBridgeInstanceId,
    required this.selector,
    required this.text,
  });

  final int? timeoutMs;
  final String expectedBridgeInstanceId;
  final SelectorDto selector;
  final String text;

  factory SetTextRequestDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["expectedBridgeInstanceId","selector","text"], ["timeoutMs","expectedBridgeInstanceId","selector","text"], null);
      return SetTextRequestDto(
        timeoutMs: json["timeoutMs"] == null ? null : json["timeoutMs"] as int,
        expectedBridgeInstanceId: json["expectedBridgeInstanceId"] as String,
        selector: SelectorDto.fromJson(json["selector"] as Map<String, Object?>),
        text: json["text"] as String,
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid SetTextRequestDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    if (timeoutMs != null) "timeoutMs": timeoutMs,
    "expectedBridgeInstanceId": expectedBridgeInstanceId,
    "selector": selector.toJson(),
    "text": text,
  };
}

final class SetFocusedTextRequestDto {
  const SetFocusedTextRequestDto({
    this.timeoutMs,
    required this.expectedBridgeInstanceId,
    required this.text,
  });

  final int? timeoutMs;
  final String expectedBridgeInstanceId;
  final String text;

  factory SetFocusedTextRequestDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["expectedBridgeInstanceId","text"], ["timeoutMs","expectedBridgeInstanceId","text"], null);
      return SetFocusedTextRequestDto(
        timeoutMs: json["timeoutMs"] == null ? null : json["timeoutMs"] as int,
        expectedBridgeInstanceId: json["expectedBridgeInstanceId"] as String,
        text: json["text"] as String,
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid SetFocusedTextRequestDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    if (timeoutMs != null) "timeoutMs": timeoutMs,
    "expectedBridgeInstanceId": expectedBridgeInstanceId,
    "text": text,
  };
}

final class VisibilityDto {
  const VisibilityDto({
    required this.kind,
  });

  final VisibilityKindDto kind;

  factory VisibilityDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["kind"], ["kind"], ["kind"]);
      return VisibilityDto(
        kind: VisibilityKindDto.fromJson(json["kind"] as String),
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid VisibilityDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "kind": kind.toJson(),
  };
}

final class ScrollRequestDto {
  const ScrollRequestDto({
    this.timeoutMs,
    required this.expectedBridgeInstanceId,
    required this.selector,
    required this.gestureCap,
    required this.visibility,
    required this.progressTimeoutMs,
  });

  final int? timeoutMs;
  final String expectedBridgeInstanceId;
  final SelectorDto selector;
  final int gestureCap;
  final VisibilityDto visibility;
  final int progressTimeoutMs;

  factory ScrollRequestDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["expectedBridgeInstanceId","selector","gestureCap","visibility","progressTimeoutMs"], ["timeoutMs","expectedBridgeInstanceId","selector","gestureCap","visibility","progressTimeoutMs"], null);
      return ScrollRequestDto(
        timeoutMs: json["timeoutMs"] == null ? null : json["timeoutMs"] as int,
        expectedBridgeInstanceId: json["expectedBridgeInstanceId"] as String,
        selector: SelectorDto.fromJson(json["selector"] as Map<String, Object?>),
        gestureCap: json["gestureCap"] as int,
        visibility: VisibilityDto.fromJson(json["visibility"] as Map<String, Object?>),
        progressTimeoutMs: json["progressTimeoutMs"] as int,
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid ScrollRequestDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    if (timeoutMs != null) "timeoutMs": timeoutMs,
    "expectedBridgeInstanceId": expectedBridgeInstanceId,
    "selector": selector.toJson(),
    "gestureCap": gestureCap,
    "visibility": visibility.toJson(),
    "progressTimeoutMs": progressTimeoutMs,
  };
}

final class NetworkStatusRequestDto {
  const NetworkStatusRequestDto({
    required this.timeoutMs,
    required this.expectedBridgeInstanceId,
  });

  final int timeoutMs;
  final String expectedBridgeInstanceId;

  factory NetworkStatusRequestDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["timeoutMs","expectedBridgeInstanceId"], ["timeoutMs","expectedBridgeInstanceId"], ["timeoutMs","expectedBridgeInstanceId"]);
      return NetworkStatusRequestDto(
        timeoutMs: json["timeoutMs"] as int,
        expectedBridgeInstanceId: json["expectedBridgeInstanceId"] as String,
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid NetworkStatusRequestDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "timeoutMs": timeoutMs,
    "expectedBridgeInstanceId": expectedBridgeInstanceId,
  };
}

final class NetworkRegisterRequestDto {
  const NetworkRegisterRequestDto({
    required this.timeoutMs,
    required this.expectedBridgeInstanceId,
    required this.authority,
    required this.ttlMs,
  });

  final int timeoutMs;
  final String expectedBridgeInstanceId;
  final NetworkAuthorityDto authority;
  final int ttlMs;

  factory NetworkRegisterRequestDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["timeoutMs","expectedBridgeInstanceId","authority","ttlMs"], ["timeoutMs","expectedBridgeInstanceId","authority","ttlMs"], ["timeoutMs","expectedBridgeInstanceId","authority","ttlMs"]);
      return NetworkRegisterRequestDto(
        timeoutMs: json["timeoutMs"] as int,
        expectedBridgeInstanceId: json["expectedBridgeInstanceId"] as String,
        authority: NetworkAuthorityDto.fromJson(json["authority"] as Map<String, Object?>),
        ttlMs: json["ttlMs"] as int,
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid NetworkRegisterRequestDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "timeoutMs": timeoutMs,
    "expectedBridgeInstanceId": expectedBridgeInstanceId,
    "authority": authority.toJson(),
    "ttlMs": ttlMs,
  };
}

final class NetworkRenewRequestDto {
  const NetworkRenewRequestDto({
    required this.timeoutMs,
    required this.expectedBridgeInstanceId,
    required this.authority,
    required this.targetLocalFencingEpoch,
    required this.ttlMs,
  });

  final int timeoutMs;
  final String expectedBridgeInstanceId;
  final NetworkAuthorityDto authority;
  final int targetLocalFencingEpoch;
  final int ttlMs;

  factory NetworkRenewRequestDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["timeoutMs","expectedBridgeInstanceId","authority","targetLocalFencingEpoch","ttlMs"], ["timeoutMs","expectedBridgeInstanceId","authority","targetLocalFencingEpoch","ttlMs"], ["timeoutMs","expectedBridgeInstanceId","authority","targetLocalFencingEpoch","ttlMs"]);
      return NetworkRenewRequestDto(
        timeoutMs: json["timeoutMs"] as int,
        expectedBridgeInstanceId: json["expectedBridgeInstanceId"] as String,
        authority: NetworkAuthorityDto.fromJson(json["authority"] as Map<String, Object?>),
        targetLocalFencingEpoch: json["targetLocalFencingEpoch"] as int,
        ttlMs: json["ttlMs"] as int,
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid NetworkRenewRequestDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "timeoutMs": timeoutMs,
    "expectedBridgeInstanceId": expectedBridgeInstanceId,
    "authority": authority.toJson(),
    "targetLocalFencingEpoch": targetLocalFencingEpoch,
    "ttlMs": ttlMs,
  };
}

final class NetworkMutationRequestDto {
  const NetworkMutationRequestDto({
    required this.timeoutMs,
    required this.expectedBridgeInstanceId,
    required this.authority,
    required this.targetLocalFencingEpoch,
    required this.expectedRouteRevision,
  });

  final int timeoutMs;
  final String expectedBridgeInstanceId;
  final NetworkAuthorityDto authority;
  final int targetLocalFencingEpoch;
  final int expectedRouteRevision;

  factory NetworkMutationRequestDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["timeoutMs","expectedBridgeInstanceId","authority","targetLocalFencingEpoch","expectedRouteRevision"], ["timeoutMs","expectedBridgeInstanceId","authority","targetLocalFencingEpoch","expectedRouteRevision"], ["timeoutMs","expectedBridgeInstanceId","authority","targetLocalFencingEpoch","expectedRouteRevision"]);
      return NetworkMutationRequestDto(
        timeoutMs: json["timeoutMs"] as int,
        expectedBridgeInstanceId: json["expectedBridgeInstanceId"] as String,
        authority: NetworkAuthorityDto.fromJson(json["authority"] as Map<String, Object?>),
        targetLocalFencingEpoch: json["targetLocalFencingEpoch"] as int,
        expectedRouteRevision: json["expectedRouteRevision"] as int,
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid NetworkMutationRequestDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "timeoutMs": timeoutMs,
    "expectedBridgeInstanceId": expectedBridgeInstanceId,
    "authority": authority.toJson(),
    "targetLocalFencingEpoch": targetLocalFencingEpoch,
    "expectedRouteRevision": expectedRouteRevision,
  };
}

final class NetworkBindRequestDto {
  const NetworkBindRequestDto({
    required this.timeoutMs,
    required this.expectedBridgeInstanceId,
    required this.authority,
    required this.targetLocalFencingEpoch,
    required this.expectedRouteRevision,
    required this.route,
    required this.sessionBinding,
  });

  final int timeoutMs;
  final String expectedBridgeInstanceId;
  final NetworkAuthorityDto authority;
  final int targetLocalFencingEpoch;
  final int expectedRouteRevision;
  final NetworkRouteDto route;
  final NetworkSessionBindingDto sessionBinding;

  factory NetworkBindRequestDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["timeoutMs","expectedBridgeInstanceId","authority","targetLocalFencingEpoch","expectedRouteRevision","route","sessionBinding"], ["timeoutMs","expectedBridgeInstanceId","authority","targetLocalFencingEpoch","expectedRouteRevision","route","sessionBinding"], ["timeoutMs","expectedBridgeInstanceId","authority","targetLocalFencingEpoch","expectedRouteRevision","route","sessionBinding"]);
      return NetworkBindRequestDto(
        timeoutMs: json["timeoutMs"] as int,
        expectedBridgeInstanceId: json["expectedBridgeInstanceId"] as String,
        authority: NetworkAuthorityDto.fromJson(json["authority"] as Map<String, Object?>),
        targetLocalFencingEpoch: json["targetLocalFencingEpoch"] as int,
        expectedRouteRevision: json["expectedRouteRevision"] as int,
        route: NetworkRouteDto.fromJson(json["route"] as Map<String, Object?>),
        sessionBinding: NetworkSessionBindingDto.fromJson(json["sessionBinding"] as Map<String, Object?>),
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid NetworkBindRequestDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    "timeoutMs": timeoutMs,
    "expectedBridgeInstanceId": expectedBridgeInstanceId,
    "authority": authority.toJson(),
    "targetLocalFencingEpoch": targetLocalFencingEpoch,
    "expectedRouteRevision": expectedRouteRevision,
    "route": route.toJson(),
    "sessionBinding": sessionBinding.toJson(),
  };
}

final class ActivateRequestDto {
  const ActivateRequestDto({
    this.timeoutMs,
    required this.expectedBridgeInstanceId,
    required this.baselineId,
    required this.adapterId,
    required this.mappingDigest,
  });

  final int? timeoutMs;
  final String expectedBridgeInstanceId;
  final String baselineId;
  final String adapterId;
  final String mappingDigest;

  factory ActivateRequestDto.fromJson(Map<String, Object?> json) {
    try {
      _checkFields(json, ["expectedBridgeInstanceId","baselineId","adapterId","mappingDigest"], ["timeoutMs","expectedBridgeInstanceId","baselineId","adapterId","mappingDigest"], null);
      return ActivateRequestDto(
        timeoutMs: json["timeoutMs"] == null ? null : json["timeoutMs"] as int,
        expectedBridgeInstanceId: json["expectedBridgeInstanceId"] as String,
        baselineId: json["baselineId"] as String,
        adapterId: json["adapterId"] as String,
        mappingDigest: json["mappingDigest"] as String,
      );
    } on TypeError catch (error) {
      throw FormatException('Invalid ActivateRequestDto: $error');
    }
  }

  Map<String, Object?> toJson() => <String, Object?>{
    if (timeoutMs != null) "timeoutMs": timeoutMs,
    "expectedBridgeInstanceId": expectedBridgeInstanceId,
    "baselineId": baselineId,
    "adapterId": adapterId,
    "mappingDigest": mappingDigest,
  };
}

void _checkFields(Map<String, Object?> json, List<String> requiredFields,
    List<String> nonNullFields, List<String>? allowedFields) {
  for (final field in requiredFields) {
    if (!json.containsKey(field)) throw FormatException('Missing field: $field');
  }
  for (final field in nonNullFields) {
    if (json.containsKey(field) && json[field] == null) {
      throw FormatException('Null field: $field');
    }
  }
  if (allowedFields != null && json.keys.any((key) => !allowedFields.contains(key))) {
    throw const FormatException('Unknown DTO field');
  }
}
