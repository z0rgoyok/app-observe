import 'dart:async';

Future<void> waitUntilTestCondition(
  bool Function() predicate, {
  required String failureMessage,
  Duration timeout = const Duration(seconds: 1),
  Duration pollInterval = const Duration(milliseconds: 10),
}) async {
  final deadline = DateTime.now().add(timeout);
  final maximumPolls =
      (timeout.inMicroseconds / pollInterval.inMicroseconds).ceil() + 1;
  for (var poll = 0; poll < maximumPolls; poll += 1) {
    if (predicate()) return;
    if (!DateTime.now().isBefore(deadline)) break;
    await Future<void>.delayed(pollInterval);
  }
  throw TimeoutException(failureMessage);
}
