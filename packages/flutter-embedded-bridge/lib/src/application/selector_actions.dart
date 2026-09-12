import '../domain/bridge_execution_budget.dart';
import '../domain/screen_model.dart';
import '../domain/screen_model_provider.dart';

extension ScenarioRunnerFlutterSelectorActions
    on ScenarioRunnerFlutterScreenModelProvider {
  Future<ScreenActionResult> tapSelector(
      ScreenSelector selector, BridgeExecutionBudget budget) {
    return tap(selector, budget);
  }

  Future<ScreenActionResult> setTextSelector(
    ScreenSelector selector,
    String text,
    BridgeExecutionBudget budget,
  ) async {
    final targetProof = await tap(selector, budget);
    if (targetProof.status != 'success') return targetProof;
    await setFocusedText(text, budget);
    return targetProof;
  }

  Future<ScreenScrollToResult> scrollToSelector(
    ScreenSelector selector,
    ScreenScrollTerminalVisibility terminalVisibility,
    int gestureCap,
    BridgeExecutionBudget budget,
  ) {
    return scrollTo(selector, terminalVisibility, gestureCap, budget);
  }
}
