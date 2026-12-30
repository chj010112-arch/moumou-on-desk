#!/usr/bin/env node
/**
 * 零依赖状态上报工具：读取 ~/.moumou-desk/runtime.json 自动发现端口并向哞哞桌宠发送状态或气泡。
 *
 * 用法示例：
 *   node adapters/send-state.mjs --state thinking --source aistore --title "主会话" --message "正在为你分析今日销售…"
 *   node adapters/send-state.mjs --bubble --title "跟进提醒" --message "王女士的 3 段奶粉预计 3 天后喝完" --tone warning
 *   node adapters/send-state.mjs --event SessionEnd --source aistore --session main
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      args[key] = true;
    } else {
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

function discoverPort() {
  const home = process.env.MOUMOU_DESK_HOME || path.join(os.homedir(), '.moumou-desk');
  const runtimePath = path.join(home, 'runtime.json');
  const raw = JSON.parse(fs.readFileSync(runtimePath, 'utf8'));
  if (raw.app !== 'moumou-on-desk' || !Number.isInteger(raw.port)) {
    throw new Error(`Invalid runtime.json at ${runtimePath}`);
  }
  return raw.port;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const port = args.port ? Number(args.port) : discoverPort();

  if (args.bubble) {
    const res = await fetch(`http://127.0.0.1:${port}/bubble`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: args.title || '哞哞提醒',
        text: args.message || args.text || '收到一条新消息～',
        tone: args.tone || 'brand',
        pose: args.pose || undefined,
        state: args.state || undefined,
        durationMs: args.duration ? Number(args.duration) : undefined,
        sound: args.sound || 'notify',
      }),
    });
    console.log(res.status, await res.text());
    return;
  }

  const res = await fetch(`http://127.0.0.1:${port}/state`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      source: args.source || 'cli',
      sessionId: args.session || 'default',
      state: args.state || undefined,
      event: args.event || undefined,
      title: args.title || undefined,
      toolName: args.tool || undefined,
      message: args.message || undefined,
    }),
  });
  console.log(res.status, await res.text());
}

main().catch((err) => {
  console.error('[moumou send-state]', err.message);
  process.exit(1);
});
