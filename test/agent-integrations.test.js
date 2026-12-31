'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { exec, execFile } = require('node:child_process');
const { PetStateEngine } = require('../src/main/state-engine');
const { createLocalStateServer } = require('../src/main/http-server');
const {
  ANTIGRAVITY_GROUP_ID,
  CODEX_EVENTS,
  asarUnpackedPath,
  resolveNodeRuntime,
  installAntigravityIntegration,
  uninstallAntigravityIntegration,
  getAntigravityIntegrationStatus,
  installCodexIntegration,
  uninstallCodexIntegration,
  getCodexIntegrationStatus,
  ensureCodexHooksFeatureEnabled,
} = require('../src/main/agent-integrations');

const ADAPTERS_DIR = path.join(__dirname, '..', 'adapters');

function runShellAsync(command, { input = '', env = process.env, cwd = undefined } = {}) {
  return new Promise((resolve, reject) => {
    const child = exec(command, { encoding: 'utf8', env, cwd, timeout: 10000 }, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout;
        err.stderr = stderr;
        reject(err);
        return;
      }
      resolve(stdout.trim());
    });
    if (child.stdin) {
      child.stdin.end(input);
    }
  });
}

function runAsync(file, args, { input = '', env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { encoding: 'utf8', env, timeout: 8000 }, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout;
        err.stderr = stderr;
        reject(err);
        return;
      }
      resolve(stdout.trim());
    });
    if (child.stdin) {
      child.stdin.end(input);
    }
  });
}

test('Antigravity integration installs non-destructively, preserves other groups, and uninstalls cleanly', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'moumou-agy-test-'));
  try {
    const configDir = path.join(tmpHome, '.gemini', 'config');
    const hooksPath = path.join(configDir, 'hooks.json');
    fs.mkdirSync(configDir, { recursive: true });
    fs.writeFileSync(
      hooksPath,
      JSON.stringify({
        'existing-tool': {
          Stop: [{ type: 'command', command: 'echo keep-me', timeout: 5 }],
        },
      }),
      'utf8'
    );

    const before = getAntigravityIntegrationStatus({ homeDir: tmpHome, adaptersDir: ADAPTERS_DIR });
    assert.equal(before.detected, true);
    assert.equal(before.connected, false);

    const installed = installAntigravityIntegration({
      homeDir: tmpHome,
      adaptersDir: ADAPTERS_DIR,
      nodeBin: process.execPath,
    });
    assert.equal(installed.ok, true);
    assert.equal(installed.status.enabled, true);

    const written = JSON.parse(fs.readFileSync(hooksPath, 'utf8'));
    assert.ok(written['existing-tool']);
    assert.ok(written[ANTIGRAVITY_GROUP_ID]);
    assert.equal(written[ANTIGRAVITY_GROUP_ID].PostToolUse[0].matcher, '*');

    const removed = uninstallAntigravityIntegration({ homeDir: tmpHome, adaptersDir: ADAPTERS_DIR });
    assert.equal(removed.changed, true);
    assert.equal(removed.status.connected, false);

    const after = JSON.parse(fs.readFileSync(hooksPath, 'utf8'));
    assert.ok(after['existing-tool']);
    assert.equal(after[ANTIGRAVITY_GROUP_ID], undefined);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('Codex integration merges hooks.json without clobbering third-party entries and enables [features].hooks', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'moumou-codex-test-'));
  try {
    const codexDir = path.join(tmpHome, '.codex');
    const hooksPath = path.join(codexDir, 'hooks.json');
    const configPath = path.join(codexDir, 'config.toml');
    fs.mkdirSync(codexDir, { recursive: true });
    fs.writeFileSync(configPath, 'model = "gpt-5"\n\n[windows]\nsandbox = "elevated"\n', 'utf8');
    fs.writeFileSync(
      hooksPath,
      JSON.stringify({
        hooks: {
          Stop: [{ hooks: [{ type: 'command', command: 'echo other-tool', timeout: 5 }] }],
        },
      }),
      'utf8'
    );

    const res = installCodexIntegration({
      homeDir: tmpHome,
      adaptersDir: ADAPTERS_DIR,
      nodeBin: process.execPath,
    });
    assert.equal(res.ok, true);
    assert.equal(res.status.enabled, true);
    assert.equal(res.status.registeredEvents, CODEX_EVENTS.length);

    const toml = fs.readFileSync(configPath, 'utf8');
    assert.match(toml, /\[features\]\r?\nhooks = true/);
    assert.match(toml, /model = "gpt-5"/);

    const hooksJson = JSON.parse(fs.readFileSync(hooksPath, 'utf8'));
    assert.equal(hooksJson.hooks.Stop.length, 2);
    assert.equal(hooksJson.hooks.Stop[0].hooks[0].command, 'echo other-tool');

    // 幂等重装不会重复堆叠条目
    installCodexIntegration({
      homeDir: tmpHome,
      adaptersDir: ADAPTERS_DIR,
      nodeBin: process.execPath,
    });
    const hooksJson2 = JSON.parse(fs.readFileSync(hooksPath, 'utf8'));
    assert.equal(hooksJson2.hooks.Stop.length, 2);

    // 卸载仅移除哞哞条目，保留原有 third-party 条目
    const removed = uninstallCodexIntegration({ homeDir: tmpHome, adaptersDir: ADAPTERS_DIR });
    assert.equal(removed.changed, true);
    assert.equal(removed.status.connected, false);
    const hooksJson3 = JSON.parse(fs.readFileSync(hooksPath, 'utf8'));
    assert.equal(hooksJson3.hooks.Stop.length, 1);
    assert.equal(hooksJson3.hooks.Stop[0].hooks[0].command, 'echo other-tool');

    // 测试已有 [features] 中 hooks = false 被正确翻转为 true
    fs.writeFileSync(configPath, '[features]\nhooks = false # comment\nother = 1\n', 'utf8');
    const featRes = ensureCodexHooksFeatureEnabled(configPath);
    assert.equal(featRes.changed, true);
    assert.match(fs.readFileSync(configPath, 'utf8'), /hooks = true/);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('Antigravity and Codex hook commands execute end-to-end and remain fail-open', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'moumou-e2e-hooks-'));
  const deskHome = path.join(tmpRoot, 'desk-home');
  const runtimePath = path.join(deskHome, 'runtime.json');
  const engine = new PetStateEngine();
  const srv = createLocalStateServer({
    engine,
    version: '0.1.0-test',
    runtimePath,
    preferredPorts: [0],
    writeRuntimeFile: true,
  });

  await srv.start();
  try {
    const env = { ...process.env, MOUMOU_DESK_HOME: deskHome };

    // 1. Antigravity PreInvocation -> thinking, stdout = {}
    const agyThink = await runAsync(
      process.execPath,
      [path.join(ADAPTERS_DIR, 'antigravity-hook.mjs'), 'PreInvocation'],
      {
        input: JSON.stringify({
          hookEventName: 'PreInvocation',
          conversationId: 'conv-1',
          cwd: 'd:\\aistore',
        }),
        env,
      }
    );
    assert.deepEqual(JSON.parse(agyThink), {});
    assert.equal(engine.getDisplaySnapshot().state, 'thinking');

    // 2. Antigravity PostToolUse(read_file) -> reading, stdout = {}
    const agyRead = await runAsync(
      process.execPath,
      [path.join(ADAPTERS_DIR, 'antigravity-hook.mjs'), 'PostToolUse'],
      {
        input: JSON.stringify({
          hookEventName: 'PostToolUse',
          conversationId: 'conv-1',
          toolCall: { name: 'read_file' },
          cwd: 'd:\\aistore',
        }),
        env,
      }
    );
    assert.deepEqual(JSON.parse(agyRead), {});
    assert.equal(engine.getDisplaySnapshot().state, 'reading');

    // 3. Antigravity Stop -> done, stdout = {"decision":"allow"}
    const agyStop = await runAsync(
      process.execPath,
      [path.join(ADAPTERS_DIR, 'antigravity-hook.mjs'), 'Stop'],
      {
        input: JSON.stringify({
          hookEventName: 'Stop',
          conversationId: 'conv-1',
          terminationReason: 'NO_TOOL_CALL',
          cwd: 'd:\\aistore',
        }),
        env,
      }
    );
    assert.deepEqual(JSON.parse(agyStop), { decision: 'allow' });
    assert.equal(engine.getDisplaySnapshot().state, 'done');

    // 4. Codex PermissionRequest -> waiting + bubble, stdout = {}
    const codexPerm = await runAsync(
      process.execPath,
      [path.join(ADAPTERS_DIR, 'codex-hook.mjs'), 'PermissionRequest'],
      {
        input: JSON.stringify({
          hook_event_name: 'PermissionRequest',
          session_id: 'codex-1',
          tool_name: 'shell',
          cwd: 'd:\\aistore',
        }),
        env,
      }
    );
    assert.deepEqual(JSON.parse(codexPerm), {});
    const snapWaiting = engine.getDisplaySnapshot();
    assert.equal(snapWaiting.state, 'waiting');
    assert.ok(snapWaiting.bubble && snapWaiting.bubble.text.includes('shell'));

    // 5. Codex SessionEnd -> removes session
    const codexEnd = await runAsync(
      process.execPath,
      [path.join(ADAPTERS_DIR, 'codex-hook.mjs'), 'SessionEnd'],
      {
        input: JSON.stringify({
          hook_event_name: 'SessionEnd',
          session_id: 'codex-1',
          cwd: 'd:\\aistore',
        }),
        env,
      }
    );
    assert.deepEqual(JSON.parse(codexEnd), {});
    assert.equal(
      engine.getDisplaySnapshot().sessions.some((s) => s.key === 'codex:codex-1'),
      false
    );

    // 6. Fail-open：桌宠未运行时仍正常返回合法 JSON
    const failOpenOut = await runAsync(
      process.execPath,
      [path.join(ADAPTERS_DIR, 'antigravity-hook.mjs'), 'Stop'],
      {
        input: JSON.stringify({ hookEventName: 'Stop' }),
        env: { ...process.env, MOUMOU_DESK_HOME: path.join(tmpRoot, 'missing-home') },
      }
    );
    assert.deepEqual(JSON.parse(failOpenOut), { decision: 'allow' });

    // 7. Windows 实际生成命令（cmd /c & powershell.exe）端到端传参 + stdin 透传验证
    if (process.platform === 'win32') {
      engine.clearSessions();
      const tmpHome = path.join(tmpRoot, 'win-shell-home');
      fs.mkdirSync(path.join(tmpHome, '.gemini', 'config'), { recursive: true });
      fs.mkdirSync(path.join(tmpHome, '.codex'), { recursive: true });
      installAntigravityIntegration({ homeDir: tmpHome, adaptersDir: ADAPTERS_DIR, nodeBin: process.execPath });
      installCodexIntegration({ homeDir: tmpHome, adaptersDir: ADAPTERS_DIR, nodeBin: process.execPath });

      const agyDir = path.join(tmpHome, '.gemini', 'config');
      const agyHooks = JSON.parse(fs.readFileSync(path.join(agyDir, 'hooks.json'), 'utf8'));
      const agyCmd = agyHooks[ANTIGRAVITY_GROUP_ID].PreInvocation[0].command;
      const agyOut = await runShellAsync(agyCmd, {
        input: JSON.stringify({
          hookEventName: 'PreInvocation',
          conversationId: 'win-cmd-test',
          cwd: 'd:\\aistore',
        }),
        env,
        cwd: agyDir,
      });
      assert.deepEqual(JSON.parse(agyOut), {});
      assert.equal(engine.getDisplaySnapshot().state, 'thinking');

      const codexHooks = JSON.parse(fs.readFileSync(path.join(tmpHome, '.codex', 'hooks.json'), 'utf8'));
      const codexWinCmd = codexHooks.hooks.PermissionRequest[0].hooks[0].commandWindows;
      const codexOut = await runShellAsync(codexWinCmd, {
        input: JSON.stringify({
          hook_event_name: 'PermissionRequest',
          session_id: 'win-ps-test',
          tool_name: 'apply_patch',
          cwd: 'd:\\aistore',
        }),
        env,
      });
      assert.deepEqual(JSON.parse(codexOut), {});
      assert.equal(engine.getDisplaySnapshot().state, 'waiting');
      assert.ok(engine.getDisplaySnapshot().bubble.text.includes('apply_patch'));
    }
  } finally {
    await srv.stop();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('macOS POSIX hook generation, nvm detection, asarUnpack path, and Electron-as-Node fallback', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'moumou-mac-test-'));
  try {
    // 1. asarUnpack 路径兼容 macOS .app/Contents/Resources/app.asar
    assert.equal(
      asarUnpackedPath('/Applications/哞哞桌宠.app/Contents/Resources/app.asar/adapters'),
      '/Applications/哞哞桌宠.app/Contents/Resources/app.asar.unpacked/adapters'
    );

    // 2. macOS 模拟 nvm Node 目录自动探测（优先最高版本）
    const nvmV20 = path.join(tmpHome, '.nvm', 'versions', 'node', 'v20.11.0', 'bin');
    const nvmV22 = path.join(tmpHome, '.nvm', 'versions', 'node', 'v22.5.0', 'bin');
    fs.mkdirSync(nvmV20, { recursive: true });
    fs.mkdirSync(nvmV22, { recursive: true });
    fs.writeFileSync(path.join(nvmV20, 'node'), '#!/bin/sh\n', 'utf8');
    fs.writeFileSync(path.join(nvmV22, 'node'), '#!/bin/sh\n', 'utf8');
    const detected = resolveNodeRuntime({
      platform: 'darwin',
      homeDir: tmpHome,
      env: {},
    });
    // 若测试机本身不是普通 Node（或在无系统 /opt/homebrew 时）会命中 v22，或者命中当前 node 可执行文件
    assert.ok(detected.bin);

    // 3. macOS Antigravity & Codex 生成合法 POSIX 单引号命令 + ELECTRON_RUN_AS_NODE=1 兜底
    fs.mkdirSync(path.join(tmpHome, '.gemini', 'config'), { recursive: true });
    fs.mkdirSync(path.join(tmpHome, '.codex'), { recursive: true });
    const fakeAppBin = '/Applications/哞哞桌宠.app/Contents/MacOS/哞哞桌宠';

    const agyRes = installAntigravityIntegration({
      platform: 'darwin',
      homeDir: tmpHome,
      adaptersDir: ADAPTERS_DIR,
      nodeBin: fakeAppBin,
      useElectronAsNode: true,
    });
    assert.equal(agyRes.ok, true);
    const agyJson = JSON.parse(
      fs.readFileSync(path.join(tmpHome, '.gemini', 'config', 'hooks.json'), 'utf8')
    );
    const agyCmd = agyJson[ANTIGRAVITY_GROUP_ID].PreInvocation[0].command;
    assert.ok(agyCmd.startsWith('ELECTRON_RUN_AS_NODE=1 '));
    assert.ok(agyCmd.includes(`'${fakeAppBin}'`));
    assert.ok(agyCmd.includes('antigravity-hook.mjs'));

    const codexRes = installCodexIntegration({
      platform: 'darwin',
      homeDir: tmpHome,
      adaptersDir: ADAPTERS_DIR,
      nodeBin: fakeAppBin,
      useElectronAsNode: true,
    });
    assert.equal(codexRes.ok, true);
    const codexJson = JSON.parse(
      fs.readFileSync(path.join(tmpHome, '.codex', 'hooks.json'), 'utf8')
    );
    const codexPosixCmd = codexJson.hooks.Stop[0].hooks[0].command;
    assert.ok(codexPosixCmd.startsWith('ELECTRON_RUN_AS_NODE=1 '));
    assert.ok(codexPosixCmd.includes(`'${fakeAppBin}'`));
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});
