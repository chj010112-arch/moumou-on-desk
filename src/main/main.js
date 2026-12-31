'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  dialog,
  ipcMain,
  nativeImage,
  screen,
} = require('electron');
const pkg = require('../../package.json');
const {
  getPetWindowMetrics,
  clampPetWindowToWorkArea,
  getDefaultPetPosition,
  detectEdgeSnap,
  computeMiniModePosition,
} = require('../shared/geometry');
const { STATES } = require('../shared/states');
const { loadPrefs, savePrefs } = require('./prefs');
const { PetStateEngine } = require('./state-engine');
const { createLocalStateServer } = require('./http-server');
const { createAistoreConnector } = require('./aistore-connector');
const {
  getAllAgentIntegrationsStatus,
  installAgentIntegration,
  uninstallAgentIntegration,
} = require('./agent-integrations');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

const ASSETS_DIR = path.join(__dirname, '..', '..', 'assets');
const RENDERER_DIR = path.join(__dirname, '..', 'renderer');

let prefs = loadPrefs();
let engine = null;
let httpServer = null;
let aistoreConnector = null;
let petWindow = null;
let panelWindow = null;
let tray = null;
let petHidden = false;
let miniHovered = false;
let miniSlideTimer = null;
let dragState = null; // { offsetX, offsetY, startCursorX, startCursorY, moved }
let lastCursorPos = null;
let tickInterval = null;
let cursorInterval = null;
let isQuitting = false;

function getWorkAreaForPoint(x, y) {
  try {
    const display = screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) });
    return display.workArea;
  } catch {
    return screen.getPrimaryDisplay().workArea;
  }
}

function getCurrentWorkArea() {
  if (petWindow && !petWindow.isDestroyed()) {
    const b = petWindow.getBounds();
    return getWorkAreaForPoint(b.x + b.width / 2, b.y + b.height / 2);
  }
  if (prefs.position) {
    return getWorkAreaForPoint(prefs.position.x, prefs.position.y);
  }
  return screen.getPrimaryDisplay().workArea;
}

function isMiniPeeked() {
  if (!prefs.miniMode) return false;
  if (miniHovered) return true;
  if (!engine) return false;
  const snap = engine.getDisplaySnapshot();
  if (snap.dnd) return false;
  return Boolean(snap.bubble) || ['waiting', 'brief', 'done', 'celebrate', 'error'].includes(snap.state);
}

const DEFAULT_GLB_PATH = path.join(ASSETS_DIR, 'models', 'moumou.glb');
const ANIMATIONS_DIR = path.join(ASSETS_DIR, 'animations');

function scanAvailableAnimations() {
  const map = {};
  try {
    if (!fs.existsSync(ANIMATIONS_DIR)) return map;
    for (const fn of fs.readdirSync(ANIMATIONS_DIR)) {
      const lower = fn.toLowerCase();
      if (lower.endsWith('.webp') || lower.endsWith('.apng') || lower.endsWith('.gif')) {
        const stem = fn.replace(/\.[^.]+$/, '');
        // 优先 webp > apng > gif
        if (!map[stem] || lower.endsWith('.webp')) {
          map[stem] = fn;
        }
      }
    }
  } catch {
    // ignore scan errors
  }
  return map;
}

function buildPayload() {
  const metrics = getPetWindowMetrics(prefs.petSize);
  const snapshot = engine ? engine.getDisplaySnapshot() : null;
  const activeGlbPath = prefs.customGlbPath || DEFAULT_GLB_PATH;
  return {
    prefs,
    customGlbUrl: pathToFileURL(activeGlbPath).href,
    availableAnimations: scanAvailableAnimations(),
    aistoreStatus: aistoreConnector ? aistoreConnector.getStatus() : null,
    agentIntegrations: getAllAgentIntegrationsStatus(),
    metrics,
    snapshot,
    miniPeeked: isMiniPeeked(),
    petHidden,
    httpPort: httpServer ? httpServer.getPort() : null,
    runtimePath: httpServer ? httpServer.getRuntimePath() : null,
    statesCatalog: STATES,
  };
}

function broadcastUpdate() {
  const payload = buildPayload();
  if (petWindow && !petWindow.isDestroyed()) {
    petWindow.webContents.send('pet:update', payload);
  }
  if (panelWindow && !panelWindow.isDestroyed()) {
    panelWindow.webContents.send('panel:update', payload);
  }
  syncMiniWindowSlide();
  rebuildTrayMenu();
}

function persistPrefs(patch) {
  const nextRaw = {
    ...prefs,
    ...patch,
    ...(patch.aistore ? { aistore: { ...prefs.aistore, ...patch.aistore } } : {}),
  };
  prefs = savePrefs(nextRaw);
  if (engine) {
    engine.setSleepTimeoutSec(prefs.sleepTimeoutSec);
    if (typeof patch.dnd === 'boolean') {
      engine.setDnd(patch.dnd);
    }
  }
  if (aistoreConnector && patch.aistore) {
    aistoreConnector.applyConfig(() => toggleAistoreWorkspace());
  }
  applyPetWindowPrefs();
  broadcastUpdate();
  return prefs;
}

function openAistoreWorkspace() {
  if (!aistoreConnector) return { ok: false, error: '连接器尚未就绪' };
  const bounds = petWindow && !petWindow.isDestroyed() ? petWindow.getBounds() : null;
  return aistoreConnector.openWorkspaceWindow(bounds);
}

function toggleAistoreWorkspace() {
  if (!aistoreConnector) return { ok: false, error: '连接器尚未就绪' };
  const bounds = petWindow && !petWindow.isDestroyed() ? petWindow.getBounds() : null;
  return aistoreConnector.toggleWorkspaceWindow(bounds);
}

function animatePetBoundsTo(targetX, targetY, durationMs = 150) {
  if (!petWindow || petWindow.isDestroyed()) return;
  if (miniSlideTimer) {
    clearInterval(miniSlideTimer);
    miniSlideTimer = null;
  }
  const metrics = getPetWindowMetrics(prefs.petSize);
  const start = petWindow.getBounds();
  const dx = targetX - start.x;
  const dy = targetY - start.y;
  if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) {
    petWindow.setBounds({
      x: Math.round(targetX),
      y: Math.round(targetY),
      width: metrics.windowWidth,
      height: metrics.windowHeight,
    });
    return;
  }
  const startedAt = Date.now();
  miniSlideTimer = setInterval(() => {
    if (!petWindow || petWindow.isDestroyed() || dragState) {
      clearInterval(miniSlideTimer);
      miniSlideTimer = null;
      return;
    }
    const t = Math.min(1, (Date.now() - startedAt) / durationMs);
    const eased = 1 - Math.pow(1 - t, 3);
    petWindow.setBounds({
      x: Math.round(start.x + dx * eased),
      y: Math.round(start.y + dy * eased),
      width: metrics.windowWidth,
      height: metrics.windowHeight,
    });
    if (t >= 1) {
      clearInterval(miniSlideTimer);
      miniSlideTimer = null;
    }
  }, 16);
}

function syncMiniWindowSlide() {
  if (!petWindow || petWindow.isDestroyed() || dragState || !prefs.miniMode) return;
  const metrics = getPetWindowMetrics(prefs.petSize);
  const bounds = petWindow.getBounds();
  const wa = getWorkAreaForPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  const target = computeMiniModePosition(bounds.y, prefs.miniEdge, isMiniPeeked(), metrics, wa);
  animatePetBoundsTo(target.x, target.y, 160);
}

function getAlwaysOnTopLevel() {
  return process.platform === 'darwin' ? 'floating' : 'screen-saver';
}

function installMacApplicationMenu() {
  if (process.platform !== 'darwin') return;
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: app.name || '哞哞桌宠',
        submenu: [
          { label: '打开哞哞控制台', click: () => openControlPanel() },
          { type: 'separator' },
          { role: 'hide', label: '隐藏' },
          { role: 'hideOthers', label: '隐藏其他' },
          { type: 'separator' },
          {
            label: '退出哞哞桌宠',
            accelerator: 'Command+Q',
            click: () => {
              isQuitting = true;
              app.quit();
            },
          },
        ],
      },
      {
        label: '编辑',
        submenu: [
          { role: 'undo', label: '撤销' },
          { role: 'redo', label: '重做' },
          { type: 'separator' },
          { role: 'cut', label: '剪切' },
          { role: 'copy', label: '拷贝' },
          { role: 'paste', label: '粘贴' },
          { role: 'selectAll', label: '全选' },
        ],
      },
      {
        label: '窗口',
        submenu: [{ role: 'close', label: '关闭窗口' }],
      },
    ])
  );
}

function applyPetWindowPrefs() {
  if (!petWindow || petWindow.isDestroyed()) return;
  const metrics = getPetWindowMetrics(prefs.petSize);
  const current = petWindow.getBounds();
  const wa = getCurrentWorkArea();

  let target;
  if (prefs.miniMode) {
    const baseY = prefs.position ? prefs.position.y : current.y;
    target = computeMiniModePosition(baseY, prefs.miniEdge, isMiniPeeked(), metrics, wa);
  } else {
    const rawPos = prefs.position || { x: current.x, y: current.y };
    target = clampPetWindowToWorkArea(rawPos, metrics, wa);
  }

  petWindow.setBounds({
    x: target.x,
    y: target.y,
    width: metrics.windowWidth,
    height: metrics.windowHeight,
  });
  petWindow.setAlwaysOnTop(prefs.alwaysOnTop, prefs.alwaysOnTop ? getAlwaysOnTopLevel() : 'normal');
}

function setPetVisibility(visible) {
  petHidden = !visible;
  if (petWindow && !petWindow.isDestroyed()) {
    if (visible) {
      petWindow.showInactive();
    } else {
      petWindow.hide();
    }
  }
  broadcastUpdate();
}

function enterMiniMode(edge) {
  const targetEdge = edge === 'left' ? 'left' : 'right';
  const currentBounds = petWindow && !petWindow.isDestroyed() ? petWindow.getBounds() : null;
  const wa = getCurrentWorkArea();
  const metrics = getPetWindowMetrics(prefs.petSize);
  const y = currentBounds ? currentBounds.y : getDefaultPetPosition(metrics, wa).y;
  miniHovered = false;
  prefs = savePrefs({
    ...prefs,
    miniMode: true,
    miniEdge: targetEdge,
    position: { x: currentBounds ? currentBounds.x : wa.x, y },
  });
  const target = computeMiniModePosition(y, targetEdge, isMiniPeeked(), metrics, wa);
  animatePetBoundsTo(target.x, target.y, 180);
  broadcastUpdate();
}

function exitMiniMode() {
  if (!prefs.miniMode) return;
  const metrics = getPetWindowMetrics(prefs.petSize);
  const wa = getCurrentWorkArea();
  const currentBounds = petWindow && !petWindow.isDestroyed() ? petWindow.getBounds() : null;
  const y = currentBounds ? currentBounds.y : getDefaultPetPosition(metrics, wa).y;
  const petScreenLeft =
    prefs.miniEdge === 'left'
      ? wa.x + 36
      : wa.x + wa.width - metrics.petSize - 36;
  const pos = clampPetWindowToWorkArea(
    { x: petScreenLeft - metrics.petLeft, y },
    metrics,
    wa
  );
  miniHovered = false;
  prefs = savePrefs({ ...prefs, miniMode: false, position: pos });
  animatePetBoundsTo(pos.x, pos.y, 180);
  broadcastUpdate();
}

function resetPetPosition() {
  const metrics = getPetWindowMetrics(prefs.petSize);
  const wa = screen.getPrimaryDisplay().workArea;
  const pos = getDefaultPetPosition(metrics, wa);
  miniHovered = false;
  petHidden = false;
  prefs = savePrefs({ ...prefs, miniMode: false, position: pos });
  if (petWindow && !petWindow.isDestroyed()) {
    petWindow.showInactive();
    animatePetBoundsTo(pos.x, pos.y, 180);
  }
  broadcastUpdate();
}

function createPetWindow() {
  const metrics = getPetWindowMetrics(prefs.petSize);
  const wa = prefs.position
    ? getWorkAreaForPoint(prefs.position.x, prefs.position.y)
    : screen.getPrimaryDisplay().workArea;

  const initialPos = prefs.miniMode
    ? computeMiniModePosition(
        prefs.position ? prefs.position.y : getDefaultPetPosition(metrics, wa).y,
        prefs.miniEdge,
        false,
        metrics,
        wa
      )
    : prefs.position
      ? clampPetWindowToWorkArea(prefs.position, metrics, wa)
      : getDefaultPetPosition(metrics, wa);

  petWindow = new BrowserWindow({
    x: initialPos.x,
    y: initialPos.y,
    width: metrics.windowWidth,
    height: metrics.windowHeight,
    show: false,
    transparent: true,
    frame: false,
    thickFrame: false,
    roundedCorners: false,
    hasShadow: false,
    autoHideMenuBar: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: prefs.alwaysOnTop,
    backgroundColor: '#00000000',
    ...(process.platform === 'win32' ? { backgroundMaterial: 'none' } : {}),
    ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload-pet.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });

  if (process.platform !== 'darwin') {
    petWindow.removeMenu();
    petWindow.setMenuBarVisibility(false);
  }
  petWindow.setBackgroundColor('#00000000');

  if (prefs.alwaysOnTop) {
    petWindow.setAlwaysOnTop(true, getAlwaysOnTopLevel());
  }
  if (process.platform === 'darwin' || process.platform === 'linux') {
    petWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  }
  forcePetClickThrough(true);

  if (process.platform === 'win32') {
    // 防止 Windows 11 DWM 在失焦/获焦时向无边框透明窗顶部重绘白色非客户区残影
    const clearDwmArtifact = () => {
      if (!petWindow || petWindow.isDestroyed()) return;
      petWindow.setBackgroundColor('#00000000');
      petWindow.webContents.invalidate();
    };
    petWindow.on('blur', clearDwmArtifact);
    petWindow.on('focus', clearDwmArtifact);
  }

  petWindow.once('ready-to-show', () => {
    if (!petWindow || petWindow.isDestroyed() || petHidden) return;
    petWindow.showInactive();
  });

  petWindow.webContents.on('did-fail-load', (_event, code, desc) => {
    console.error('[moumou-on-desk] pet window failed to load:', code, desc);
  });

  petWindow.loadFile(path.join(RENDERER_DIR, 'pet.html'));

  petWindow.webContents.on('did-finish-load', () => {
    broadcastUpdate();
    if (!petHidden && petWindow && !petWindow.isDestroyed() && !petWindow.isVisible()) {
      petWindow.showInactive();
    }
  });

  petWindow.on('closed', () => {
    petWindow = null;
  });
}

function openControlPanel() {
  if (process.platform === 'darwin') {
    app.focus({ steal: true });
  }
  if (panelWindow && !panelWindow.isDestroyed()) {
    panelWindow.show();
    panelWindow.focus();
    broadcastUpdate();
    return;
  }

  panelWindow = new BrowserWindow({
    width: 820,
    height: 640,
    minWidth: 680,
    minHeight: 520,
    title: '哞哞桌宠 · 控制台',
    icon: path.join(ASSETS_DIR, 'icons', 'icon.png'),
    autoHideMenuBar: true,
    backgroundColor: '#f6f8fb',
    webPreferences: {
      preload: path.join(__dirname, 'preload-panel.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  panelWindow.loadFile(path.join(RENDERER_DIR, 'panel.html'));

  panelWindow.webContents.on('did-finish-load', () => {
    broadcastUpdate();
  });

  panelWindow.on('closed', () => {
    panelWindow = null;
  });
}

function buildMenuTemplate() {
  const snap = engine ? engine.getDisplaySnapshot() : null;
  const dndActive = snap ? snap.dnd : prefs.dnd;
  const httpPort = httpServer ? httpServer.getPort() : null;

  return [
    {
      label: `哞哞桌宠${httpPort ? ` (:${httpPort})` : ''}`,
      enabled: false,
    },
    { type: 'separator' },
    {
      label: '打开哞哞控制台…',
      click: () => openControlPanel(),
    },
    ...(prefs.aistore?.enabled && prefs.aistore?.baseUrl
      ? [
          {
            label: `打开 ${prefs.aistore.siteName || '关联 AI 工作台'}（${prefs.aistore.hotkey || 'Alt+M'}）`,
            click: () => openAistoreWorkspace(),
          },
        ]
      : []),
    {
      label: petHidden ? '显示哞哞' : '暂时隐藏哞哞',
      click: () => setPetVisibility(petHidden),
    },
    {
      label: prefs.miniMode ? '退出贴边极简模式' : '切换贴边极简模式',
      click: () => {
        if (prefs.miniMode) exitMiniMode();
        else enterMiniMode(prefs.miniEdge);
      },
    },
    { type: 'separator' },
    {
      label: '快速切状态',
      submenu: [
        { label: '待机陪伴', click: () => engine.setManualPreviewState('idle') },
        { label: '认真思考', click: () => engine.setManualPreviewState('thinking', '我在认真思考这个问题…') },
        { label: '翻书查资料', click: () => engine.setManualPreviewState('reading', '正在翻阅门店知识库…') },
        { label: '举放大镜检索', click: () => engine.setManualPreviewState('searching', '正在核对数据与商品信息…') },
        { label: '拿笔忙碌回复', click: () => engine.setManualPreviewState('working', '正在奋笔疾书整理方案…') },
        { label: '等你确认', click: () => engine.setManualPreviewState('waiting', '有一步需要你确认一下哦～') },
        { label: '有新简报', click: () => engine.setManualPreviewState('brief', '今日门店经营简报已送达！') },
        { label: '大功告成', click: () => engine.setManualPreviewState('celebrate', '任务圆满完成啦，耶！') },
        { label: '遇到异常', click: () => engine.setManualPreviewState('error', '哎呀，刚刚出了点小状况…') },
      ],
    },
    {
      label: dndActive ? '解除免打扰 / 唤醒哞哞' : '免打扰（安静打盹）',
      type: 'checkbox',
      checked: dndActive,
      click: () => {
        if (dndActive) {
          engine.setDnd(false);
          persistPrefs({ dnd: false });
        } else {
          engine.setDnd(true);
          persistPrefs({ dnd: true });
        }
      },
    },
    {
      label: '会议模式（静音休眠）',
      submenu: [
        { label: '30 分钟', click: () => engine.startMeetingMode(30) },
        { label: '1 小时', click: () => engine.startMeetingMode(60) },
        { label: '2 小时', click: () => engine.startMeetingMode(120) },
        { type: 'separator' },
        {
          label: '立刻结束会议模式',
          enabled: Boolean(snap && snap.meetingUntil > 0),
          click: () => {
            engine.setDnd(false);
            persistPrefs({ dnd: false });
          },
        },
      ],
    },
    { type: 'separator' },
    {
      label: '始终置顶',
      type: 'checkbox',
      checked: prefs.alwaysOnTop,
      click: () => persistPrefs({ alwaysOnTop: !prefs.alwaysOnTop }),
    },
    {
      label: '提示音效',
      type: 'checkbox',
      checked: prefs.soundEnabled,
      click: () => persistPrefs({ soundEnabled: !prefs.soundEnabled }),
    },
    {
      label: '拖到边缘自动贴边',
      type: 'checkbox',
      checked: prefs.edgeSnapEnabled,
      click: () => persistPrefs({ edgeSnapEnabled: !prefs.edgeSnapEnabled }),
    },
    {
      label: '重置到右下角默认位置',
      click: () => resetPetPosition(),
    },
    { type: 'separator' },
    {
      label: '退出哞哞桌宠',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ];
}

function rebuildTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate(buildMenuTemplate()));
}

function createTray() {
  const iconPath = path.join(ASSETS_DIR, 'icons', 'tray.png');
  let icon = nativeImage.createFromPath(iconPath);
  if (process.platform === 'darwin') {
    icon = icon.resize({ width: 18, height: 18, quality: 'best' });
  }
  tray = new Tray(icon);
  tray.setToolTip(
    process.platform === 'darwin' ? '哞哞桌宠 — 点击打开菜单' : '哞哞桌宠 — 单击或双击打开控制台'
  );
  if (process.platform !== 'darwin') {
    tray.on('click', () => openControlPanel());
    tray.on('double-click', () => openControlPanel());
  }
  rebuildTrayMenu();
}

function registerIpc() {
  ipcMain.handle('pet:bootstrap', () => buildPayload());

  ipcMain.on('pet:set-click-through', (_event, ignore) => {
    if (!petWindow || petWindow.isDestroyed()) return;
    if (dragState) {
      setPetClickThrough(false);
      return;
    }
    // 防止渲染进程在鼠标仍在角色/气泡区时误开启点击穿透导致永久点不到
    if (ignore) {
      const cursor = screen.getCursorScreenPoint();
      const bounds = petWindow.getBounds();
      const metrics = getPetWindowMetrics(prefs.petSize);
      const snap = engine ? engine.getDisplaySnapshot() : null;
      const hit = isCursorOverPetInteractive(cursor, bounds, metrics, Boolean(snap?.bubble?.text));
      if (hit.overPet || hit.overBubble) {
        setPetClickThrough(false);
        return;
      }
    }
    setPetClickThrough(Boolean(ignore));
  });

  ipcMain.on('pet:drag-start', () => {
    if (!petWindow || petWindow.isDestroyed()) return;
    if (miniSlideTimer) {
      clearInterval(miniSlideTimer);
      miniSlideTimer = null;
    }
    const cursor = screen.getCursorScreenPoint();
    const bounds = petWindow.getBounds();
    dragState = {
      offsetX: cursor.x - bounds.x,
      offsetY: cursor.y - bounds.y,
      startCursorX: cursor.x,
      startCursorY: cursor.y,
      lastCursorX: cursor.x,
      lastCursorY: cursor.y,
      moved: false,
    };
    forcePetClickThrough(false);
  });

  ipcMain.on('pet:drag-move', () => {
    if (!petWindow || petWindow.isDestroyed() || !dragState) return;
    const cursor = screen.getCursorScreenPoint();
    const dist = Math.hypot(cursor.x - dragState.startCursorX, cursor.y - dragState.startCursorY);
    if (!dragState.moved && dist >= 4) {
      dragState.moved = true;
      if (prefs.miniMode) {
        prefs = savePrefs({ ...prefs, miniMode: false });
        miniHovered = false;
      }
      engine.setDragging(true);
    }
    if (!dragState.moved) return;

    const vx = (cursor.x - dragState.lastCursorX) / 28;
    const vy = (cursor.y - dragState.lastCursorY) / 28;
    dragState.lastCursorX = cursor.x;
    dragState.lastCursorY = cursor.y;
    petWindow.webContents.send('pet:drag-vel', { vx, vy });

    const metrics = getPetWindowMetrics(prefs.petSize);
    petWindow.setBounds({
      x: Math.round(cursor.x - dragState.offsetX),
      y: Math.round(cursor.y - dragState.offsetY),
      width: metrics.windowWidth,
      height: metrics.windowHeight,
    });
  });

  ipcMain.on('pet:drag-end', () => {
    if (!petWindow || petWindow.isDestroyed() || !dragState) return;
    const wasMoved = dragState.moved;
    dragState = null;
    engine.setDragging(false);
    if (!wasMoved) return;

    const metrics = getPetWindowMetrics(prefs.petSize);
    const bounds = petWindow.getBounds();
    const wa = getWorkAreaForPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);

    if (prefs.edgeSnapEnabled) {
      const snappedEdge = detectEdgeSnap({ x: bounds.x, y: bounds.y }, metrics, wa);
      if (snappedEdge) {
        enterMiniMode(snappedEdge);
        return;
      }
    }

    const clamped = clampPetWindowToWorkArea({ x: bounds.x, y: bounds.y }, metrics, wa);
    prefs = savePrefs({ ...prefs, miniMode: false, position: clamped });
    animatePetBoundsTo(clamped.x, clamped.y, 120);
    broadcastUpdate();
  });

  ipcMain.on('pet:click', () => {
    if (prefs.miniMode) {
      exitMiniMode();
      engine.handlePetClick();
      return;
    }
    engine.handlePetClick();
  });

  ipcMain.on('pet:dblclick', () => {
    openControlPanel();
  });

  ipcMain.on('pet:context-menu', () => {
    if (!petWindow || petWindow.isDestroyed()) return;
    Menu.buildFromTemplate(buildMenuTemplate()).popup({ window: petWindow });
  });

  ipcMain.on('pet:dismiss-bubble', () => {
    engine.dismissBubble();
  });

  ipcMain.on('pet:bubble-click', (_event, action) => {
    if (action === 'open-aistore') {
      openAistoreWorkspace();
      engine.dismissBubble();
    }
  });

  ipcMain.on('aistore:chat-phase', (_event, payload) => {
    if (aistoreConnector && payload && typeof payload.state === 'string') {
      aistoreConnector.handleChatPhase(payload);
    }
  });

  ipcMain.on('pet:mini-hover', (_event, hovered) => {
    const next = Boolean(hovered);
    if (miniHovered === next) return;
    miniHovered = next;
    if (prefs.miniMode) {
      broadcastUpdate();
    }
  });

  // ── 控制台 IPC ──
  ipcMain.handle('panel:snapshot', () => buildPayload());
  ipcMain.handle('panel:preview-state', (_event, { state, message }) =>
    engine.setManualPreviewState(state, message)
  );
  ipcMain.handle('panel:send-bubble', (_event, payload) => {
    const bubble = engine.pushBubble({ ...payload, force: true });
    return { ok: Boolean(bubble), bubble };
  });
  ipcMain.handle('panel:update-prefs', (_event, patch) => persistPrefs(patch));
  ipcMain.handle('panel:clear-sessions', () => {
    engine.clearSessions();
    return { ok: true };
  });
  ipcMain.handle('panel:remove-session', (_event, key) => ({
    ok: true,
    removed: engine.removeSession(key),
  }));
  ipcMain.handle('panel:toggle-mini', () => {
    if (prefs.miniMode) exitMiniMode();
    else enterMiniMode(prefs.miniEdge);
    return buildPayload();
  });
  ipcMain.handle('panel:reset-position', () => {
    resetPetPosition();
    return buildPayload();
  });
  ipcMain.handle('panel:pick-glb', async () => {
    const res = await dialog.showOpenDialog(panelWindow || undefined, {
      title: '选择外部 3D 模型（.glb / .gltf）',
      filters: [{ name: '3D 模型', extensions: ['glb', 'gltf'] }],
      properties: ['openFile'],
    });
    if (res.canceled || !res.filePaths?.[0]) {
      return { canceled: true };
    }
    persistPrefs({ renderMode: '3d-live', customGlbPath: res.filePaths[0] });
    return { canceled: false, path: res.filePaths[0] };
  });
  ipcMain.handle('panel:clear-glb', () => {
    persistPrefs({ customGlbPath: '' });
    return buildPayload();
  });
  ipcMain.handle('panel:aistore-test', async (_event, baseUrl) => {
    if (!aistoreConnector) return { ok: false, error: '连接器尚未就绪' };
    return aistoreConnector.testAndCheckSession(baseUrl);
  });
  ipcMain.handle('panel:aistore-open', () => openAistoreWorkspace());
  ipcMain.handle('panel:aistore-logout', async () => {
    if (!aistoreConnector) return { ok: false };
    return aistoreConnector.logoutSession();
  });
  ipcMain.handle('panel:aistore-poll', async () => {
    if (!aistoreConnector) return { ok: false };
    await aistoreConnector.pollUnreadOnce();
    return { ok: true, status: aistoreConnector.getStatus() };
  });
  ipcMain.handle('panel:agents-status', () => ({
    ok: true,
    integrations: getAllAgentIntegrationsStatus(),
  }));
  ipcMain.handle('panel:agents-install', (_event, agentId) => {
    try {
      const result = installAgentIntegration(agentId);
      broadcastUpdate();
      return result;
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('panel:agents-uninstall', (_event, agentId) => {
    try {
      const result = uninstallAgentIntegration(agentId);
      broadcastUpdate();
      return result;
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('panel:agents-test', (_event, agentId) => {
    const label = agentId === 'codex' ? 'Codex' : 'Antigravity';
    engine.reportSessionState({
      source: agentId === 'codex' ? 'codex' : 'antigravity',
      sessionId: 'integration-test',
      state: 'celebrate',
      title: `${label} · 联动测试`,
      message: `${label} 已就绪！之后思考、查代码、改文件和完成任务时我都会实时同步动起来～`,
      autoRevertMs: 4200,
    });
    return { ok: true };
  });
  ipcMain.handle('panel:meeting-mode', (_event, minutes) => {
    if (!minutes) {
      engine.setDnd(false);
      persistPrefs({ dnd: false });
    } else {
      engine.startMeetingMode(minutes);
    }
    return buildPayload();
  });
}

let lastMainClickThrough = true;

function setPetClickThrough(ignore) {
  if (!petWindow || petWindow.isDestroyed()) return;
  const next = Boolean(ignore);
  if (lastMainClickThrough === next) return;
  forcePetClickThrough(next);
}

function forcePetClickThrough(ignore) {
  if (!petWindow || petWindow.isDestroyed()) return;
  const next = Boolean(ignore);
  lastMainClickThrough = next;
  if (next) {
    petWindow.setIgnoreMouseEvents(true, { forward: true });
  } else {
    petWindow.setIgnoreMouseEvents(false);
  }
}

function isCursorOverPetInteractive(cursor, bounds, metrics, hasBubble) {
  const relX = cursor.x - bounds.x;
  const relY = cursor.y - bounds.y;
  if (relX < 0 || relY < 0 || relX > bounds.width || relY > bounds.height) {
    return { overPet: false, overBubble: false };
  }
  const petLeft = Math.round((bounds.width - metrics.petSize) / 2);
  const pad = 8;
  const overPet =
    relX >= petLeft - pad &&
    relX <= petLeft + metrics.petSize + pad &&
    relY >= metrics.petTop - pad &&
    relY <= metrics.petTop + metrics.petSize + pad;
  const overBubble =
    Boolean(hasBubble) &&
    relX >= 6 &&
    relX <= bounds.width - 6 &&
    relY >= 4 &&
    relY <= metrics.petTop + 4;
  return { overPet, overBubble };
}

function startBackgroundLoops() {
  tickInterval = setInterval(() => {
    if (engine) engine.tick();
  }, 1000);

  cursorInterval = setInterval(() => {
    if (!petWindow || petWindow.isDestroyed() || petHidden) return;
    const cursor = screen.getCursorScreenPoint();
    if (
      lastCursorPos &&
      Math.hypot(cursor.x - lastCursorPos.x, cursor.y - lastCursorPos.y) >= 12
    ) {
      // 用户活动鼠标时自然唤醒自动打盹（免打扰时保持安静）
      if (engine && !engine.isDndActive()) {
        engine.touchActivity();
      }
    }
    lastCursorPos = cursor;

    const bounds = petWindow.getBounds();
    const metrics = getPetWindowMetrics(prefs.petSize);

    // 主进程坐标直算作为唯一真源控制点击穿透，彻底消除 Windows 透明窗点击锁死
    if (!dragState) {
      const snap = engine ? engine.getDisplaySnapshot() : null;
      const hit = isCursorOverPetInteractive(cursor, bounds, metrics, Boolean(snap?.bubble?.text));
      const shouldIgnore = !(hit.overPet || hit.overBubble);
      setPetClickThrough(shouldIgnore);
      if (prefs.miniMode && hit.overPet !== miniHovered) {
        miniHovered = hit.overPet;
        broadcastUpdate();
      }
    }

    const centerX = bounds.x + metrics.petCenterX;
    const centerY = bounds.y + metrics.petCenterY;
    const dx = Math.max(-1, Math.min(1, (cursor.x - centerX) / 420));
    const dy = Math.max(-1, Math.min(1, (cursor.y - centerY) / 360));
    petWindow.webContents.send('pet:cursor', { dx, dy });
  }, 40);
}

app.on('second-instance', () => {
  if (petHidden) setPetVisibility(true);
  openControlPanel();
});

app.on('window-all-closed', (event) => {
  // 桌宠常驻系统托盘，关闭控制台不退出应用
  if (!isQuitting) {
    event.preventDefault();
  }
});

app.on('before-quit', async () => {
  isQuitting = true;
  if (tickInterval) clearInterval(tickInterval);
  if (cursorInterval) clearInterval(cursorInterval);
  if (miniSlideTimer) clearInterval(miniSlideTimer);
  if (aistoreConnector) aistoreConnector.dispose();
  if (httpServer) {
    await httpServer.stop().catch(() => {});
  }
});

app.whenReady().then(async () => {
  if (process.platform === 'darwin') {
    if (app.dock) app.dock.hide();
    installMacApplicationMenu();
  }

  engine = new PetStateEngine({
    sleepTimeoutSec: prefs.sleepTimeoutSec,
    dnd: prefs.dnd,
  });
  engine.on('change', () => broadcastUpdate());

  aistoreConnector = createAistoreConnector({
    engine,
    assetsDir: ASSETS_DIR,
    getConfig: () => prefs.aistore,
    onStatusChange: () => broadcastUpdate(),
  });

  httpServer = createLocalStateServer({
    engine,
    version: pkg.version,
  });
  const started = await httpServer.start();
  console.log(`[moumou-on-desk] local state server listening on http://127.0.0.1:${started.port}`);

  registerIpc();
  createPetWindow();
  createTray();
  startBackgroundLoops();
  aistoreConnector.applyConfig(() => toggleAistoreWorkspace());

  // 首次启动给一句温暖问候
  setTimeout(() => {
    if (engine && !engine.isDndActive()) {
      engine.pushBubble({
        title: '哞哞已就位',
        text: '你好呀！单击跟我打招呼，双击或右键可打开控制台哦～',
        tone: 'brand',
        durationMs: 4800,
      });
    }
  }, 700);

  if (process.argv.includes('--open-panel')) {
    openControlPanel();
  }
});
