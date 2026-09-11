import 'package:flutter/semantics.dart';
import 'package:flutter/widgets.dart';

/// Process-wide animation policy used by an isolated Scenario Runner app.
///
/// Flutter has no mutable process-wide `disableAnimations` switch that works
/// in every build mode. The policy therefore combines the framework's
/// debug/test override (which affects [AnimationController]s) with a root
/// [MediaQuery] override (which is available in profile builds as well).
///
/// This deliberately does not wrap the application in `TickerMode(false)`:
/// scroll controllers use tickers for semantic traversal and must continue to
/// render their bounded movement.
abstract final class ScenarioRunnerFlutterAnimationPolicy {
  static bool _installed = false;
  static bool? _previousDebugOverride;

  /// Installs the policy for the current isolated application process.
  ///
  /// Calling this method more than once is idempotent. Attach/admin hosts do
  /// not call it, so their product animation behavior is unchanged.
  static void installForIsolatedRun() {
    if (_installed) return;
    _previousDebugOverride = debugSemanticsDisableAnimations;
    debugSemanticsDisableAnimations = true;
    _installed = true;
  }

  /// Restores the debug override during explicit process teardown.
  ///
  /// The root wrapper is immutable and has no teardown work of its own; the
  /// process-wide override is the only state that needs restoration.
  static void uninstallForProcessTeardown() {
    if (!_installed) return;
    debugSemanticsDisableAnimations = _previousDebugOverride;
    _previousDebugOverride = null;
    _installed = false;
  }

  /// Wraps the application root with isolated-run accessibility settings.
  ///
  /// The caller should use this only after [installForIsolatedRun]. Keeping
  /// the wrapper explicit prevents attach/admin startup from changing the
  /// product's accessibility environment.
  static Widget wrapIsolatedRoot(Widget child) {
    return _ScenarioRunnerFlutterAnimationRoot(child: child);
  }
}

final class _ScenarioRunnerFlutterAnimationRoot extends StatelessWidget {
  const _ScenarioRunnerFlutterAnimationRoot({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    final inherited = MediaQuery.maybeOf(context);
    final mediaQuery = inherited ?? MediaQueryData.fromView(View.of(context));
    return MediaQuery(
      data: mediaQuery.copyWith(
        accessibleNavigation: true,
        disableAnimations: true,
      ),
      child: child,
    );
  }
}
