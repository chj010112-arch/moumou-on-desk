const petStatusEl = document.getElementById('pet-status');
const siteStatusEl = document.getElementById('site-status');
const siteOriginEl = document.getElementById('site-origin');
const btnToggleSite = document.getElementById('btn-toggle-site');
const btnPing = document.getElementById('btn-ping');
const feedbackEl = document.getElementById('feedback');

let currentOrigin = '';
let isLocal = false;
let allowedOrigins = [];

function isLocalOrigin(origin) {
  return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin || '');
}

function renderSiteState() {
  siteOriginEl.textContent = currentOrigin || '非网页标签页';
  if (!currentOrigin || !/^https?:\/\//i.test(currentOrigin)) {
    siteStatusEl.textContent = '不可用';
    siteStatusEl.className = 'pill pill-off';
    btnToggleSite.disabled = true;
    return;
  }
  if (isLocal) {
    siteStatusEl.textContent = '默认已开启';
    siteStatusEl.className = 'pill pill-ok';
    btnToggleSite.textContent = '本地地址默认自动联动';
    btnToggleSite.disabled = true;
    return;
  }
  const enabled = allowedOrigins.includes(currentOrigin);
  siteStatusEl.textContent = enabled ? '已开启' : '未开启';
  siteStatusEl.className = enabled ? 'pill pill-ok' : 'pill pill-off';
  btnToggleSite.disabled = false;
  btnToggleSite.textContent = enabled ? '关闭当前网站联动' : '为当前网站开启联动';
}

chrome.runtime.sendMessage({ type: 'popup-status' }, (res) => {
  if (res && res.connected) {
    petStatusEl.textContent = `已连接 (:${res.port})`;
    petStatusEl.className = 'pill pill-ok';
  } else {
    petStatusEl.textContent = '未运行';
    petStatusEl.className = 'pill pill-off';
  }
});

chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
  const url = tabs?.[0]?.url || '';
  try {
    const u = new URL(url);
    currentOrigin = u.origin;
    isLocal = isLocalOrigin(currentOrigin);
  } catch {
    currentOrigin = '';
  }
  chrome.storage.local.get(['allowedOrigins'], (res) => {
    allowedOrigins = Array.isArray(res.allowedOrigins) ? res.allowedOrigins : [];
    renderSiteState();
  });
});

btnToggleSite.addEventListener('click', () => {
  if (!currentOrigin || isLocal) return;
  const idx = allowedOrigins.indexOf(currentOrigin);
  if (idx >= 0) allowedOrigins.splice(idx, 1);
  else allowedOrigins.push(currentOrigin);
  chrome.storage.local.set({ allowedOrigins }, () => {
    renderSiteState();
    feedbackEl.textContent =
      idx >= 0 ? '已关闭当前网站联动。' : '已开启！刷新当前网页后发起聊天，桌面哞哞就会实时联动。';
  });
});

btnPing.addEventListener('click', () => {
  feedbackEl.textContent = '正在向桌面哞哞发送测试…';
  chrome.runtime.sendMessage({ type: 'popup-ping' }, (res) => {
    feedbackEl.textContent =
      res && res.ok
        ? `测试成功（端口 ${res.port}），看看桌面上的哞哞！`
        : `未连上桌宠：${res?.error || '请确认哞哞桌宠正在运行'}`;
  });
});
