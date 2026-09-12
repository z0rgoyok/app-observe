import 'package:flutter/material.dart';

/// Indexes the foremost presented route independently for every active Overlay.
///
/// The index only inspects the element structure. It deliberately avoids
/// inherited-widget lookups so bridge traversal never registers lifecycle
/// dependencies on application routes.
final class FlutterActiveRouteIndex {
  final Map<Object, int> _foregroundByOverlay = Map<Object, int>.identity();
  final Object _rootScope = Object();

  void observe(
    Element element,
    int traversalOrdinal, {
    required bool Function(Element element) isPresented,
  }) {
    if (element.widget is! ModalBarrier ||
        !isPresented(element) ||
        hasInactivePresentationAncestor(element)) {
      return;
    }
    _foregroundByOverlay[_scopesOf(element).first] = traversalOrdinal;
  }

  bool includes(Element element, int traversalOrdinal) {
    if (hasInactivePresentationAncestor(element)) return false;
    return _scopesOf(element).every(
      (scope) => traversalOrdinal > (_foregroundByOverlay[scope] ?? -1),
    );
  }

  List<Object> _scopesOf(Element element) {
    final overlays = <Object>[];
    if (element.widget is Overlay) overlays.add(element);
    element.visitAncestorElements((ancestor) {
      if (ancestor.widget is Overlay) overlays.add(ancestor);
      return true;
    });
    overlays.add(_rootScope);
    return overlays;
  }
}

bool hasInactivePresentationAncestor(Element element) {
  if (_suppressesPresentation(element.widget)) return true;
  var inactive = false;
  element.visitAncestorElements((ancestor) {
    if (_suppressesPresentation(ancestor.widget)) {
      inactive = true;
      return false;
    }
    return true;
  });
  return inactive;
}

bool _suppressesPresentation(Widget widget) {
  if (widget case Offstage(offstage: true)) return true;
  if (widget case Visibility(visible: false)) return true;
  if (widget case Opacity(opacity: <= 0)) return true;
  if (widget case FadeTransition(opacity: final opacity)
      when opacity.value <= 0) {
    return true;
  }
  if (widget case SizeTransition(sizeFactor: final sizeFactor)
      when sizeFactor.value <= 0) {
    return true;
  }
  if (widget case SnackBar(animation: final animation?)
      when animation.value <= 0) {
    return true;
  }
  return false;
}
