'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { clampNumber } = require('../shared/geometry');
const { normalizeSiteUrl } = require('../shared/aistore-stream');

const DEFAULT_HOTKEY = process.platform === 'darwin' ? 'Option+Shift+M' : 'Alt+M';

const DEFAULT_AISTORE = Object.freeze({
  enabled: false,
  siteName: '门店 AI 助手',
  baseUrl: '',
  pollUnread: true,
  pollIntervalSec: 30,
  hotkey: DEFAULT_HOTKEY,
});

const DEFAULT_PREFS = Object.freeze({
  petSize: 164,
  alwaysOnTop: true,
  soundEnabled: true,
  edgeSnapEnabled: true,
  miniMode: false,
  miniEdge: 'right',
  dnd: false,
  sleepTimeoutSec: 90,
  opacity: 1,
  position: null,
  renderMode: 'sprite',
  customGlbPath: '',
  aistore: DEFAULT_AISTORE,
});

function getDataDir() {
  const custom = process.env.MOUMOU_DESK_HOME;
  if (custom && custom.trim()) return path.resolve(custom.trim());
  return path.join(os.homedir(), '.moumou-desk');
}

function getPrefsPath() {
  return path.join(getDataDir(), 'prefs.json');
}

function getRuntimePath() {
  return path.join(getDataDir(), 'runtime.json');
}

function loadOptionalPreset() {
  const candidates = [
    path.join(process.cwd(), 'preset.json'),
    path.join(__dirname, '..', '..', 'preset.json'),
  ];
  if (process.execPath) {
    candidates.unshift(path.join(path.dirname(process.execPath), 'preset.json'));
  }
  if (process.resourcesPath) {
    candidates.unshift(path.join(process.resourcesPath, 'preset.json'));
  }
  for (const p of candidates) {
    try {
      if (!fs.existsSync(p)) continue;
      const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
      const baseUrl = normalizeSiteUrl(raw?.baseUrl);
      if (!baseUrl) continue;
      return {
        enabled: true,
        siteName: String(raw.siteName || DEFAULT_AISTORE.siteName).trim().slice(0, 40) || DEFAULT_AISTORE.siteName,
        baseUrl,
        pollUnread: raw.pollUnread !== false,
        pollIntervalSec: Math.round(clampNumber(Number(raw.pollIntervalSec ?? 30), 10, 300)),
        hotkey: typeof raw.hotkey === 'string' && raw.hotkey.trim() ? raw.hotkey.trim().slice(0, 32) : DEFAULT_AISTORE.hotkey,
      };
    } catch {
      // ignore invalid preset
    }
  }
  return null;
}

function sanitizeAistore(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const baseUrl = normalizeSiteUrl(src.baseUrl);
  return {
    enabled: Boolean(src.enabled && baseUrl),
    siteName: String(src.siteName || DEFAULT_AISTORE.siteName).trim().slice(0, 40) || DEFAULT_AISTORE.siteName,
    baseUrl,
    pollUnread: typeof src.pollUnread === 'boolean' ? src.pollUnread : DEFAULT_AISTORE.pollUnread,
    pollIntervalSec: Math.round(
      clampNumber(Number(src.pollIntervalSec ?? DEFAULT_AISTORE.pollIntervalSec), 10, 300)
    ),
    hotkey:
      typeof src.hotkey === 'string' && src.hotkey.trim()
        ? src.hotkey.trim().slice(0, 32)
        : DEFAULT_AISTORE.hotkey,
  };
}

function sanitizePrefs(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const miniEdge = src.miniEdge === 'left' ? 'left' : 'right';
  let position = null;
  if (
    src.position &&
    typeof src.position === 'object' &&
    Number.isFinite(Number(src.position.x)) &&
    Number.isFinite(Number(src.position.y))
  ) {
    position = {
      x: Math.round(Number(src.position.x)),
      y: Math.round(Number(src.position.y)),
    };
  }
  const renderMode = src.renderMode === '3d-live' ? '3d-live' : 'sprite';
  const customGlbPath = typeof src.customGlbPath === 'string' ? src.customGlbPath.trim().slice(0, 512) : '';
  return {
    petSize: Math.round(clampNumber(Number(src.petSize ?? DEFAULT_PREFS.petSize), 96, 240)),
    alwaysOnTop: typeof src.alwaysOnTop === 'boolean' ? src.alwaysOnTop : DEFAULT_PREFS.alwaysOnTop,
    soundEnabled: typeof src.soundEnabled === 'boolean' ? src.soundEnabled : DEFAULT_PREFS.soundEnabled,
    edgeSnapEnabled:
      typeof src.edgeSnapEnabled === 'boolean' ? src.edgeSnapEnabled : DEFAULT_PREFS.edgeSnapEnabled,
    miniMode: typeof src.miniMode === 'boolean' ? src.miniMode : DEFAULT_PREFS.miniMode,
    miniEdge,
    dnd: typeof src.dnd === 'boolean' ? src.dnd : DEFAULT_PREFS.dnd,
    sleepTimeoutSec: Math.round(
      clampNumber(Number(src.sleepTimeoutSec ?? DEFAULT_PREFS.sleepTimeoutSec), 0, 3600)
    ),
    opacity: Number(clampNumber(Number(src.opacity ?? DEFAULT_PREFS.opacity), 0.45, 1).toFixed(2)),
    position,
    renderMode,
    customGlbPath,
    aistore: sanitizeAistore(src.aistore),
  };
}

function loadPrefs(filePath = getPrefsPath()) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return sanitizePrefs(JSON.parse(raw));
  } catch {
    const preset = loadOptionalPreset();
    return sanitizePrefs({
      ...DEFAULT_PREFS,
      ...(preset ? { aistore: preset } : {}),
    });
  }
}

function savePrefs(prefs, filePath = getPrefsPath()) {
  const clean = sanitizePrefs(prefs);
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(clean, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
  return clean;
}

module.exports = {
  DEFAULT_PREFS,
  getDataDir,
  getPrefsPath,
  getRuntimePath,
  sanitizePrefs,
  loadPrefs,
  savePrefs,
};
