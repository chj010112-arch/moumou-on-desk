'use strict';

/**
 * 哞哞桌宠 · AI 编程工具（Codex & Antigravity）一键接入管理器
 *
 * 设计原则：
 * 1. 纯可选、显式触发：绝不在未点击「一键接入」前擅自修改用户的全局配置文件。
 * 2. 严格共生（Non-destructive merge）：
 *    - Antigravity：在 ~/.gemini/config/hooks.json 中仅管理顶层 "moumou-on-desk" 分组，完整保留其他工具与自定义 Hook。
 *    - Codex：在 ~/.codex/hooks.json 各事件数组中仅增删含 moumou 标识的条目，并在 ~/.codex/config.toml 中安全开启 [features].hooks = true。
 * 3. 原子写盘（temp + rename），所有路径与执行器均可注入，便于单元测试。
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ANTIGRAVITY_GROUP_ID = 'moumou-on-desk';
const ANTIGRAVITY_SCRIPT_NAME = 'antigravity-hook.mjs';
const ANTIGRAVITY_WIN_LAUNCHER = 'moumou-antigravity-hook.cmd';
const ANTIGRAVITY_EVENTS = [
  'SessionStart',
  'PreInvocation',
  'PostToolUse',
  'PostInvocation',
  'Stop',
];

const CODEX_SCRIPT_NAME = 'codex-hook.mjs';
const CODEX_EVENTS = [
  'SessionStart',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PermissionRequest',
  'PreCompact',
  'PostCompact',
  'SubagentStart',
  'SubagentStop',
  'Stop',
  'Interrupt',
  'SessionEnd',
];

function asarUnpackedPath(filePath) {
  return String(filePath || '').replace(/app\.asar([\\/])/i, 'app.asar.unpacked$1');
}

function defaultAdaptersDir() {
  return asarUnpackedPath(path.join(__dirname, '..', '..', 'adapters'));
}

function resolveNodeRuntime(options = {}) {
  if (typeof options.nodeBin === 'string' && options.nodeBin.trim()) {
    return {
      bin: options.nodeBin.trim(),
      isElectronAsNode: Boolean(options.useElectronAsNode),
    };
  }
  const env = options.env || process.env;
  if (typeof env.MOUMOU_NODE_BIN === 'string' && env.MOUMOU_NODE_BIN.trim()) {
    return { bin: env.MOUMOU_NODE_BIN.trim(), isElectronAsNode: false };
  }
  const platform = options.platform || process.platform;
  // 若当前就在普通 Node 进程中运行，直接使用 process.execPath
  if (
    !process.versions.electron &&
    typeof process.execPath === 'string' &&
    /node(\.exe)?$/i.test(path.basename(process.execPath))
  ) {
    return { bin: process.execPath, isElectronAsNode: false };
  }

  if (platform === 'win32') {
    const candidates = [
      path.join(env.ProgramFiles || 'C:\\Program Files', 'nodejs', 'node.exe'),
      path.join(env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'nodejs', 'node.exe'),
      path.join(env.LOCALAPPDATA || '', 'Programs', 'nodejs', 'node.exe'),
    ].filter(Boolean);
    try {
      const out = execFileSync('where.exe', ['node.exe'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 1500,
      });
      const first = out
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line && fs.existsSync(line));
      if (first) return { bin: first, isElectronAsNode: false };
    } catch {
      // ignore
    }
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) return { bin: candidate, isElectronAsNode: false };
    }
    if (process.versions.electron && process.execPath && fs.existsSync(process.execPath)) {
      // 未装系统 Node.js 时，利用 Electron 内置 Node 运行时兜底（ELECTRON_RUN_AS_NODE=1）
      return { bin: process.execPath, isElectronAsNode: true };
    }
    return { bin: 'node', isElectronAsNode: false };
  }

  const homeDir = options.homeDir || os.homedir();
  const posixCandidates = [
    '/opt/homebrew/bin/node',
    '/usr/local/bin/node',
    path.join(homeDir, '.volta', 'bin', 'node'),
    path.join(homeDir, '.fnm', 'current', 'bin', 'node'),
    path.join(homeDir, '.asdf', 'shims', 'node'),
  ];

  // macOS / Linux 从 GUI 启动时 PATH 不含 nvm，额外扫描 ~/.nvm/versions/node/*/bin/node（按版本倒序取最新）
  try {
    const nvmDir = path.join(homeDir, '.nvm', 'versions', 'node');
    if (fs.existsSync(nvmDir)) {
      const versions = fs
        .readdirSync(nvmDir)
        .filter((name) => /^v?\d+/.test(name))
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const ver of versions) {
        posixCandidates.push(path.join(nvmDir, ver, 'bin', 'node'));
      }
    }
  } catch {
    // ignore
  }

  for (const candidate of posixCandidates) {
    if (fs.existsSync(candidate)) {
      return { bin: candidate, isElectronAsNode: false };
    }
  }

  try {
    const out = execFileSync('which', ['node'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 1500,
    }).trim();
    if (out && fs.existsSync(out)) return { bin: out, isElectronAsNode: false };
  } catch {
    // ignore
  }
  if (
    (process.versions.electron || options.useElectronAsNode) &&
    (options.electronExecPath || process.execPath) &&
    fs.existsSync(options.electronExecPath || process.execPath)
  ) {
    return { bin: options.electronExecPath || process.execPath, isElectronAsNode: true };
  }
  return { bin: 'node', isElectronAsNode: false };
}

function resolveNodeExecutable(options = {}) {
  return resolveNodeRuntime(options).bin;
}

function readJsonObject(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '').trim();
  if (!raw) return {};
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`配置文件不是合法 JSON 对象：${filePath}`);
  }
  return parsed;
}

function writeTextAtomic(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function writeJsonAtomic(filePath, obj) {
  writeTextAtomic(filePath, `${JSON.stringify(obj, null, 2)}\n`);
}

function quotePosix(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

function quotePowerShell(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function quoteCmdArg(value) {
  const s = String(value);
  if (!/[\s"&|<>^()]/.test(s)) return s;
  return `"${s.replace(/"/g, '\\"')}"`;
}

function normalizeScriptPath(filePath) {
  return path.resolve(filePath).replace(/\\/g, '/');
}

function commandHasMarker(command, scriptName) {
  if (typeof command !== 'string' || !command) return false;
  const normalized = command.replace(/\\/g, '/').toLowerCase();
  const target = scriptName.toLowerCase();
  return (
    normalized.includes(`/${target}`) ||
    normalized.includes(` ${target}`) ||
    normalized.includes(`"${target}`) ||
    normalized.includes(`'${target}`) ||
    normalized.endsWith(target)
  );
}

/* ─────────────────────────── Antigravity ─────────────────────────── */

function getAntigravityPaths(options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const configDir = path.join(homeDir, '.gemini', 'config');
  const hooksPath = options.hooksPath || path.join(configDir, 'hooks.json');
  const winLauncherPath = path.join(path.dirname(hooksPath), ANTIGRAVITY_WIN_LAUNCHER);
  const adaptersDir = options.adaptersDir || defaultAdaptersDir();
  const scriptPath = path.join(adaptersDir, ANTIGRAVITY_SCRIPT_NAME);
  return { homeDir, configDir, hooksPath, winLauncherPath, scriptPath };
}

function buildAntigravityCommand(runtime, scriptPath, eventName, platform = process.platform) {
  if (platform === 'win32') {
    // Antigravity 在 Windows 以 hooks.json 所在目录为工作目录经 cmd /c 执行；
    // 通过同目录无空格 .cmd 转发器彻底规避 Program Files 等路径空格与 cmd 引号剥离问题
    return `.\\${ANTIGRAVITY_WIN_LAUNCHER} ${eventName}`;
  }
  const normalizedScript = normalizeScriptPath(scriptPath);
  const envPrefix = runtime.isElectronAsNode ? 'ELECTRON_RUN_AS_NODE=1 ' : '';
  return `${envPrefix}${quotePosix(runtime.bin)} ${quotePosix(normalizedScript)} ${quotePosix(eventName)}`;
}

function writeAntigravityWinLauncher(launcherPath, runtime, scriptPath) {
  const absScript = path.resolve(scriptPath);
  const lines = ['@echo off', 'setlocal'];
  if (runtime.isElectronAsNode) {
    lines.push('set ELECTRON_RUN_AS_NODE=1');
  }
  lines.push(`"${runtime.bin}" "${absScript}" %*`, '');
  writeTextAtomic(launcherPath, lines.join('\r\n'));
}

function buildAntigravityGroup(runtime, scriptPath, platform = process.platform) {
  const cmd = (ev) => buildAntigravityCommand(runtime, scriptPath, ev, platform);
  return {
    SessionStart: [{ type: 'command', command: cmd('SessionStart'), timeout: 10 }],
    PreInvocation: [{ type: 'command', command: cmd('PreInvocation'), timeout: 10 }],
    PostToolUse: [
      {
        matcher: '*',
        hooks: [{ type: 'command', command: cmd('PostToolUse'), timeout: 10 }],
      },
    ],
    PostInvocation: [{ type: 'command', command: cmd('PostInvocation'), timeout: 10 }],
    Stop: [{ type: 'command', command: cmd('Stop'), timeout: 10 }],
  };
}

function getAntigravityIntegrationStatus(options = {}) {
  const { homeDir, configDir, hooksPath, scriptPath } = getAntigravityPaths(options);
  const detected =
    fs.existsSync(configDir) ||
    fs.existsSync(path.join(homeDir, '.gemini', 'antigravity')) ||
    fs.existsSync(path.join(homeDir, '.gemini', 'antigravity-cli'));

  let connected = false;
  let enabled = false;
  let error = '';

  const isOurCmd = (cmd) =>
    commandHasMarker(cmd, ANTIGRAVITY_SCRIPT_NAME) ||
    commandHasMarker(cmd, ANTIGRAVITY_WIN_LAUNCHER);

  if (fs.existsSync(hooksPath)) {
    try {
      const data = readJsonObject(hooksPath);
      const group = data[ANTIGRAVITY_GROUP_ID];
      if (group && typeof group === 'object' && !Array.isArray(group)) {
        const hasMarker = ANTIGRAVITY_EVENTS.some((ev) => {
          const entries = Array.isArray(group[ev]) ? group[ev] : [];
          return entries.some((entry) => {
            if (isOurCmd(entry?.command)) return true;
            if (Array.isArray(entry?.hooks)) {
              return entry.hooks.some((h) => isOurCmd(h?.command));
            }
            return false;
          });
        });
        connected = hasMarker;
        enabled = hasMarker && group.enabled !== false;
      }
    } catch (err) {
      error = err.message;
    }
  }

  return {
    id: 'antigravity',
    name: 'Antigravity',
    detected,
    connected,
    enabled,
    configPath: hooksPath,
    scriptPath: normalizeScriptPath(scriptPath),
    error,
  };
}

function installAntigravityIntegration(options = {}) {
  const { hooksPath, winLauncherPath, scriptPath } = getAntigravityPaths(options);
  if (!fs.existsSync(scriptPath)) {
    throw new Error(`找不到 Hook 脚本：${scriptPath}`);
  }
  const platform = options.platform || process.platform;
  const runtime = resolveNodeRuntime(options);
  if (platform === 'win32') {
    writeAntigravityWinLauncher(winLauncherPath, runtime, scriptPath);
  }
  const data = readJsonObject(hooksPath);
  data[ANTIGRAVITY_GROUP_ID] = buildAntigravityGroup(runtime, scriptPath, platform);
  writeJsonAtomic(hooksPath, data);
  return {
    ok: true,
    changed: true,
    configPath: hooksPath,
    status: getAntigravityIntegrationStatus(options),
  };
}

function uninstallAntigravityIntegration(options = {}) {
  const { hooksPath, winLauncherPath } = getAntigravityPaths(options);
  let removedLauncher = false;
  if (fs.existsSync(winLauncherPath)) {
    try {
      fs.unlinkSync(winLauncherPath);
      removedLauncher = true;
    } catch {
      // ignore
    }
  }
  if (!fs.existsSync(hooksPath)) {
    return {
      ok: true,
      changed: removedLauncher,
      configPath: hooksPath,
      status: getAntigravityIntegrationStatus(options),
    };
  }
  const data = readJsonObject(hooksPath);
  const existed = Object.prototype.hasOwnProperty.call(data, ANTIGRAVITY_GROUP_ID);
  if (existed) {
    delete data[ANTIGRAVITY_GROUP_ID];
    writeJsonAtomic(hooksPath, data);
  }
  return {
    ok: true,
    changed: existed || removedLauncher,
    configPath: hooksPath,
    status: getAntigravityIntegrationStatus(options),
  };
}

/* ───────────────────────────── Codex ───────────────────────────── */

function getCodexPaths(options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const env = options.env || process.env;
  const codexDir =
    options.codexDir ||
    (typeof env.CODEX_HOME === 'string' && env.CODEX_HOME.trim()
      ? env.CODEX_HOME.trim()
      : path.join(homeDir, '.codex'));
  const hooksPath = options.hooksPath || path.join(codexDir, 'hooks.json');
  const configPath = options.configPath || path.join(codexDir, 'config.toml');
  const adaptersDir = options.adaptersDir || defaultAdaptersDir();
  const scriptPath = path.join(adaptersDir, CODEX_SCRIPT_NAME);
  return { homeDir, codexDir, hooksPath, configPath, scriptPath };
}

function parseTomlHeader(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed.startsWith('[')) return null;
  const match = trimmed.match(/^\[(\[)?\s*([^\]]+?)\s*(\])?\](?:\s*#.*)?$/);
  if (!match) return null;
  return { name: match[2].trim(), isArray: Boolean(match[1] && match[3]) };
}

function inspectCodexFeaturesToml(text) {
  const lines = text ? text.split(/\r?\n/) : [];
  let featuresStart = -1;
  let featuresEnd = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const header = parseTomlHeader(lines[i]);
    if (!header) continue;
    if (!header.isArray && header.name === 'features') {
      featuresStart = i;
      continue;
    }
    if (featuresStart !== -1 && i > featuresStart) {
      featuresEnd = i;
      break;
    }
  }
  if (featuresStart === -1) {
    return { state: 'missing', featuresStart, featuresEnd, hookLineIdx: -1 };
  }
  for (let i = featuresStart + 1; i < featuresEnd; i++) {
    const m = lines[i].match(/^\s*hooks\s*=\s*(true|false)\s*(?:#.*)?$/i);
    if (m) {
      return {
        state: m[1].toLowerCase() === 'true' ? 'on' : 'off',
        featuresStart,
        featuresEnd,
        hookLineIdx: i,
      };
    }
  }
  return { state: 'unset', featuresStart, featuresEnd, hookLineIdx: -1 };
}

function ensureCodexHooksFeatureEnabled(configPath) {
  let text = '';
  if (fs.existsSync(configPath)) {
    text = fs.readFileSync(configPath, 'utf8');
  }
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const info = inspectCodexFeaturesToml(text);
  if (info.state === 'on') {
    return { changed: false, featureState: 'on' };
  }

  const lines = text ? text.split(/\r?\n/) : [];
  if (info.state === 'off' && info.hookLineIdx >= 0) {
    lines[info.hookLineIdx] = lines[info.hookLineIdx].replace(/=\s*false\b/i, '= true');
  } else if (info.state === 'unset' && info.featuresStart >= 0) {
    lines.splice(info.featuresStart + 1, 0, 'hooks = true');
  } else {
    if (lines.length && lines[lines.length - 1].trim() !== '') {
      lines.push('');
    }
    lines.push('[features]', 'hooks = true');
  }
  const nextText = `${lines.join(newline).replace(/\s*$/, '')}${newline}`;
  writeTextAtomic(configPath, nextText);
  return { changed: true, featureState: 'on' };
}

function buildCodexHookSpec(runtime, scriptPath, eventName) {
  const normalizedScript = normalizeScriptPath(scriptPath);
  const winNode = String(runtime.bin);
  const winScript = path.resolve(scriptPath);
  const posixPrefix = runtime.isElectronAsNode ? 'ELECTRON_RUN_AS_NODE=1 ' : '';
  const posixCommand = `${posixPrefix}${quotePosix(runtime.bin)} ${quotePosix(normalizedScript)} ${quotePosix(eventName)}`;
  const psPrefix = runtime.isElectronAsNode ? "$env:ELECTRON_RUN_AS_NODE='1'; " : '';
  const psSnippet = `${psPrefix}& ${quotePowerShell(winNode)} ${quotePowerShell(winScript)} ${quotePowerShell(eventName)}`;
  const commandWindows = `powershell.exe -NoLogo -NoProfile -NonInteractive -Command "${psSnippet.replace(/"/g, '\\"')}"`;
  return {
    type: 'command',
    command: posixCommand,
    commandWindows,
    timeout: 5,
  };
}

function isMouMouCodexHook(hook) {
  if (!hook || typeof hook !== 'object') return false;
  return (
    commandHasMarker(hook.command, CODEX_SCRIPT_NAME) ||
    commandHasMarker(hook.commandWindows, CODEX_SCRIPT_NAME)
  );
}

function stripMouMouCodexEntries(entries) {
  if (!Array.isArray(entries)) return { entries: [], removed: 0 };
  let removed = 0;
  const kept = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') {
      kept.push(entry);
      continue;
    }
    if (isMouMouCodexHook(entry)) {
      removed += 1;
      continue;
    }
    if (Array.isArray(entry.hooks)) {
      const nextHooks = entry.hooks.filter((h) => {
        if (isMouMouCodexHook(h)) {
          removed += 1;
          return false;
        }
        return true;
      });
      if (nextHooks.length > 0) {
        kept.push({ ...entry, hooks: nextHooks });
      }
      continue;
    }
    kept.push(entry);
  }
  return { entries: kept, removed };
}

function getCodexIntegrationStatus(options = {}) {
  const { codexDir, hooksPath, configPath, scriptPath } = getCodexPaths(options);
  const detected = fs.existsSync(codexDir);

  let registeredEvents = 0;
  let error = '';
  let featureState = 'missing';

  if (fs.existsSync(configPath)) {
    try {
      featureState = inspectCodexFeaturesToml(fs.readFileSync(configPath, 'utf8')).state;
    } catch (err) {
      error = err.message;
    }
  }

  if (fs.existsSync(hooksPath)) {
    try {
      const data = readJsonObject(hooksPath);
      const hooksObj = data.hooks && typeof data.hooks === 'object' ? data.hooks : {};
      for (const ev of CODEX_EVENTS) {
        const list = Array.isArray(hooksObj[ev]) ? hooksObj[ev] : [];
        const hasHit = list.some((entry) => {
          if (isMouMouCodexHook(entry)) return true;
          return Array.isArray(entry?.hooks) && entry.hooks.some(isMouMouCodexHook);
        });
        if (hasHit) registeredEvents += 1;
      }
    } catch (err) {
      error = error || err.message;
    }
  }

  const connected = registeredEvents > 0;
  const featureReady = featureState === 'on';
  return {
    id: 'codex',
    name: 'Codex',
    detected,
    connected,
    enabled: connected && featureReady,
    featureState,
    registeredEvents,
    totalEvents: CODEX_EVENTS.length,
    configPath: hooksPath,
    tomlPath: configPath,
    scriptPath: normalizeScriptPath(scriptPath),
    error,
  };
}

function installCodexIntegration(options = {}) {
  const { hooksPath, configPath, scriptPath } = getCodexPaths(options);
  if (!fs.existsSync(scriptPath)) {
    throw new Error(`找不到 Hook 脚本：${scriptPath}`);
  }
  const runtime = resolveNodeRuntime(options);
  const featureResult = ensureCodexHooksFeatureEnabled(configPath);

  const data = readJsonObject(hooksPath);
  if (!data.hooks || typeof data.hooks !== 'object' || Array.isArray(data.hooks)) {
    data.hooks = {};
  }

  for (const ev of CODEX_EVENTS) {
    const cleaned = stripMouMouCodexEntries(data.hooks[ev]).entries;
    cleaned.push({
      hooks: [buildCodexHookSpec(runtime, scriptPath, ev)],
    });
    data.hooks[ev] = cleaned;
  }

  writeJsonAtomic(hooksPath, data);
  return {
    ok: true,
    changed: true,
    featureChanged: featureResult.changed,
    configPath: hooksPath,
    tomlPath: configPath,
    status: getCodexIntegrationStatus(options),
  };
}

function uninstallCodexIntegration(options = {}) {
  const { hooksPath } = getCodexPaths(options);
  if (!fs.existsSync(hooksPath)) {
    return {
      ok: true,
      changed: false,
      configPath: hooksPath,
      status: getCodexIntegrationStatus(options),
    };
  }
  const data = readJsonObject(hooksPath);
  const hooksObj = data.hooks && typeof data.hooks === 'object' ? data.hooks : null;
  let removedTotal = 0;

  if (hooksObj) {
    for (const ev of Object.keys(hooksObj)) {
      const { entries, removed } = stripMouMouCodexEntries(hooksObj[ev]);
      if (removed > 0) {
        removedTotal += removed;
        if (entries.length > 0) {
          hooksObj[ev] = entries;
        } else {
          delete hooksObj[ev];
        }
      }
    }
    if (removedTotal > 0) {
      writeJsonAtomic(hooksPath, data);
    }
  }

  return {
    ok: true,
    changed: removedTotal > 0,
    removed: removedTotal,
    configPath: hooksPath,
    status: getCodexIntegrationStatus(options),
  };
}

function getAllAgentIntegrationsStatus(options = {}) {
  return {
    antigravity: getAntigravityIntegrationStatus(options),
    codex: getCodexIntegrationStatus(options),
  };
}

function installAgentIntegration(agentId, options = {}) {
  if (agentId === 'antigravity') return installAntigravityIntegration(options);
  if (agentId === 'codex') return installCodexIntegration(options);
  throw new Error(`不支持的工具标识：${agentId}`);
}

function uninstallAgentIntegration(agentId, options = {}) {
  if (agentId === 'antigravity') return uninstallAntigravityIntegration(options);
  if (agentId === 'codex') return uninstallCodexIntegration(options);
  throw new Error(`不支持的工具标识：${agentId}`);
}

module.exports = {
  ANTIGRAVITY_GROUP_ID,
  ANTIGRAVITY_EVENTS,
  CODEX_EVENTS,
  asarUnpackedPath,
  resolveNodeRuntime,
  resolveNodeExecutable,
  inspectCodexFeaturesToml,
  ensureCodexHooksFeatureEnabled,
  getAntigravityIntegrationStatus,
  installAntigravityIntegration,
  uninstallAntigravityIntegration,
  getCodexIntegrationStatus,
  installCodexIntegration,
  uninstallCodexIntegration,
  getAllAgentIntegrationsStatus,
  installAgentIntegration,
  uninstallAgentIntegration,
};
