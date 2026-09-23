# Карта файлов: scripts

Команды сборки и генерации.

[Карта родительской папки](../FILE_MAP.md)

| Файл или папка | Назначение |
|---|---|
| [build.mjs](build.mjs) | Очищает предыдущую сборку и компилирует TypeScript; удалённые исходники не остаются в dist. |
| [generate-bridge-dtos.mjs](generate-bridge-dtos.mjs) | Проверяет OpenAPI и генерирует DTO Dart и TypeScript; поддерживает проверку актуальности. |
| [generate-contract-schema-versions.mjs](generate-contract-schema-versions.mjs) | Выводит Dart-константы и списки полей из OpenAPI и ресурсных ограничений manifest.json. |
| [ios-device-tui.mjs](ios-device-tui.mjs) | Локальный TUI для preflight, proxy и debug-запуска на физическом iPhone. |
| [ios-device-proxy.py](ios-device-proxy.py) | Ограничивает proxy запросами к указанному локальному API. |
| [ios-device-gui.mjs](ios-device-gui.mjs) | Локальный HTTP-сервер наблюдения за симулятором и TUI. |
| [ios-device-gui.html](ios-device-gui.html) | Разметка и оформление панели наблюдения. |
| [ios-device-gui-client.js](ios-device-gui-client.js) | Обновление экрана и статусов в браузере. |
| [FILE_MAP.md](FILE_MAP.md) | Карта файлов текущей папки. |
