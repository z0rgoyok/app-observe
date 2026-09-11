import 'bridge_execution_budget.dart';
import 'screen_model.dart';

abstract interface class ScenarioRunnerFlutterScreenModelProvider {
  Future<void> awaitIdle(BridgeExecutionBudget budget);

  Future<ScreenModel> currentScreenModel(BridgeExecutionBudget budget);

  Future<ScreenObservationResult> querySelectors(
    ScreenObservationQuery query,
    BridgeExecutionBudget budget,
  );

  Future<ScreenActionResult> tap(
      ScreenSelector selector, BridgeExecutionBudget budget);

  /// Replaces the value in the focused Flutter EditableText through its
  /// controller path. Native text injection can update the iOS accessibility
  /// value without notifying Flutter; this operation is the bridge-owned
  /// synchronization boundary that dispatches the normal onChanged path.
  Future<ScreenActionResult> setFocusedText(
    String text,
    BridgeExecutionBudget budget,
  );

  Future<ScreenScrollToResult> scrollTo(
    ScreenSelector selector,
    ScreenScrollTerminalVisibility terminalVisibility,
    int gestureCap,
    BridgeExecutionBudget budget,
  );
}
