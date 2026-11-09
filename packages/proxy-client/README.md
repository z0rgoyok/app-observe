# @app-observe/proxy-client

Bounded HTTP-клиент ScenarioSession.

Пакет предоставляет:

- `acquire`, `heartbeat`, `snapshot`, `readEnvironmentEvents` и `release`;
- strict loopback control origin;
- лимиты на control body и response;
- provider для process authorization;
- закрываемую session capability без хранения в открытом виде в отчётах;
- валидацию route definitions.

Пакет не запускает APK, не управляет устройством и не содержит UI DSL.
