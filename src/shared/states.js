'use strict';

/**
 * 哞哞 3D 盲盒全身 14 套高清透明 PNG（512x512）与桌宠逻辑状态的单一真源定义。
 * 所有姿势图对应 assets/poses/*.png。
 */
const POSES = Object.freeze({
  idle: 'idle.png',
  wave: 'wave.png',
  thinking: 'thinking.png',
  reading: 'reading.png',
  searching: 'searching.png',
  working: 'working.png',
  waiting: 'waiting.png',
  brief: 'brief.png',
  celebrate: 'celebrate.png',
  error: 'error.png',
  sleeping: 'sleeping.png',
  drag: 'drag.png',
  listening: 'listening.png',
  miniPeek: 'mini-peek.png',
});

/**
 * 逻辑状态定义：
 * - priority: 多会话并行时数值越大优先级越高
 * - autoRevertMs: 瞬态状态自动回到 idle 的毫秒数（0 表示持续保持，直到新事件或会话过期）
 * - tone: 气泡/角标语义色
 * - sound: 可选提示音类型
 */
const STATES = Object.freeze({
  sleeping: {
    id: 'sleeping',
    label: '趴卧安睡',
    pose: POSES.sleeping,
    motion: 'sleep',
    priority: 5,
    autoRevertMs: 0,
    tone: 'muted',
    badge: 'Zzz',
  },
  idle: {
    id: 'idle',
    label: '待机陪伴',
    pose: POSES.idle,
    motion: 'breathe',
    priority: 10,
    autoRevertMs: 0,
    tone: 'neutral',
    badge: '',
  },
  drafting: {
    id: 'drafting',
    label: '等你发来',
    pose: POSES.wave,
    motion: 'lift',
    priority: 25,
    autoRevertMs: 0,
    tone: 'info',
    badge: '...',
  },
  listening: {
    id: 'listening',
    label: '侧耳倾听',
    pose: POSES.listening,
    motion: 'listen',
    priority: 35,
    autoRevertMs: 0,
    tone: 'info',
    badge: '听',
  },
  thinking: {
    id: 'thinking',
    label: '认真思考',
    pose: POSES.thinking,
    motion: 'think',
    priority: 45,
    autoRevertMs: 0,
    tone: 'info',
    badge: '想',
  },
  reading: {
    id: 'reading',
    label: '捧书查阅',
    pose: POSES.reading,
    motion: 'read',
    priority: 55,
    autoRevertMs: 0,
    tone: 'info',
    badge: '查',
  },
  searching: {
    id: 'searching',
    label: '放大镜检索',
    pose: POSES.searching,
    motion: 'search',
    priority: 60,
    autoRevertMs: 0,
    tone: 'info',
    badge: '搜',
  },
  working: {
    id: 'working',
    label: '拿笔记录中',
    pose: POSES.working,
    motion: 'write',
    priority: 65,
    autoRevertMs: 0,
    tone: 'brand',
    badge: '忙',
  },
  done: {
    id: 'done',
    label: '处理完成',
    pose: POSES.wave,
    motion: 'hop',
    priority: 75,
    autoRevertMs: 5500,
    tone: 'success',
    badge: '好',
    sound: 'done',
  },
  celebrate: {
    id: 'celebrate',
    label: '大功告成',
    pose: POSES.celebrate,
    motion: 'celebrate',
    priority: 80,
    autoRevertMs: 6500,
    tone: 'success',
    badge: '耶',
    sound: 'done',
  },
  brief: {
    id: 'brief',
    label: '有新简报',
    pose: POSES.brief,
    motion: 'lift',
    priority: 85,
    autoRevertMs: 8000,
    tone: 'brand',
    badge: '报',
    sound: 'notify',
  },
  error: {
    id: 'error',
    label: '遇到异常',
    pose: POSES.error,
    motion: 'shake',
    priority: 90,
    autoRevertMs: 7500,
    tone: 'danger',
    badge: '!',
    sound: 'alert',
  },
  waiting: {
    id: 'waiting',
    label: '等你确认',
    pose: POSES.waiting,
    motion: 'alert',
    priority: 100,
    autoRevertMs: 0,
    tone: 'warning',
    badge: '?',
    sound: 'alert',
  },
});

const STATE_ALIASES = Object.freeze({
  sleep: 'sleeping',
  dozing: 'sleeping',
  dnd: 'sleeping',
  ready: 'idle',
  stopped: 'idle',
  input: 'drafting',
  typing: 'working',
  building: 'working',
  executing: 'working',
  juggling: 'working',
  sweeping: 'working',
  carrying: 'working',
  replying: 'working',
  query: 'searching',
  tool: 'searching',
  knowledge: 'reading',
  attention: 'done',
  happy: 'celebrate',
  delivered: 'celebrate',
  notification: 'brief',
  notify: 'brief',
  approval: 'waiting',
  permission: 'waiting',
  confirm: 'waiting',
  failed: 'error',
  fail: 'error',
});

const EVENT_TO_STATE = Object.freeze({
  SessionStart: 'idle',
  UserPromptSubmit: 'thinking',
  PreToolUse: 'searching',
  PostToolUse: 'working',
  PostToolUseFailure: 'error',
  SubagentStart: 'working',
  SubagentStop: 'working',
  PreCompact: 'reading',
  PostCompact: 'done',
  PermissionRequest: 'waiting',
  Notification: 'brief',
  Stop: 'done',
  StopFailure: 'error',
});

const IDLE_QUIPS = Object.freeze([
  '哞～有什么需要我帮忙的吗？',
  '我一直在这儿陪着你呢！',
  '喝口水歇一会，眼睛也要放松哦～',
  '需要查资料或发提醒随时叫我！',
  '今天状态满满，一起加油哞～',
  '拖我去屏幕边缘，我还会扒边探头哦！',
]);

const POKE_QUIPS = Object.freeze([
  '哎呀别戳啦，耳朵都要垂下来咯～',
  '哞哞！再戳我就要躲去屏幕边边啦！',
  '好痒好痒，我可是在认真值班呢！',
]);

function normalizeStateName(rawState, rawEvent) {
  if (typeof rawState === 'string' && rawState.trim()) {
    const key = rawState.trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(STATES, key)) return key;
    if (Object.prototype.hasOwnProperty.call(STATE_ALIASES, key)) return STATE_ALIASES[key];
  }
  if (typeof rawEvent === 'string' && rawEvent.trim()) {
    const ev = rawEvent.trim();
    if (Object.prototype.hasOwnProperty.call(EVENT_TO_STATE, ev)) return EVENT_TO_STATE[ev];
  }
  return null;
}

function getStateMeta(stateId) {
  return STATES[stateId] || STATES.idle;
}

module.exports = {
  POSES,
  STATES,
  STATE_ALIASES,
  EVENT_TO_STATE,
  IDLE_QUIPS,
  POKE_QUIPS,
  normalizeStateName,
  getStateMeta,
};
