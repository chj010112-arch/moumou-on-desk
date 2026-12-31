#!/usr/bin/env node
/**
 * macOS 打包产物（.dmg + .app）全自动实机端到端冒烟测试：
 * 1. 校验 arm64 与 x64 两份 .dmg 均存在且体积正常；
 * 2. hdiutil 挂载 arm64 .dmg，校验 .app 结构、Info.plist(LSUIElement)、asarUnpack 与 browser-extension；
 * 3. 检查代码签名状态（codesign -dvv / --verify）；
 * 4. 真实启动打包后的 哞哞桌宠.app，验证 runtime.json、GET /health、零渲染器 JS 异常；
 * 5. 分别用系统 node 与 ELECTRON_RUN_AS_NODE=1（打包 .app 内置运行时兜底）执行 Antigravity & Codex Hook，
 *    验证标准 JSON stdout 输出以及活体桌宠 GET /state 实时状态切换（thinking / waiting / done）。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile, execFileSync, spawn } from 'node:child_process';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

function runExec(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(cmd, args, { encoding: 'utf8', timeout: 15000, ...opts }, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout;
        err.stderr = stderr;
        reject(err);
        return;
      }
      resolve({ stdout: stdout || '', stderr: stderr || '' });
    });
    if (opts.input !== undefined && child.stdin) {
      child.stdin.end(opts.input);
    }
  });
}

async function waitForHealth(runtimePath, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(runtimePath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(runtimePath, 'utf8'));
        if (meta && meta.app === 'moumou-on-desk' && Number.isInteger(meta.port)) {
          const res = await fetch(`http://127.0.0.1:${meta.port}/health`);
          if (res.ok) {
            const json = await res.json();
            if (json && json.ok) return { port: meta.port, health: json };
          }
        }
      } catch {
        // retry until ready
      }
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for packaged macOS app health at ${runtimePath}`);
}

async function main() {
  if (process.platform !== 'darwin') {
    console.log('[smoke-macos] Skipping on non-macOS host:', process.platform);
    return;
  }

  const files = fs.readdirSync(DIST_DIR);
  const arm64Dmg = files.find((f) => /^MouMou-on-Desk-.*-arm64\.dmg$/i.test(f));
  const x64Dmg = files.find((f) => /^MouMou-on-Desk-.*-x64\.dmg$/i.test(f));
  assert.ok(arm64Dmg, `Missing arm64 .dmg in ${DIST_DIR}: ${files.join(', ')}`);
  assert.ok(x64Dmg, `Missing x64 .dmg in ${DIST_DIR}: ${files.join(', ')}`);

  const arm64Path = path.join(DIST_DIR, arm64Dmg);
  const x64Path = path.join(DIST_DIR, x64Dmg);
  const arm64MB = (fs.statSync(arm64Path).size / 1024 / 1024).toFixed(2);
  const x64MB = (fs.statSync(x64Path).size / 1024 / 1024).toFixed(2);
  console.log(`[smoke-macos] Found installers: ${arm64Dmg} (${arm64MB} MB), ${x64Dmg} (${x64MB} MB)`);
  assert.ok(fs.statSync(arm64Path).size > 50 * 1024 * 1024, 'arm64 dmg unexpectedly small');
  assert.ok(fs.statSync(x64Path).size > 50 * 1024 * 1024, 'x64 dmg unexpectedly small');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'moumou-mac-smoke-'));
  const mountDir = path.join(tmpRoot, 'mnt');
  const appCopyDir = path.join(tmpRoot, 'Applications');
  const deskHome = path.join(tmpRoot, 'desk-home');
  const userDataDir = path.join(tmpRoot, 'user-data');
  fs.mkdirSync(mountDir, { recursive: true });
  fs.mkdirSync(appCopyDir, { recursive: true });
  fs.mkdirSync(deskHome, { recursive: true });

  let mounted = false;
  let appProc = null;

  try {
    // 1. 挂载 arm64 .dmg 并复制到临时目录（模拟拖入 /Applications）
    console.log(`[smoke-macos] Mounting ${arm64Path}...`);
    execFileSync('hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mountDir, arm64Path], {
      stdio: 'inherit',
    });
    mounted = true;

    const mountedEntries = fs.readdirSync(mountDir);
    const appName = mountedEntries.find((name) => name.endsWith('.app'));
    assert.ok(appName, `No .app bundle found inside DMG: ${mountedEntries.join(', ')}`);
    const srcApp = path.join(mountDir, appName);
    const appPath = path.join(appCopyDir, appName);
    execFileSync('ditto', [srcApp, appPath], { stdio: 'inherit' });
    console.log(`[smoke-macos] Copied ${appName} -> ${appPath}`);

    // 2. 校验打包目录结构与 Info.plist
    const macOsDir = path.join(appPath, 'Contents', 'MacOS');
    const binName = fs.readdirSync(macOsDir)[0];
    assert.ok(binName, 'Missing executable inside Contents/MacOS');
    const appBin = path.join(macOsDir, binName);
    const resourcesDir = path.join(appPath, 'Contents', 'Resources');
    const asarPath = path.join(resourcesDir, 'app.asar');
    const unpackedAdapters = path.join(resourcesDir, 'app.asar.unpacked', 'adapters');
    const agyHook = path.join(unpackedAdapters, 'antigravity-hook.mjs');
    const codexHook = path.join(unpackedAdapters, 'codex-hook.mjs');
    const extManifest = path.join(resourcesDir, 'browser-extension', 'manifest.json');
    const presetExample = path.join(resourcesDir, 'preset.example.json');
    const infoPlist = path.join(appPath, 'Contents', 'Info.plist');

    for (const reqPath of [appBin, asarPath, agyHook, codexHook, extManifest, presetExample, infoPlist]) {
      assert.ok(fs.existsSync(reqPath), `Missing required packaged file: ${reqPath}`);
    }
    const plistText = fs.readFileSync(infoPlist, 'utf8');
    assert.match(plistText, /<key>LSUIElement<\/key>\s*<true\/>/, 'Info.plist missing LSUIElement=true');
    console.log('[smoke-macos] Bundle layout & Info.plist (LSUIElement=true) verified.');

    // 3. 校验代码签名（Arm64 要求有效签名或 ad-hoc 签名）
    try {
      const verifyRes = await runExec('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath]);
      console.log('[smoke-macos] codesign --verify PASSED:\n', (verifyRes.stderr || verifyRes.stdout).trim());
    } catch (err) {
      console.error('[smoke-macos] codesign --verify FAILED:\n', err.stderr || err.stdout || err.message);
      throw err;
    }

    // 4. 真实拉起打包后的 .app 二进制并检查 /health
    console.log(`[smoke-macos] Launching packaged app: ${appBin}`);
    const logs = [];
    appProc = spawn(appBin, [`--user-data-dir=${userDataDir}`, '--enable-logging'], {
      env: {
        ...process.env,
        MOUMOU_DESK_HOME: deskHome,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    appProc.stdout.on('data', (d) => logs.push(d.toString('utf8')));
    appProc.stderr.on('data', (d) => logs.push(d.toString('utf8')));

    let earlyExit = null;
    appProc.once('exit', (code, signal) => {
      earlyExit = { code, signal };
    });

    const runtimePath = path.join(deskHome, 'runtime.json');
    const { port, health } = await waitForHealth(runtimePath, 20000);
    assert.equal(earlyExit, null, `App exited unexpectedly: ${JSON.stringify(earlyExit)}`);
    assert.equal(health.ok, true);
    assert.equal(health.app, 'moumou-on-desk');
    console.log(`[smoke-macos] App healthy on 127.0.0.1:${port} ->`, JSON.stringify(health));

    // 等待 1.5s 确保 pet.html 渲染器完整加载
    await new Promise((r) => setTimeout(r, 1500));

    // 5. Hook 端到端测试 A：使用系统 Node 执行 Antigravity PreInvocation -> thinking
    const agyThink = await runExec(process.execPath, [agyHook, 'PreInvocation'], {
      input: JSON.stringify({
        hookEventName: 'PreInvocation',
        conversationId: 'mac-smoke-1',
        cwd: '/Users/demo/project',
      }),
      env: { ...process.env, MOUMOU_DESK_HOME: deskHome },
    });
    assert.deepEqual(JSON.parse(agyThink.stdout.trim()), {});
    const state1 = await (await fetch(`http://127.0.0.1:${port}/state`)).json();
    assert.equal(state1.state, 'thinking', `Expected thinking, got ${state1.state}`);
    console.log('[smoke-macos] System node + Antigravity PreInvocation -> thinking OK');

    // 6. Hook 端到端测试 B：使用打包 .app 内置运行时（ELECTRON_RUN_AS_NODE=1）执行 Codex PermissionRequest -> waiting
    const codexWait = await runExec(appBin, [codexHook, 'PermissionRequest'], {
      input: JSON.stringify({
        hook_event_name: 'PermissionRequest',
        session_id: 'mac-codex-1',
        tool_name: 'shell',
        cwd: '/Users/demo/project',
      }),
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', MOUMOU_DESK_HOME: deskHome },
    });
    assert.deepEqual(JSON.parse(codexWait.stdout.trim()), {});
    const state2 = await (await fetch(`http://127.0.0.1:${port}/state`)).json();
    assert.equal(state2.state, 'waiting', `Expected waiting, got ${state2.state}`);
    assert.ok(state2.bubble && state2.bubble.text.includes('shell'), 'Missing waiting bubble text');
    console.log('[smoke-macos] ELECTRON_RUN_AS_NODE=1 + Codex PermissionRequest -> waiting OK');

    // 7. Hook 端到端测试 C：使用 ELECTRON_RUN_AS_NODE=1 执行 Antigravity Stop -> {"decision":"allow"}
    const agyStop = await runExec(appBin, [agyHook, 'Stop'], {
      input: JSON.stringify({
        hookEventName: 'Stop',
        conversationId: 'mac-smoke-1',
        terminationReason: 'NO_TOOL_CALL',
        cwd: '/Users/demo/project',
      }),
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', MOUMOU_DESK_HOME: deskHome },
    });
    assert.deepEqual(JSON.parse(agyStop.stdout.trim()), { decision: 'allow' });
    console.log('[smoke-macos] ELECTRON_RUN_AS_NODE=1 + Antigravity Stop -> {"decision":"allow"} OK');

    // 8. 检查渲染器日志无致命 JS 异常
    const fullLog = logs.join('');
    const fatalMatch = fullLog.match(/(Uncaught\s+\w*Error|failed to load|Cannot find module)/i);
    assert.equal(fatalMatch, null, `Found fatal error in Electron logs: ${fatalMatch?.[0]}\n${fullLog.slice(-1500)}`);
    console.log('[smoke-macos] Electron logs clean (zero uncaught JS/load errors).');
    console.log('[smoke-macos] ALL MACOS SMOKE CHECKS PASSED!');
  } finally {
    if (appProc && appProc.exitCode === null) {
      appProc.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 800));
      if (appProc.exitCode === null) appProc.kill('SIGKILL');
    }
    if (mounted) {
      try {
        execFileSync('hdiutil', ['detach', mountDir, '-force'], { stdio: 'ignore' });
      } catch {
        // ignore
      }
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[smoke-macos] FAILED:', err);
  process.exit(1);
});
