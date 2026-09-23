const byId = (id) => document.getElementById(id);

function put(id, value, healthy) {
  const element = byId(id);
  element.textContent = value;
  element.className = healthy === undefined ? '' : healthy ? 'good' : 'bad';
}

async function refreshStatus() {
  try {
    const response = await fetch('/api/status', { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const status = await response.json();
    put('simulator', status.simulator, status.simulator === 'запущен');
    put('simulator-version', status.simulatorVersion);
    put('app-head', status.appHead);
    put('backend-head', status.backendHead);
    put('backend', `${status.apiUrl} · ${status.backend}`, status.backend === 'HTTP 200');
    put('proxy', status.proxy, status.proxy === 'слушает');
    put('physical', status.physical.device);
    put('physical-debug', status.physical.debugApp);
    byId('checked-at').textContent = new Date(status.checkedAt).toLocaleTimeString('ru-RU');
    const events = byId('events');
    events.replaceChildren();
    for (const line of status.physical.events.length ? status.physical.events : ['Пока нет событий']) {
      const item = document.createElement('li');
      item.textContent = line;
      if (line === 'Пока нет событий') item.className = 'muted';
      events.append(item);
    }
  } catch {
    put('backend', 'Наблюдатель недоступен', false);
  }
}

function refreshScreen() {
  const image = byId('screenshot');
  image.src = `/api/screenshot?t=${Date.now()}`;
}

byId('screenshot').addEventListener('load', () => put('screen-state', 'экран обновлён', true));
byId('screenshot').addEventListener('error', () => put('screen-state', 'экран недоступен', false));
byId('refresh').addEventListener('click', () => { void refreshStatus(); refreshScreen(); });
void refreshStatus();
refreshScreen();
setInterval(() => { if (!document.hidden) void refreshStatus(); }, 3000);
setInterval(() => { if (!document.hidden) refreshScreen(); }, 1800);
