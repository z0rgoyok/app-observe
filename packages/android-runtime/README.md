# @app-observe/android-runtime

Управление Android-устройством без продуктовых знаний.

Пакет предоставляет:

- `CommandRunner` с bounded timeout и лимитом вывода;
- `AndroidDeviceRuntime` для readiness, install, clear, force-stop, launch,
  `adb forward`, process check, system proxy, global settings и cleanup;
- typed ошибки для неуспешных команд;
- тестирование всей ADB-механики через fake `CommandRunner`.

Селекторы, bridge и сценарии приложения остаются снаружи.
