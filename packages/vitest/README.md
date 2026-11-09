# @app-observe/vitest

Интеграция сценариев `@app-observe/core` с Vitest.

Пакет предоставляет:

- `attachEnvironment` для подготовки и cleanup внешнего окружения;
- `createScenarioTest` как тонкую обёртку над registrar теста;
- `DirectoryArtifactStore` для воспроизводимых evidence-файлов;
- запуск сценария без знаний о ADB, bridge transport и данных приложения.

Платформенные зависимости передаются в сценарий явно.
