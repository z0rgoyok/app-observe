import 'dart:io';

import 'package:analyzer/dart/analysis/utilities.dart';
import 'package:analyzer/dart/ast/ast.dart';
import 'package:flutter_test/flutter_test.dart';

const _dependencyPolicies =
    <String, ({Set<String> internal, Set<String> external})>{
  'app_observe_flutter.dart': (
    internal: <String>{
      'src/app_observe_adapters.dart',
      'src/app_observe_compatibility.dart',
      'src/app_observe_contracts.dart',
    },
    external: <String>{},
  ),
  'src/app_observe_contracts.dart': (
    internal: <String>{},
    external: <String>{},
  ),
  'src/app_observe_runtime.dart': (
    internal: <String>{'src/app_observe_contracts.dart'},
    external: <String>{},
  ),
  'src/app_observe_adapters.dart': (
    internal: <String>{'src/app_observe_contracts.dart'},
    external: <String>{'package:flutter/widgets.dart'},
  ),
  'src/app_observe_compatibility.dart': (
    internal: <String>{
      'src/app_observe_adapters.dart',
      'src/app_observe_contracts.dart',
      'src/app_observe_runtime.dart',
    },
    external: <String>{'package:flutter/widgets.dart'},
  ),
};

void main() {
  test('вся production source closure соблюдает направление зависимостей', () {
    expect(
      () => _validateSourceClosure(_readProductionSources()),
      returnsNormally,
    );
  });

  group('guard отклоняет известные обходы', () {
    late Map<String, String> sources;

    setUp(() => sources = _readProductionSources());

    test('вложенный source с запрещённым import', () {
      sources['src/infrastructure/io_adapter.dart'] = 'import "dart:io";';

      _expectViolation(sources, 'неожиданные source files');
    });

    test('обратный export с двойными кавычками', () {
      sources['src/app_observe_contracts.dart'] =
          'export "app_observe_compatibility.dart";';

      _expectViolation(sources, 'запрещённую внутреннюю зависимость');
    });

    test('вторичный URI conditional import', () {
      sources['src/app_observe_adapters.dart'] = '''
import 'app_observe_contracts.dart'
    if (dart.library.io) "dart:io";
''';

      _expectViolation(sources, 'запрещённую внешнюю зависимость dart:io');
    });

    test('обратная part dependency с одинарными кавычками', () {
      sources['src/app_observe_runtime.dart'] =
          "part 'app_observe_compatibility.dart';";

      _expectViolation(sources, 'запрещённую внутреннюю зависимость');
    });

    test('comment-separated reverse export с raw URI', () {
      sources['src/app_observe_contracts.dart'] =
          "export/* separator */r'app_observe_compatibility.dart';";

      _expectViolation(sources, 'запрещённую внутреннюю зависимость');
    });

    test('ошибка parsing проваливает guard', () {
      sources['src/app_observe_contracts.dart'] = "export 'unterminated;";

      _expectViolation(sources, 'ошибки Dart parsing');
    });
  });
}

Map<String, String> _readProductionSources() {
  final libraryDirectory = Directory('lib');
  return <String, String>{
    for (final file in libraryDirectory
        .listSync(recursive: true, followLinks: false)
        .whereType<File>()
        .where((file) => file.path.endsWith('.dart')))
      _relativeSourcePath(libraryDirectory, file): file.readAsStringSync(),
  };
}

String _relativeSourcePath(Directory root, File file) {
  final prefix = '${root.path}${Platform.pathSeparator}';
  return file.path
      .substring(prefix.length)
      .replaceAll(Platform.pathSeparator, '/');
}

void _validateSourceClosure(Map<String, String> sources) {
  final actualPaths = sources.keys.toSet();
  final expectedPaths = _dependencyPolicies.keys.toSet();
  final unexpectedPaths = actualPaths.difference(expectedPaths).toList()
    ..sort();
  final missingPaths = expectedPaths.difference(actualPaths).toList()..sort();
  if (unexpectedPaths.isNotEmpty || missingPaths.isNotEmpty) {
    throw StateError(
      'Нарушена source closure: неожиданные source files $unexpectedPaths; '
      'отсутствующие source files $missingPaths.',
    );
  }

  for (final entry in sources.entries) {
    final sourcePath = entry.key;
    final policy = _dependencyPolicies[sourcePath]!;
    for (final dependencyUri in _dependencyUris(sourcePath, entry.value)) {
      if (dependencyUri.startsWith('dart:') ||
          dependencyUri.startsWith('package:')) {
        if (!policy.external.contains(dependencyUri)) {
          throw StateError(
            '$sourcePath содержит запрещённую внешнюю зависимость '
            '$dependencyUri.',
          );
        }
        continue;
      }

      final parsedUri = Uri.parse(dependencyUri);
      if (parsedUri.hasScheme || parsedUri.hasAuthority) {
        throw StateError(
          '$sourcePath содержит запрещённую внешнюю зависимость '
          '$dependencyUri.',
        );
      }

      final resolvedPath =
          Uri.parse(sourcePath).resolve(dependencyUri).normalizePath().path;
      if (!policy.internal.contains(resolvedPath)) {
        throw StateError(
          '$sourcePath содержит запрещённую внутреннюю зависимость '
          '$dependencyUri -> $resolvedPath.',
        );
      }
    }
  }

  final productionSource = sources.values.join('\n');
  for (final forbidden in const <String>[
    'dart:io',
    'HttpServer',
    'ServerSocket',
    'Timer(',
    'Pots',
    'scenario_runner_flutter_embedded_bridge',
  ]) {
    if (productionSource.contains(forbidden)) {
      throw StateError(
        'Production source содержит запрещённый token $forbidden.',
      );
    }
  }

  final identityImplementations = RegExp(
    r'Widget wrapApplication\(Widget child\) => child;',
  ).allMatches(productionSource).length;
  if (identityImplementations != 1) {
    throw StateError(
      'Identity root wrapping должен иметь одного adapter-владельца; '
      'найдено $identityImplementations.',
    );
  }
}

Iterable<String> _dependencyUris(String sourcePath, String source) sync* {
  final parseResult = parseString(
    content: source,
    path: sourcePath,
    throwIfDiagnostics: false,
  );
  if (parseResult.errors.isNotEmpty) {
    final errors =
        parseResult.errors.map((error) => error.toString()).join('; ');
    throw StateError('$sourcePath содержит ошибки Dart parsing: $errors.');
  }

  for (final directive in parseResult.unit.directives) {
    if (directive is! UriBasedDirective) continue;

    yield _uriValue(sourcePath, directive.uri);
    if (directive is NamespaceDirective) {
      for (final configuration in directive.configurations) {
        yield _uriValue(sourcePath, configuration.uri);
      }
    }
  }
}

String _uriValue(String sourcePath, StringLiteral literal) {
  final value = literal.stringValue;
  if (value == null) {
    throw StateError('$sourcePath содержит URI без статического значения.');
  }
  return value;
}

void _expectViolation(Map<String, String> sources, String messageFragment) {
  expect(
    () => _validateSourceClosure(sources),
    throwsA(
      isA<StateError>().having(
        (error) => error.message.toString(),
        'message',
        contains(messageFragment),
      ),
    ),
  );
}
