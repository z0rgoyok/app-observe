# android-bridge module

Android library, которая отдаёт Compose semantic tree и конечные UI-операции по
loopback HTTP.

Публичный вход:

- `AppObserveBridge.start(application, config)`;
- `AppObserveNetworkBinding`;
- `AppObserveStartBarrier`;
- HTTP-контракт `app-observe` версии 18.

Сборка и проверки описаны в [родительском пакете](../README.md).
