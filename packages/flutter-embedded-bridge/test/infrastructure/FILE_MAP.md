# Карта файлов: packages/flutter-embedded-bridge/test/infrastructure

Тесты слоя. Реализации работы с HTTP, потоками и Flutter.

[Карта родительской папки](../FILE_MAP.md)

| Файл или папка | Назначение |
|---|---|
| [bridge_payload_shape_policy_test.dart](bridge_payload_shape_policy_test.dart) | Проверки компонента: проверяет размеры и структуру дерева экрана и JSON-ответов. |
| [bridge_response_writer_test.dart](bridge_response_writer_test.dart) | Проверки компонента: записывает ограниченный ответ в транспорт с учётом оставшегося времени. |
| [flutter_active_route_index_test.dart](flutter_active_route_index_test.dart) | Проверки компонента: определяет передний маршрут в каждом Overlay для обхода актуального интерфейса. |
| [flutter_animation_policy_test.dart](flutter_animation_policy_test.dart) | Проверки компонента: настраивает анимации изолированного тестового приложения и восстанавливает настройки. |
| [flutter_screen_model_provider_test.dart](flutter_screen_model_provider_test.dart) | Проверки компонента: читает интерфейс Flutter, ищет элементы, выполняет действия и прокрутку. |
| [flutter_virtualized_target_scroll_test.dart](flutter_virtualized_target_scroll_test.dart) | Проверяет поиск прокруткой элементов, создаваемых по мере отображения списка или сетки. |
| [flutter_year_picker_scroll_test.dart](flutter_year_picker_scroll_test.dart) | Проверяет прокрутку до года в календаре и исключение скрытых маршрутов. |
| [http_bridge_server_test.dart](http_bridge_server_test.dart) | Проверки компонента: принимает HTTP-команды, проверяет запросы и направляет их контроллерам и UI-провайдеру. |
| [run_scoped_dart_io_http_boundary_test.dart](run_scoped_dart_io_http_boundary_test.dart) | Проверки компонента: направляет dart:io HttpClient через текущую сетевую привязку и управляет активными соединениями. |
| [screen_model_json_codec_test.dart](screen_model_json_codec_test.dart) | Проверки компонента: преобразует модель экрана и ответы в JSON, разбирает входные UI-запросы. |
| [FILE_MAP.md](FILE_MAP.md) | Карта файлов текущей папки. |
