'use strict';

/**
 * 纯函数模块：
 * 1. 解析 aistore / AI SDK UI Message SSE 事件行 -> 桌宠状态
 * 2. 从 /api/main/thread 响应中提取最新一条主动推送简报的纯文本摘要
 */

const READING_TOOLS = new Set(['read_knowledge_doc']);
const SEARCHING_TOOLS = new Set([
  'query_store_db',
  'query_product_catalog',
  'web_search',
  'search_customers',
]);
const DELIVERABLE_TOOLS = new Set(['export_excel', 'present_ui_card']);

/**
 * 规范化用户输入的站点 URL，仅允许 http/https，移除尾斜杠。
 */
function normalizeSiteUrl(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const u = new URL(withProto);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return '';
  }
}

/**
 * 解析单条 SSE data payload（JSON 字符串），返回对应的桌宠状态变更指令或 null。
 * 绝不提取或转发用户/AI 的聊天正文内容，仅识别生命周期阶段与工具名。
 */
function classifyChatStreamChunk(dataStr) {
  const trimmed = String(dataStr || '').trim();
  if (!trimmed) return null;
  if (trimmed === '[DONE]') return { state: 'done', phase: 'done' };

  let obj;
  try {
    obj = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== 'object') return null;

  const type = String(obj.type || '');
  if (type === 'error') {
    return { state: 'error', phase: 'error' };
  }
  if (type === 'tool-approval-request') {
    return { state: 'waiting', phase: 'approval', toolName: String(obj.toolName || '') };
  }
  if (type === 'tool-input-start' || type === 'tool-input-available') {
    const toolName = String(obj.toolName || '');
    if (READING_TOOLS.has(toolName)) {
      return { state: 'reading', phase: 'tool', toolName };
    }
    if (SEARCHING_TOOLS.has(toolName)) {
      return { state: 'searching', phase: 'tool', toolName };
    }
    return {
      state: 'working',
      phase: 'tool',
      toolName,
      deliverable: DELIVERABLE_TOOLS.has(toolName),
    };
  }
  if (type === 'tool-output-available') {
    const toolName = String(obj.toolName || '');
    if (DELIVERABLE_TOOLS.has(toolName)) {
      return { state: 'working', phase: 'tool-done', toolName, deliverable: true };
    }
    return null;
  }
  if (type === 'text-delta' || type === 'text-start') {
    return { state: 'working', phase: 'replying' };
  }
  if (type === 'reasoning-delta' || type === 'reasoning-start') {
    return { state: 'thinking', phase: 'reasoning' };
  }
  if (type === 'finish') {
    return { state: 'done', phase: 'finish' };
  }
  return null;
}

/**
 * 从 /api/main/thread 返回体提取最新主动消息（agent-proactive）的简短摘要文本。
 */
function extractLatestProactiveSummary(threadPayload) {
  const messages = threadPayload?.thread?.messages;
  if (!Array.isArray(messages) || messages.length === 0) return null;

  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg?.metadata?.origin !== 'agent-proactive') continue;
    const parts = Array.isArray(msg.parts) ? msg.parts : [];
    const textPieces = parts
      .filter((p) => p && p.type === 'text' && typeof p.text === 'string')
      .map((p) => p.text.trim())
      .filter(Boolean);
    const fullText = textPieces
      .join(' ')
      .replace(/[#>*`_\-\[\]()]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const summary = fullText
      ? fullText.length > 76
        ? `${fullText.slice(0, 75)}…`
        : fullText
      : '收到一条新的主动简报或跟进提醒，点击查看详情～';
    return {
      messageId: String(msg.id || ''),
      createdAt: String(msg.metadata?.createdAt || ''),
      summary,
    };
  }
  return null;
}

module.exports = {
  normalizeSiteUrl,
  classifyChatStreamChunk,
  extractLatestProactiveSummary,
};
