# Карта файлов: packages/flutter-embedded-bridge/test/runtime

Тесты слоя. Сборка компонентов, запуск, подключение и закрытие Flutter bridge.

[Карта родительской папки](../FILE_MAP.md)

| Файл или папка | Назначение |
|---|---|
| [release_safety_test.dart](release_safety_test.dart) | Проверяет запрет запуска bridge в release-сборке. |
| [scenario_runner_flutter_attach_host_test.dart](scenario_runner_flutter_attach_host_test.dart) | Проверки компонента: подключает bridge к процессу приложения с учётом режима attach или отдельного запуска. |
| [scenario_runner_flutter_bootstrap_test.dart](scenario_runner_flutter_bootstrap_test.dart) | Проверки компонента: устанавливает управление сетью до запуска SDK приложения и регистрирует потребителей сети. |
| [scenario_runner_flutter_runtime_test.dart](scenario_runner_flutter_runtime_test.dart) | Проверки компонента: владеет контроллерами, сервером bridge и порядком запуска/закрытия в одном процессе. |
| [FILE_MAP.md](FILE_MAP.md) | Карта файлов текущей папки. |
