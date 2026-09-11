# Scenario Runner Flutter Embedded Bridge

`scenario_runner_flutter_embedded_bridge` is a debug/profile-only app-side bridge that exposes a Flutter screen model to Scenario Runner v2 over HTTP.

## Runtime Contract

Endpoints:

- `POST /health`
- `POST /await-idle`
- `POST /observe`
- `POST /snapshot`
- `POST /tap-selector`
- `POST /set-focused-text`
- `POST /scroll-to-selector`
- `POST /runtime-network/status`
- `POST /runtime-network/register`
- `POST /runtime-network/renew`
- `POST /runtime-network/quiesce`
- `POST /runtime-network/bind`
- `POST /runtime-network/terminal-quiesce`
- `POST /runtime-network/restore`
- `POST /shutdown`

Model level:

- `backend = flutter-embedded-bridge`
- `modelLevel = flutterSemantics`
- `scope = currentAppProcess`

Protocol v15 requires a separate semantic-progress window for scroll requests. Protocol v14
publishes a distilled semantic ScreenModel, shares its payload policy with the Runner through
`contracts/manifest.json`, and exposes stable payload-policy reason codes.
Protocol v13 separated compact selector observation from structural evidence and added the
focused Flutter text synchronization action. `POST /observe`
requires a finite `queries` list and returns only matched node projections; it does not call
`awaitIdle` and does not include `proofSnapshot`. `POST /snapshot` returns the current
distilled platform-neutral semantic `ScreenModel`. Tap and scroll actions return a bounded
`proofSnapshot` containing exactly the matched node without descendants; selector
actions therefore remain usable when the source Element tree exceeds the semantic snapshot
limits.
Typed error envelopes include bounded string `parameters`, so materialization failures retain
their outcome, performed mutations, candidate count, polling count, and gesture budget in Runner
evidence. Protocol v11 clients are rejected at preflight.
Bounds are Flutter logical viewport pixels.

Bridge version `0.5.2` publishes progress-aware `scrollToSelector` together with the
`targetSpecificReadiness` and `setFocusedText` capabilities. `setFocusedText` replaces the value in the focused Flutter `EditableText`
through the normal editing-controller path, so verified iOS text input also reaches the
application's formatters and `onChanged` callbacks.
Runner requires that capability at the shared Flutter profile boundary used by
both Android and iOS module attachment, so neither transport can silently
execute readiness-sensitive actions against an older app-side implementation.

Request-body admission has a monotonic `3000ms` default. After the body is
parsed, the bridge starts a separate product-operation budget: `3000ms` by
default or the client's explicit `timeoutMs` within timer capacity. Scroll
requests also require `progressTimeoutMs`: every newly applied bounded mutation
opens a fresh progress window, while repeated observations leave the current
window unchanged. Provider execution keeps up to `100ms` of the operation
budget for a typed `OPERATION_TIMEOUT` response. The host races every provider
`Future` against the current operation window, and `timeoutMs` remains the hard
request-wide bound. A provider that ignores its cooperative
`BridgeExecutionBudget` cannot delay the HTTP result beyond that bound.
The provider API has no forced-cancellation primitive, therefore a late
provider computation can continue in the Dart isolate after the host has
detached from its result.

`dart:io` exposes an `HttpRequest` only after parsing the request line and
headers. Consequently a pre-parse timeout cannot carry the bridge JSON error
contract. The server sets the keep-alive `HttpServer.idleTimeout` to `3000ms`;
Dart applies it only after the preceding response has completed, so it bounds
an idle connection without interrupting an active explicit long operation. An absolute
accept-to-headers deadline for a client that continuously drips bytes would
require replacing `HttpServer` with a bridge-owned raw `ServerSocket` parser.

## App Opt-In

Install one `ScenarioRunnerFlutterBootstrap` before Firebase, dependency
injection, image loaders, or `runApp` in debug/profile builds. Declare every
application-owned networking subsystem up front, then register its adapter
after the product runtimes exist:

```dart
final bootstrap = ScenarioRunnerFlutterBootstrap.installQuiesced(
  requiredApplicationConsumerIds: const <String>['api', 'realtime'],
);

// Initialize application SDK and dependency injection.

bootstrap
  ..registerApplicationConsumer('api', apiNetworkBindingConsumer)
  ..registerApplicationConsumer('realtime', realtimeNetworkBindingConsumer);

final runtime = bootstrap.createRuntime();
await runtime.start();
final activation = await runtime.waitUntilRunActivated();
// activation.runId сохраняется при замене процесса внутри одного прогона.
runApp(const ProductApp());
```

An isolated run may also opt into the bridge-owned animation policy before
product bootstrap and wrap the application root:

```dart
ScenarioRunnerFlutterAnimationPolicy.installForIsolatedRun();
// Установить bootstrap и дождаться активации текущего прогона.
runApp(
  ScenarioRunnerFlutterAnimationPolicy.wrapIsolatedRoot(
    const ProductApp(),
  ),
);
```

The policy publishes `MediaQuery.disableAnimations` and
`MediaQuery.accessibleNavigation` to the whole product tree and enables
Flutter's debug semantics override where that build mode supports it. It does
not disable `TickerMode`; semantic scrolling needs its bounded ticker-driven
movement. Attach/admin hosts do not install this policy.

The bootstrap immediately installs `RunScopedDartIoHttpBoundary` in a
quiesced state and registers it in the reserved
`scenario-runner.dart-io-http` slot. This boundary covers `dart:io HttpClient`
inside the current Dart isolate. It does not cover native SDK networking,
WebView, raw sockets, platform channels, or other isolates; those paths remain
explicit required application consumers.

For an isolated `application-relaunch`, Pots keeps this boundary fail-closed
until the exact run-scoped ScenarioSession is activated. An app host that uses
`ScenarioRunnerFlutterAttachHost` waits for that activation before continuing
product bootstrap. An attach/admin launch has no relaunch marker, so it keeps
its immediate startup behavior and does not wait for a new run.

`ScenarioRunnerFlutterRuntime` owns the network-binding controller, the
application-start barrier and the HTTP bridge for exactly one application
process. `close()` is idempotent and releases the listening socket during test
teardown while the Dart IO boundary stays installed and fail-closed. Only
`bootstrap.uninstallForProcessTeardown()` restores the preceding
`HttpOverrides`, after product execution has stopped. The lower-level
`startScenarioRunnerFlutterBridge` API remains
available for bridge protocol tests and custom hosts that deliberately own
those controllers themselves.

Local `close()` and remote `/shutdown` use the same terminal transaction:
bridge admission closes, both admitted request lanes drain, and
`ApplicationNetworkBindingController.terminalize()` invokes the idempotent
`forceQuiesce()` boundary of every registered consumer. A partial consumer
failure leaves the controller fenced in `terminalizationFailed`; `/shutdown`
returns an error and only health, network status, and a repeated shutdown stay
available. A successful shutdown response therefore proves that application
egress is already quiesced before the bridge transport disappears.

Each `ApplicationNetworkBindingConsumer` owns one real networking subsystem,
for example HTTP, WebSocket or gRPC. A transition has two phases:

1. `prepare*` drains or builds resources behind a cancellable mutation without
   publishing a route;
2. after the controller rechecks authority, fencing epoch, route revision and
   live lease, synchronous `commit` publishes the prepared state.

`cancel` makes late readiness inert and `forceQuiesce` is the fail-closed
compensation boundary after a partial commit. Every consumer declares bounds
for preparation, commit, cancellation and compensation. The registry computes
the complete worst-case multi-consumer path — preparation, partial or full
commit, cancellation and fail-closed compensation — enforces it, and advertises
`networkBinding.maxSerializedMutationMs` only after all declared slots are
registered and sealed. Protocol v1 caps that published bound at `8000ms` inside
the `10000ms` network endpoint envelope. The remaining `2000ms` is reserved for
receipt projection, response transport and scheduler jitter. The lease owner
adds its own renew interval and target-route transport margin when choosing the
TTL. A valid transition therefore cannot lose its lease while renewal waits
behind the serialized bridge gate.

UI observation and action requests use a separate admission queue from
`/health` and `/runtime-network/*`. A long product wait therefore cannot delay
the Console-owned renewal; network mutations remain serialized by their own
controller. `/shutdown` is the common lifecycle barrier across both queues: it
waits for work admitted before shutdown, changes the process to `closing`, and
fences requests admitted later before their handler executes. The server closes
only after those already accepted requests have received their terminal
response.

In release mode startup returns `ScenarioRunnerFlutterBridgeStartFailure` with `RELEASE_SAFETY_VIOLATION`.

## Selectors

Reliable selectors:

- `testTag` from `ValueKey`
- `text` from `Text` widgets
- `contentDescription` from `Semantics(label: ...)`
- `stableId` as bridge fallback element identity

`accessibilityId` and `role` are accepted by the wire contract, but the default Flutter provider reports `SELECTOR_UNSUPPORTED` when it cannot match them reliably.

## Runner Integration

Android uses the existing app bridge backend configuration:

```properties
device.uiBackend=app-embedded-bridge
device.appBridge.devicePort=8798
device.appBridge.experimental=true
```

On Android, Runner atomically allocates and owns the host endpoint with
`adb forward --no-rebind tcp:0 tcp:8798`; callers do not configure a host port.

For an already running application, Authoring programs use the target-neutral `ui.setText`
contract. The execution target selects this bridge as an implementation detail:

```yaml
action: ui.setText
params:
  selector:
    testTag: auth.email
  text: pots.push.recipient@proclever.test
```

The execution target selects the direct iOS endpoint or Android ADB forward, validates `/health`
after the application start barrier, and publishes one run-scoped attachment before Authoring
flow starts. Product actions do not configure a host port and never install, launch, terminate,
or restart the app.

Every non-health request carries the `bridgeInstanceId` returned by the latest
`/health` response. A process restart creates a new execution-target attachment.

`scroll-to-selector` uses `visibility.kind=presented` and a finite
`gestureCap`. The Flutter provider resolves selectors only in the current route. If a lazy
viewport has not built the target yet, the provider re-discovers current-route `Scrollable`
candidates after each mutation and distributes the shared gesture budget fairly across them.
The traversal alternates around each viewport's original offset, preserves progress when a
viewport replaces its `ScrollableState`, and re-reads the element tree after every rendered
frame. Once the target exists, `Scrollable.ensureVisible` completes its presentation.
`FlutterTargetReadinessPolicy` bounds target-specific readiness; unrelated continuous animations
do not keep the action alive. A bounded failure returns structured materialization diagnostics.

The bridge expectation endpoint waits for one explicit target state within the action
timeout:

- `presented` (default): matched nodes from the active route with `visible=true`;
- `exists`: matched nodes from the active route, including offscreen nodes with `visible=false`;
- `absent`: zero matched nodes.

The bridge tap endpoint uses the same `presented` readiness and re-resolves a
moving target until its bounds match across consecutive frames. The bounds
are derived from each `RenderBox` full global transform. The observation has a
64-frame structural cap—more than 500ms at the supported 120Hz ceiling—and
shares the original action
budget. A target that remains moving fails with `TARGET_NOT_STABLE` before any
pointer event. Successful pointer dispatch still happens exactly once; effect
confirmation remains a separate consumer-side observation. The current Authoring
catalog does not publish this bridge endpoint as a Flutter tap action.
If the target leaves the viewport and returns, the prior bounds sample is
discarded and stability requires two new adjacent presented frames.

The internal tap endpoint can scope a target with `within`. The bridge resolves the
container and its descendant in one active-route selector query, excludes
retained or inactive presentations, and returns the descendant stable identity
for the single dispatch. Optional tap waits for stable application idle before
that query and succeeds without dispatch when the scoped target is absent.

The comparison with Maestro, Appium, and Flutter test synchronization, together
with the reusable follow-up contracts, is recorded in
[`docs/in_work/flutter-target-readiness-research.md`](https://github.com/z0rgoyok/Pots/blob/30ee69fc056c65542874d94d9e7bb95482388ef2/docs/in_work/flutter-target-readiness-research.md).

The cross-platform network isolation contract, lifecycle order and provider
requirements are recorded in
[`docs/in_work/run-scoped-application-network-binding-research.md`](https://github.com/z0rgoyok/Pots/blob/30ee69fc056c65542874d94d9e7bb95482388ef2/docs/in_work/run-scoped-application-network-binding-research.md).
