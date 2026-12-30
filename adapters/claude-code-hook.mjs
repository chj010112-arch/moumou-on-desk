#!/usr/bin/env node
/**
 * 可选：AI 编程工具 Hook 桥接脚本（兼容 Claude Code / 通用 Hook JSON stdin 格式）。
 * 始终 fail-open（桌宠未启动时静默退出 code 0，绝不阻塞宿主的正常工作流）。
 *
 * 在 Claude Code 的 ~/.claude/settings.json 中可按需配置：
 *   "command": "node <你的项目路径>/adapters/claude-code-hook.mjs"
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function readStdin() {
  return new Promise((resolve) => {
    const chunks = [];
    process.stdin.on('data', (c) => chunks.push(c));
    process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    process.stdin.on('error', () => resolve(''));
    setTimeout(() => resolve(Buffer.concat(chunks).toString('utf8')), 300);
  });
}

function getRuntimePort() {
  try {
    const home = process.env.MOUMOU_DESK_HOME || path.join(os.homedir(), '.moumou-desk');
    const meta = JSON.parse(fs.readFileSync(path.join(home, 'runtime.json'), 'utf8'));
    if (meta.app === 'moumou-on-desk' && Number.isInteger(meta.port)) return meta.port;
  } catch {
    return null;
  }
  return null;
}

async function main() {
  const port = getRuntimePort();
  if (!port) return;

  const raw = (await readStdin()).trim();
  if (!raw) return;

  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    return;
  }

  const eventName = input.hook_event_name || input.event || '';
  if (!eventName) return;

  const cwdName = input.cwd ? path.basename(input.cwd) : 'coding';
  const payload = {
    source: input.agent_id || 'claude-code',
    sessionId: input.session_id || cwdName,
    event: eventName,
    title: input.session_title || cwdName,
    toolName: input.tool_name || '',
    message:
      eventName === 'PermissionRequest'
        ? `工具 ${input.tool_name || '操作'} 正在等你授权确认`
        : eventName === 'Stop'
          ? `${cwdName} 本轮任务已完成`
          : '',
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 800);
  try {
    await fetch(`http://127.0.0.1:${port}/state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch {
    // fail-open
  } finally {
    clearTimeout(timer);
  }
}

main().catch(() => {});
