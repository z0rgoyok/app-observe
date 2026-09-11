final class ScenarioRunnerFlutterBridgeConfig {
  const ScenarioRunnerFlutterBridgeConfig({
    this.host = '127.0.0.1',
    this.port = 8798,
    this.bridgeVersion = '0.7.0',
  });

  final String host;
  final int port;
  final String bridgeVersion;
}
