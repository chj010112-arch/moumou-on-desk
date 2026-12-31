'use strict';

const path = require('node:path');
const { app, BrowserWindow, globalShortcut, screen, session } = require('electron');
const {
  normalizeSiteUrl,
  extractLatestProactiveSummary,
} = require('../shared/aistore-stream');

const AISTORE_PARTITION = 'persist:moumou-aistore';
const SESSION_KEY_CHAT = 'aistore:chat';

/**
 * 注入到关联工作台页面主世界的极轻只读 fetch 旁路观察脚本：
 * - 仅观察同源 POST /api/chat 的 SSE 生命周期类型（绝不修改请求、不读取聊天内容、不外发隐私）
 * - 通过 window.postMessage -> preload-aistore.js 驱动桌宠同步切换 思考/放大镜/捧书/写字/举手/庆祝
 */
const CHAT_OBSERVER_SCRIPT = `
(() => {
  if (window.__moumouFetchHooked) return;
  window.__moumouFetchHooked = true;
  const origFetch = window.fetch.bind(window);
  const emit = (state, toolName = '') => {
    try { window.postMessage({ __moumouBridge: 'chat-phase', state, toolName }, '*'); } catch {}
  };
  const READING = new Set(['read_knowledge_doc']);
  const SEARCHING = new Set(['query_store_db', 'query_product_catalog', 'web_search', 'search_customers']);
  const DELIVERABLE = new Set(['export_excel', 'present_ui_card']);

  window.fetch = async function(...args) {
    const input = args[0];
    const init = args[1] || {};
    const urlStr = typeof input === 'string' ? input : (input && input.url) || '';
    const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    const isChatPost = method === 'POST' && /(^|\\/)api\\/chat(\\?|$)/.test(urlStr);

    if (!isChatPost) {
      return origFetch(...args);
    }

    emit('thinking');
    let res;
    try {
      res = await origFetch(...args);
    } catch (err) {
      emit('error');
      throw err;
    }

    if (!res.ok) {
      emit('error');
      return res;
    }

    try {
      const cloned = res.clone();
      if (cloned.body && cloned.body.getReader) {
        (async () => {
          const reader = cloned.body.getReader();
          const decoder = new TextDecoder();
          let buf = '';
          let sawDeliverable = false;
          let sawError = false;
          let awaitingApproval = false;
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              buf += decoder.decode(value, { stream: true });
              const lines = buf.split(/\\r?\\n/);
              buf = lines.pop() || '';
              for (const line of lines) {
                if (!line.startsWith('data:')) continue;
                const payload = line.slice(5).trim();
                if (!payload || payload === '[DONE]') continue;
                try {
                  const obj = JSON.parse(payload);
                  const t = String(obj.type || '');
                  if (t === 'error') {
                    sawError = true;
                    emit('error');
                  } else if (t === 'tool-approval-request') {
                    awaitingApproval = true;
                    emit('waiting', String(obj.toolName || ''));
                  } else if (t === 'tool-input-start' || t === 'tool-input-available') {
                    const tn = String(obj.toolName || '');
                    if (DELIVERABLE.has(tn)) sawDeliverable = true;
                    if (READING.has(tn)) emit('reading', tn);
                    else if (SEARCHING.has(tn)) emit('searching', tn);
                    else emit('working', tn);
                  } else if (t === 'text-delta' || t === 'text-start') {
                    emit('working');
                  } else if (t === 'reasoning-delta' || t === 'reasoning-start') {
                    emit('thinking');
                  }
                } catch {}
              }
            }
            if (!sawError && !awaitingApproval) {
              emit(sawDeliverable ? 'celebrate' : 'done');
            }
          } catch {}
        })();
      }
    } catch {}

    return res;
  };
})();
`;

function createAistoreConnector({ engine, assetsDir, getConfig, onStatusChange }) {
  let workspaceWin = null;
  let pollTimer = null;
  let registeredHotkey = '';
  let lastUnreadVersion = null;
  let status = {
    configured: false,
    connected: false,
    authenticated: false,
    actorName: '',
    storeName: '',
    unreadCount: 0,
    lastCheckAt: 0,
    lastError: '',
  };

  function getPartitionSession() {
    return session.fromPartition(AISTORE_PARTITION);
  }

  function updateStatus(patch) {
    status = { ...status, ...patch };
    if (typeof onStatusChange === 'function') onStatusChange(status);
  }

  /**
   * 携带独立持久化会话分区 Cookie 向关联站点发起请求（完全走站点原生鉴权）。
   */
  async function fetchWithPartition(url, timeoutMs = 6000) {
    const ses = getPartitionSession();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await ses.fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      return res;
    } finally {
      clearTimeout(timer);
    }
  }

  async function testAndCheckSession(overrideUrl) {
    const cfg = getConfig();
    const baseUrl = normalizeSiteUrl(overrideUrl !== undefined ? overrideUrl : cfg.baseUrl);
    if (!baseUrl) {
      updateStatus({
        configured: false,
        connected: false,
        authenticated: false,
        actorName: '',
        storeName: '',
        unreadCount: 0,
        lastCheckAt: Date.now(),
        lastError: '',
      });
      return { ok: false, error: '尚未填写关联站点网址', status };
    }

    try {
      const healthRes = await fetchWithPartition(`${baseUrl}/api/health`, 5000);
      if (!healthRes.ok) {
        updateStatus({
          configured: true,
          connected: false,
          authenticated: false,
          lastCheckAt: Date.now(),
          lastError: `站点响应异常 (HTTP ${healthRes.status})`,
        });
        return { ok: false, error: status.lastError, status };
      }

      const sessionRes = await fetchWithPartition(`${baseUrl}/api/session`, 5000);
      if (sessionRes.status === 401 || sessionRes.status === 403) {
        updateStatus({
          configured: true,
          connected: true,
          authenticated: false,
          actorName: '',
          storeName: '',
          unreadCount: 0,
          lastCheckAt: Date.now(),
          lastError: '站点已连通，请在悬浮工作台中登录账号',
        });
        return { ok: true, authenticated: false, status };
      }

      if (sessionRes.ok) {
        const data = await sessionRes.json().catch(() => ({}));
        const actor = data?.actor || data?.currentActor || data;
        updateStatus({
          configured: true,
          connected: true,
          authenticated: Boolean(actor?.employeeId || actor?.name || data?.authenticated),
          actorName: String(actor?.name || actor?.displayName || ''),
          storeName: String(actor?.storeName || ''),
          lastCheckAt: Date.now(),
          lastError: '',
        });
        return { ok: true, authenticated: status.authenticated, status };
      }

      updateStatus({
        configured: true,
        connected: true,
        authenticated: false,
        lastCheckAt: Date.now(),
        lastError: `会话检测返回 HTTP ${sessionRes.status}`,
      });
      return { ok: true, authenticated: false, status };
    } catch (err) {
      updateStatus({
        configured: true,
        connected: false,
        authenticated: false,
        lastCheckAt: Date.now(),
        lastError: err?.name === 'AbortError' ? '连接超时，请检查网址与网络' : String(err?.message || err),
      });
      return { ok: false, error: status.lastError, status };
    }
  }

  async function pollUnreadOnce() {
    const cfg = getConfig();
    if (!cfg.enabled || !cfg.baseUrl || !cfg.pollUnread) return;
    const baseUrl = normalizeSiteUrl(cfg.baseUrl);
    if (!baseUrl) return;

    try {
      const res = await fetchWithPartition(`${baseUrl}/api/main/unread`, 5500);
      if (res.status === 401 || res.status === 403) {
        if (status.authenticated) {
          updateStatus({ connected: true, authenticated: false, unreadCount: 0, lastCheckAt: Date.now() });
        }
        return;
      }
      if (!res.ok) return;

      const data = await res.json();
      const unreadCount = Number(data?.unreadCount) || 0;
      const version = String(data?.version || '');

      const isFirstSnapshot = lastUnreadVersion === null;
      const versionChanged = !isFirstSnapshot && version && version !== lastUnreadVersion;
      lastUnreadVersion = version;

      updateStatus({
        configured: true,
        connected: true,
        authenticated: true,
        unreadCount,
        lastCheckAt: Date.now(),
        lastError: '',
      });

      // 新主动简报/跟进提醒到达（或首次检测到未读且用户刚连接成功）：触发哞哞捧简报卡 + 气泡！
      if (unreadCount > 0 && (versionChanged || isFirstSnapshot)) {
        let summaryText = `你有 ${unreadCount} 条未读主动简报/跟进提醒，点击气泡立即查看～`;
        try {
          const threadRes = await fetchWithPartition(`${baseUrl}/api/main/thread`, 5500);
          if (threadRes.ok) {
            const threadJson = await threadRes.json();
            const extracted = extractLatestProactiveSummary(threadJson);
            if (extracted?.summary) {
              summaryText = extracted.summary;
            }
          }
        } catch {
          // 摘要拉取失败时保留计数提醒
        }

        engine.reportSessionState({
          source: 'aistore',
          sessionId: 'proactive',
          state: 'brief',
          title: `${cfg.siteName || '门店 AI 助手'} · 新简报 (${unreadCount})`,
          message: summaryText,
          autoRevertMs: 9000,
        });
        engine.pushBubble({
          title: `${cfg.siteName || '门店 AI 助手'} · 未读 (${unreadCount})`,
          text: summaryText,
          tone: 'brand',
          durationMs: 9000,
          action: 'open-aistore',
          sound: 'notify',
        });
      }
    } catch {
      // 网络波动静默重试，不打扰桌面体验
    }
  }

  function handleChatPhase({ state, toolName }) {
    const cfg = getConfig();
    const title = cfg.siteName || '门店 AI 助手';
    if (state === 'done' || state === 'celebrate') {
      engine.reportSessionState({
        source: 'aistore',
        sessionId: 'chat',
        state,
        title,
        toolName,
        autoRevertMs: 4200,
      });
      return;
    }
    engine.reportSessionState({
      source: 'aistore',
      sessionId: 'chat',
      state,
      title,
      toolName,
    });
  }

  function openWorkspaceWindow(anchorBounds) {
    const cfg = getConfig();
    const baseUrl = normalizeSiteUrl(cfg.baseUrl);
    if (!baseUrl) {
      return { ok: false, error: '请先在控制台配置关联站点网址' };
    }

    if (process.platform === 'darwin') {
      app.focus({ steal: true });
    }

    if (workspaceWin && !workspaceWin.isDestroyed()) {
      const loadedUrl = workspaceWin.webContents.getURL() || '';
      if (!loadedUrl.startsWith(baseUrl)) {
        workspaceWin.loadURL(baseUrl);
      }
      if (workspaceWin.isMinimized()) workspaceWin.restore();
      workspaceWin.show();
      workspaceWin.focus();
      return { ok: true };
    }

    const wa = anchorBounds
      ? screen.getDisplayNearestPoint({ x: Math.round(anchorBounds.x), y: Math.round(anchorBounds.y) }).workArea
      : screen.getPrimaryDisplay().workArea;

    const width = Math.min(460, Math.round(wa.width * 0.42));
    const height = Math.min(760, Math.round(wa.height * 0.86));
    const x = Math.max(wa.x + 12, wa.x + wa.width - width - 24);
    const y = Math.max(wa.y + 12, wa.y + wa.height - height - 24);

    workspaceWin = new BrowserWindow({
      x,
      y,
      width,
      height,
      minWidth: 380,
      minHeight: 540,
      title: `${cfg.siteName || '门店 AI 助手'} · 哞哞伴侣窗`,
      icon: path.join(assetsDir, 'icons', 'icon.png'),
      autoHideMenuBar: true,
      backgroundColor: '#ffffff',
      webPreferences: {
        partition: AISTORE_PARTITION,
        preload: path.join(__dirname, 'preload-aistore.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });

    const injectObserver = () => {
      if (!workspaceWin || workspaceWin.isDestroyed()) return;
      const currentUrl = workspaceWin.webContents.getURL() || '';
      if (!currentUrl.startsWith(baseUrl)) return;
      workspaceWin.webContents.executeJavaScript(CHAT_OBSERVER_SCRIPT).catch(() => {});
    };

    workspaceWin.webContents.on('did-finish-load', () => {
      injectObserver();
      testAndCheckSession().then((res) => {
        if (res.authenticated) pollUnreadOnce();
      });
    });

    workspaceWin.webContents.on('did-navigate-in-page', () => {
      injectObserver();
    });

    workspaceWin.on('closed', () => {
      workspaceWin = null;
      engine.removeSession(SESSION_KEY_CHAT);
    });

    workspaceWin.loadURL(baseUrl);
    return { ok: true };
  }

  function toggleWorkspaceWindow(anchorBounds) {
    if (workspaceWin && !workspaceWin.isDestroyed() && workspaceWin.isVisible()) {
      workspaceWin.hide();
      return { ok: true, visible: false };
    }
    const res = openWorkspaceWindow(anchorBounds);
    return { ...res, visible: Boolean(res.ok) };
  }

  async function logoutSession() {
    const ses = getPartitionSession();
    await ses.clearStorageData({ storages: ['cookies', 'localstorage'] });
    lastUnreadVersion = null;
    if (workspaceWin && !workspaceWin.isDestroyed()) {
      workspaceWin.close();
      workspaceWin = null;
    }
    engine.removeSession('aistore:proactive');
    engine.removeSession(SESSION_KEY_CHAT);
    updateStatus({
      authenticated: false,
      actorName: '',
      storeName: '',
      unreadCount: 0,
      lastError: '已清除本机关联站点登录态',
    });
    return { ok: true, status };
  }

  function syncHotkey(hotkeyStr, onTrigger) {
    if (registeredHotkey) {
      try {
        globalShortcut.unregister(registeredHotkey);
      } catch {
        // ignore
      }
      registeredHotkey = '';
    }
    const cfg = getConfig();
    if (!cfg.enabled || !cfg.baseUrl || !hotkeyStr) return;
    try {
      const ok = globalShortcut.register(hotkeyStr, () => onTrigger());
      if (ok) registeredHotkey = hotkeyStr;
    } catch {
      // ignore invalid shortcut string
    }
  }

  function applyConfig(onHotkeyTrigger) {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    const cfg = getConfig();
    syncHotkey(cfg.hotkey, onHotkeyTrigger);

    if (!cfg.enabled || !cfg.baseUrl) {
      lastUnreadVersion = null;
      updateStatus({
        configured: false,
        connected: false,
        authenticated: false,
        actorName: '',
        storeName: '',
        unreadCount: 0,
        lastError: '',
      });
      return;
    }

    testAndCheckSession().then((res) => {
      if (res.authenticated && cfg.pollUnread) {
        pollUnreadOnce();
      }
    });

    if (cfg.pollUnread) {
      const intervalMs = Math.max(10, Number(cfg.pollIntervalSec) || 30) * 1000;
      pollTimer = setInterval(() => {
        pollUnreadOnce();
      }, intervalMs);
    }
  }

  function dispose() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (registeredHotkey) {
      try {
        globalShortcut.unregister(registeredHotkey);
      } catch {
        // ignore
      }
      registeredHotkey = '';
    }
    if (workspaceWin && !workspaceWin.isDestroyed()) {
      workspaceWin.close();
      workspaceWin = null;
    }
  }

  return {
    getStatus: () => status,
    testAndCheckSession,
    pollUnreadOnce,
    handleChatPhase,
    openWorkspaceWindow,
    toggleWorkspaceWindow,
    logoutSession,
    applyConfig,
    dispose,
  };
}

module.exports = {
  AISTORE_PARTITION,
  createAistoreConnector,
};
