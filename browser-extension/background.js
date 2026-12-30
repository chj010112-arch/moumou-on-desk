const PORTS = [24560, 24561, 24562, 24563, 24564, 24565, 24566, 24567, 24568, 24569];
let cachedPort = 24560;

async function probePort(port) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 600);
    const res = await fetch(`http://127.0.0.1:${port}/health`, {
      headers: { 'X-MouMou-Extension': '1' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json();
    if (data && data.app === 'moumou-on-desk') {
      cachedPort = port;
      return { port, health: data };
    }
  } catch {
    // ignore
  }
  return null;
}

async function discoverDesktopPet() {
  const first = await probePort(cachedPort);
  if (first) return first;
  for (const port of PORTS) {
    if (port === cachedPort) continue;
    const hit = await probePort(port);
    if (hit) return hit;
  }
  return null;
}

async function postToPet(route, payload) {
  const found = await discoverDesktopPet();
  if (!found) return { ok: false, error: '未检测到本地哞哞桌宠运行' };
  try {
    const res = await fetch(`http://127.0.0.1:${found.port}${route}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-MouMou-Extension': '1',
      },
      body: JSON.stringify(payload),
    });
    return { ok: res.ok, port: found.port, status: res.status };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;

  if (msg.type === 'chat-phase') {
    const tabId = sender.tab?.id || 'web';
    const isTerminal = msg.state === 'done' || msg.state === 'celebrate';
    postToPet('/state', {
      source: 'browser-ext',
      sessionId: `tab-${tabId}`,
      state: msg.state,
      title: msg.title || '浏览器对话',
      toolName: msg.toolName || '',
      autoRevertMs: isTerminal ? 4200 : undefined,
    });
    return false;
  }

  if (msg.type === 'popup-status') {
    discoverDesktopPet().then((found) => {
      sendResponse({ connected: Boolean(found), port: found?.port || null, health: found?.health || null });
    });
    return true;
  }

  if (msg.type === 'popup-ping') {
    postToPet('/state', {
      source: 'browser-ext',
      sessionId: 'popup-ping',
      state: 'celebrate',
      title: '浏览器伴侣已联动',
      message: '太棒啦！现在在 Chrome / Edge 网页里聊 AI，我都会实时同步动起来哦～',
      autoRevertMs: 4200,
    }).then((res) => sendResponse(res));
    return true;
  }

  return false;
});
