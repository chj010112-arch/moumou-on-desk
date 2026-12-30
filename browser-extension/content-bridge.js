(() => {
  const VALID_STATES = new Set([
    'idle',
    'thinking',
    'reading',
    'searching',
    'working',
    'waiting',
    'done',
    'celebrate',
    'error',
  ]);

  function isLocalOrigin(origin) {
    return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin || '');
  }

  let allowedOrigins = new Set();

  function refreshAllowedOrigins() {
    chrome.storage.local.get(['allowedOrigins'], (res) => {
      const list = Array.isArray(res.allowedOrigins) ? res.allowedOrigins : [];
      allowedOrigins = new Set(list);
    });
  }

  refreshAllowedOrigins();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.allowedOrigins) {
      const list = Array.isArray(changes.allowedOrigins.newValue) ? changes.allowedOrigins.newValue : [];
      allowedOrigins = new Set(list);
    }
  });

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.__moumouExtBridge !== 'chat-phase') return;
    if (!VALID_STATES.has(data.state)) return;

    const origin = window.location.origin;
    // 默认放行本地 127.0.0.1 / localhost；线上站点需用户在扩展弹窗点击开启
    if (!isLocalOrigin(origin) && !allowedOrigins.has(origin)) {
      return;
    }

    chrome.runtime.sendMessage({
      type: 'chat-phase',
      state: data.state,
      toolName: typeof data.toolName === 'string' ? data.toolName.slice(0, 64) : '',
      origin,
      title: typeof data.title === 'string' ? data.title.slice(0, 64) : origin,
    });
  });
})();
