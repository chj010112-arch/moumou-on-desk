#!/usr/bin/env node
/**
 * 哞哞桌宠 · Codex 生命周期 Hook 适配器（只读状态同步，始终 fail-open）
 *
 * 兼容 ~/.codex/hooks.json 标准事件：
 * SessionStart / UserPromptSubmit / PreToolUse / PostToolUse / PermissionRequest /
 * PreCompact / PostCompact / SubagentStart / SubagentStop / Stop / Interrupt / SessionEnd
 *
 * 始终在 stdout 输出 `{}` 并以 0 退出，不接管也不阻塞 Codex 原生审批与工具执行。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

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

function mapCodexToolState(toolName) {
  const lower = String(toolName || '').trim().toLowerCase();
  if (!lower) return 'working';
  if (/(read|view|cat|open_file|inspect)/.test(lower)) return 'reading';
  if (/(search|grep|find|glob|list|web|browser|fetch)/.test(lower)) return 'searching';
  return 'working';
}

function extractSessionId(input, fallbackName) {
  const direct =
    input?.session_id ||
    input?.sessionId ||
    input?.thread_id ||
    input?.threadId ||
    input?.conversation_id ||
    '';
  if (direct) return String(direct).slice(0, 80);

  const transcript = String(input?.transcript_path || input?.transcriptPath || '');
  if (transcript) {
    const base = path.basename(transcript, path.extname(transcript));
    if (base) return base.slice(0, 80);
  }
  return String(fallbackName || 'default').slice(0, 80);
}

function mapCodexPayload(input, argvEvent) {
  const eventName = String(
    input?.hook_event_name || input?.hookEventName || input?.event || argvEvent || ''
  ).trim();
  if (!eventName) return null;

  const cwd = String(input?.cwd || input?.workspace || '').trim();
  const projectName = cwd ? path.basename(cwd) : 'Codex';
  const sessionId = extractSessionId(input, projectName);
  const toolName = String(input?.tool_name || input?.toolName || '').trim();

  if (eventName === 'SessionEnd') {
    return {
      source: 'codex',
      sessionId,
      event: 'SessionEnd',
      remove: true,
    };
  }

  let state = 'working';
  let message = '';
  let autoRevertMs;

  if (eventName === 'SessionStart' || eventName === 'Interrupt') {
    state = 'idle';
  } else if (eventName === 'UserPromptSubmit') {
    state = 'thinking';
  } else if (eventName === 'PermissionRequest') {
    state = 'waiting';
    message = toolName
      ? `Codex 请求确认工具权限：${toolName}`
      : `Codex（${projectName}）正在等你确认操作`;
  } else if (eventName === 'PreToolUse' || eventName === 'PostToolUse') {
    state = mapCodexToolState(toolName);
  } else if (eventName === 'PreCompact' || eventName === 'PostCompact') {
    state = 'reading';
  } else if (eventName === 'SubagentStart' || eventName === 'SubagentStop') {
    state = 'working';
  } else if (eventName === 'Stop') {
    state = 'done';
    autoRevertMs = 4200;
  } else {
    state = 'working';
  }

  return {
    source: 'codex',
    sessionId,
    state,
    event: eventName,
    title: `Codex · ${projectName}`,
    toolName,
    message,
    ...(autoRevertMs !== undefined ? { autoRevertMs } : {}),
  };
}

async function main() {
  try {
    const argvEvent = process.argv[2] || '';
    const raw = (await readStdin()).trim();
    let input = {};
    if (raw) {
      try {
        input = JSON.parse(raw);
      } catch {
        input = {};
      }
    }

    const body = mapCodexPayload(input, argvEvent);
    if (body) {
      const port = getRuntimePort();
      if (port) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 600);
        try {
          await fetch(`http://127.0.0.1:${port}/state`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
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

  process.stdout.write('{}\n');
}

main().catch(() => {
  process.stdout.write('{}\n');
});
