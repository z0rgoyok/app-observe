final class BridgeError {
  const BridgeError({
    required this.category,
    required this.message,
    this.parameters = const <String, String>{},
    this.exceptionClass,
    this.stackTrace,
  });

  final String category;
  final String message;
  final Map<String, String> parameters;
  final String? exceptionClass;
  final String? stackTrace;
}

final class BridgeFailure implements Exception {
  const BridgeFailure({
    required this.category,
    required this.message,
    this.parameters = const <String, String>{},
    this.statusCode = 409,
  });

  final String category;
  final String message;
  final Map<String, String> parameters;
  final int statusCode;

  BridgeError toError() {
    return BridgeError(
      category: category,
      message: message,
      parameters: parameters,
    );
  }

  @override
  String toString() => '$category: $message';
}
