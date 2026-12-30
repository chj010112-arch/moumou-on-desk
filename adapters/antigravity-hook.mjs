#!/usr/bin/env node
/**
 * 哞哞桌宠 · Antigravity 生命周期 Hook 适配器（只读状态同步，始终 fail-open）
 *
 * 严格遵循 Antigravity hooks.json 输入/输出契约：
 * - stdin: JSON（含 hookEventName / conversationId / workspacePaths / toolCall / terminationReason / error）
 * - stdout: 始终输出合法 JSON（Stop -> {"decision":"allow"}，PreToolUse -> {"decision":"ask"}，其余 -> {}）
 * - 任何异常或桌宠未启动时静默降级、永不阻塞 Antigravity 主流程
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const READ_TOOLS = new Set([
  'read_file',
  'view_file',
  'view_file_outline',
  'view_code_item',
  'read_terminal',
  'command_status',
  'read_resource',
]);

const SEARCH_TOOLS = new Set([
  'grep_search',
  'find_by_name',
  'list_dir',
  'search_web',
  'read_url_content',
  'search_marketplace',
  'list_resources',
  'browser',
]);

function fallbackStdout(eventName) {
  if (eventName === 'Stop') return JSON.stringify({ decision: 'allow' });
  if (eventName === 'PreToolUse') return JSON.stringify({ decision: 'ask' });
  return '{}';
}

function readStdin(timeoutMs = 250) {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) {
      resolve('');
      return;
    }
    const chunks = [];
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(Buffer.concat(chunks).toString('utf8'));
    };
    const timer = setTimeout(done, timeoutMs);
    process.stdin.on('data', (chunk) => chunks.push(chunk));
    process.stdin.on('end', done);
    process.stdin.on('error', done);
  });
}

function getRuntimePort() {
  try {
    const home = process.env.MOUMOU_DESK_HOME || path.join(os.homedir(), '.moumou-desk');
    const meta = JSON.parse(fs.readFileSync(path.join(home, 'runtime.json'), 'utf8'));
    if (meta && meta.app === 'moumou-on-desk' && Number.isInteger(meta.port)) {
      return meta.port;
    }
  } catch {
    return null;
  }
  return null;
}

function mapAntigravityToolState(toolName) {
  const lower = String(toolName || '').trim().toLowerCase();
  if (!lower) return 'working';
  if (READ_TOOLS.has(lower) || lower.startsWith('read_') || lower.startsWith('view_')) {
    return 'reading';
  }
  if (
    SEARCH_TOOLS.has(lower) ||
    lower.includes('search') ||
    lower.includes('grep') ||
    lower.includes('find') ||
    lower.includes('list_')
  ) {
    return 'searching';
  }
  return 'working';
}

function mapAntigravityPayload(input, argvEvent) {
  const eventName = String(
    input?.hookEventName || input?.hook_event_name || argvEvent || ''
  ).trim();
  if (!eventName) return null;

  const firstWorkspace = Array.isArray(input?.workspacePaths)
    ? input.workspacePaths.find((item) => typeof item === 'string' && item.trim())
    : '';
  const cwd = input?.cwd || firstWorkspace || '';
  const projectName = cwd ? path.basename(cwd) : 'Antigravity';
  const sessionId = String(input?.conversationId || projectName || 'default').slice(0, 80);
  const toolName = String(input?.toolCall?.name || input?.tool_name || '').trim();
  const hasError = Boolean(input?.error && String(input.error).trim());

  let state = 'working';
  let message = '';
  let autoRevertMs;

  if (eventName === 'SessionStart') {
    state = 'idle';
  } else if (eventName === 'PreInvocation') {
    state = 'thinking';
  } else if (eventName === 'PreToolUse') {
    state = mapAntigravityToolState(toolName);
  } else if (eventName === 'PostToolUse') {
    state = hasError ? 'error' : mapAntigravityToolState(toolName);
    if (hasError) {
      message = `${projectName} 工具执行遇到异常`;
      autoRevertMs = 4500;
    }
  } else if (eventName === 'PostInvocation') {
    state = 'working';
  } else if (eventName === 'Stop') {
    const reason = String(input?.terminationReason || '').toUpperCase();
    if (reason === 'ERROR' || hasError) {
      state = 'error';
      message = `${projectName} 执行出现异常`;
      autoRevertMs = 5000;
    } else if (reason === 'USER_CANCELED') {
      state = 'idle';
    } else {
      state = 'done';
      autoRevertMs = 4200;
    }
  } else {
    return null;
  }

  return {
    eventName,
    body: {
      source: 'antigravity',
      sessionId,
      state,
      event: eventName,
      title: `Antigravity · ${projectName}`,
      toolName,
      message,
      ...(autoRevertMs !== undefined ? { autoRevertMs } : {}),
    },
  };
}

async function main() {
  const argvEvent = process.argv[2] || '';
  let resolvedEvent = argvEvent;
  try {
    const raw = (await readStdin()).trim();
    let input = {};
    if (raw) {
      try {
        input = JSON.parse(raw);
      } catch {
        input = {};
      }
    }
    const mapped = mapAntigravityPayload(input, argvEvent);
    if (mapped) {
      resolvedEvent = mapped.eventName;
      const port = getRuntimePort();
      if (port) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 600);
        try {
          await fetch(`http://127.0.0.1:${port}/state`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(mapped.body),
            signal: controller.signal,
          });
        } catch {
          // fail-open
        } finally {
          clearTimeout(timer);
        }
      }
    }
  } catch {
    // fail-open
  }

  process.stdout.write(`${fallbackStdout(resolvedEvent)}\n`);
}

main().catch(() => {
  process.stdout.write(`${fallbackStdout(process.argv[2] || '')}\n`);
});
