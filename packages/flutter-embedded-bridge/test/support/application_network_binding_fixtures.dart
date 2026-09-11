import 'package:scenario_runner_flutter_embedded_bridge/scenario_runner_flutter_bridge.dart';

const standardTestNetworkBindingTiming =
    ApplicationNetworkBindingConsumerTiming(
      maxPreparationDuration: Duration(seconds: 1),
      maxCommitDuration: Duration(milliseconds: 25),
      maxCancellationDuration: Duration(milliseconds: 50),
      maxForceQuiesceDuration: Duration(milliseconds: 50),
    );

ApplicationNetworkBindingConsumerMutation immediateTestNetworkBindingMutation(
  void Function() commit, {
  void Function()? cancel,
}) => ApplicationNetworkBindingPreparedMutation(
  ready: Future<void>.value(),
  commit: commit,
  cancel: cancel ?? () {},
);

abstract base class ImmediateTestNetworkBindingConsumer
    implements ApplicationNetworkBindingConsumer {
  const ImmediateTestNetworkBindingConsumer({
    this.timing = standardTestNetworkBindingTiming,
  });

  @override
  final ApplicationNetworkBindingConsumerTiming timing;

  void commitBind(ApplicationNetworkRoute route) {}
  void commitQuiesce() {}
  void commitRestore() {}

  @override
  ApplicationNetworkBindingConsumerMutation prepareBind(
    ApplicationNetworkRoute route,
  ) => immediateTestNetworkBindingMutation(() => commitBind(route));

  @override
  ApplicationNetworkBindingConsumerMutation prepareQuiesce() =>
      immediateTestNetworkBindingMutation(commitQuiesce);

  @override
  ApplicationNetworkBindingConsumerMutation prepareRestore() =>
      immediateTestNetworkBindingMutation(commitRestore);

  @override
  void forceQuiesce() {}
}
