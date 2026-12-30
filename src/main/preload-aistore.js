'use strict';

/**
 * 关联工作台窗口的只读 Preload 桥接器：
 * - 严格保持 contextIsolation: true，绝不向远端网页暴露任何 Node/Electron 能力
 * - 通过 window.postMessage 仅接收由主进程注入的只读 /api/chat 阶段事件，转发给桌宠状态机
 */
const { ipcRenderer } = require('electron');

const VALID_STATES = new Set([
  'idle',
  'thinking',
  'reading',
  'searching',
  'working',
  'waiting',
  'done',
  'celebrate',
  'error',
]);

window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  const data = event.data;
  if (!data || data.__moumouBridge !== 'chat-phase') return;
  if (!VALID_STATES.has(data.state)) return;
  ipcRenderer.send('aistore:chat-phase', {
    state: data.state,
    toolName: typeof data.toolName === 'string' ? data.toolName.slice(0, 64) : '',
  });
});
