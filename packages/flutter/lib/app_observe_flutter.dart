/// Безопасная точка подключения Flutter-приложения к app-observe.
library app_observe_flutter;

export 'src/app_observe_adapters.dart'
    show FlutterScreenModelFrameWaiter, FlutterScreenModelQueryMetrics;
export 'src/app_observe_compatibility.dart';
export 'src/app_observe_contracts.dart'
    show
        AppObserveBridgeUnavailableException,
        AppObserveFlutterRunActivation,
        AppObserveFlutterScreenBridge,
        BridgeExecutionBudget,
        ScreenActionResult,
        ScreenBounds,
        ScreenModel,
        ScreenNode,
        ScreenObservationKind,
        ScreenObservationMatch,
        ScreenObservationProjection,
        ScreenObservationQuery,
        ScreenObservationQueryEntry,
        ScreenObservationResult,
        ScreenScrollBudget,
        ScreenScrollTerminalVisibility,
        ScreenScrollToResult,
        ScreenSelector,
        ScreenSelectorKind;
