# Карта файлов: packages/flutter-embedded-bridge/lib/src/infrastructure/http

HTTP-сервер bridge, обработка сообщений и запись ответов.

[Карта родительской папки](../FILE_MAP.md)

| Файл или папка | Назначение |
|---|---|
| [bridge_config.dart](bridge_config.dart) | Адрес, порт и версия сервера bridge. |
| [bridge_response_writer.dart](bridge_response_writer.dart) | Записывает ограниченный ответ в транспорт с учётом оставшегося времени. |
| [http_bridge_server.dart](http_bridge_server.dart) | Принимает HTTP-команды, проверяет запросы и направляет их контроллерам и UI-провайдеру. |
| [screen_model_json_codec.dart](screen_model_json_codec.dart) | Преобразует модель экрана и ответы в JSON, разбирает входные UI-запросы. |
| [FILE_MAP.md](FILE_MAP.md) | Карта файлов текущей папки. |
