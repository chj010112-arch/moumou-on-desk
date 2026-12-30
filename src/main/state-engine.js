'use strict';

const { EventEmitter } = require('node:events');
const {
  POSES,
  STATES,
  IDLE_QUIPS,
  POKE_QUIPS,
  normalizeStateName,
  getStateMeta,
} = require('../shared/states');

const DEFAULT_SESSION_TTL_MS = 15 * 60 * 1000;
const DEFAULT_BUBBLE_MS = 5500;
const POKE_WINDOW_MS = 1800;

class PetStateEngine extends EventEmitter {
  constructor(options = {}) {
    super();
    this.now = typeof options.now === 'function' ? options.now : () => Date.now();
    this.sessionTtlMs = options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
    this.sleepTimeoutMs = (options.sleepTimeoutSec ?? 90) * 1000;
    this.dnd = Boolean(options.dnd);
    this.meetingUntil = 0;

    this.sessions = new Map();
    this.manualState = null; // { state, revertAt }
    this.reaction = null; // { pose, motion, label, until, keepPriority }
    this.bubble = null; // { id, title, text, tone, until, sticky }
    this.bubbleSeq = 0;
    this.quipIdx = 0;
    this.pokeIdx = 0;
    this.recentClicks = [];
    this.dragging = false;
    this.idleVariant = null; // { pose, until }
    this.lastActivityAt = this.now();
    this.lastSoundSeq = 0;
    this.lastSound = null;
  }

  setSleepTimeoutSec(sec) {
    this.sleepTimeoutMs = Math.max(0, Number(sec) || 0) * 1000;
    this.emitChange();
  }

  setDnd(enabled) {
    const next = Boolean(enabled);
    if (this.dnd === next && !this.meetingUntil) return;
    this.dnd = next;
    if (!next) {
      this.meetingUntil = 0;
      this.lastActivityAt = this.now();
    } else {
      this.bubble = null;
    }
    this.emitChange();
  }

  startMeetingMode(durationMinutes) {
    const ms = Math.max(1, Number(durationMinutes) || 30) * 60 * 1000;
    this.meetingUntil = this.now() + ms;
    this.dnd = true;
    this.bubble = null;
    this.emitChange();
  }

  isDndActive() {
    return this.dnd || (this.meetingUntil > 0 && this.now() < this.meetingUntil);
  }

  touchActivity() {
    const wasSleeping = this.getDisplaySnapshot().state === 'sleeping';
    this.lastActivityAt = this.now();
    if (wasSleeping && !this.isDndActive()) {
      this.reaction = {
        pose: POSES.wave,
        motion: 'lift',
        label: '醒来啦',
        until: this.now() + 950,
      };
      this.emitChange();
    }
  }

  setDragging(active) {
    const next = Boolean(active);
    if (this.dragging === next) return;
    this.dragging = next;
    this.lastActivityAt = this.now();
    if (!next) {
      this.reaction = {
        pose: POSES.idle,
        motion: 'hop',
        label: '站稳啦',
        until: this.now() + 650,
      };
    }
    this.emitChange();
  }

  /**
   * 外部或演示面板上报状态事件。
   */
  reportSessionState(payload) {
    const ts = this.now();
    const source = String(payload?.source || payload?.agent_id || 'external').trim().slice(0, 64) || 'external';
    const sessionId =
      String(payload?.sessionId || payload?.session_id || 'default').trim().slice(0, 96) || 'default';
    const key = `${source}:${sessionId}`;
    const rawEvent = typeof payload?.event === 'string' ? payload.event.trim() : '';

    if (rawEvent === 'SessionEnd' || payload?.remove === true) {
      const removed = this.sessions.delete(key);
      if (removed) this.emitChange();
      return { ok: true, removed, key, state: 'idle' };
    }

    const stateId = normalizeStateName(payload?.state, rawEvent);
    if (!stateId) {
      return { ok: false, error: `Unknown state or event: state=${payload?.state}, event=${rawEvent}` };
    }

    const meta = getStateMeta(stateId);
    const ttlMs = Number.isFinite(Number(payload?.ttlMs)) && Number(payload.ttlMs) > 0
      ? Math.min(Number(payload.ttlMs), 24 * 60 * 60 * 1000)
      : this.sessionTtlMs;

    const revertMs = Number.isFinite(Number(payload?.autoRevertMs))
      ? Math.max(0, Number(payload.autoRevertMs))
      : meta.autoRevertMs;

    const entry = {
      key,
      source,
      sessionId,
      title: typeof payload?.title === 'string'
        ? payload.title.trim().slice(0, 80)
        : typeof payload?.session_title === 'string'
          ? payload.session_title.trim().slice(0, 80)
          : '',
      toolName: typeof payload?.toolName === 'string'
        ? payload.toolName.trim().slice(0, 64)
        : typeof payload?.tool_name === 'string'
          ? payload.tool_name.trim().slice(0, 64)
          : '',
      message: typeof payload?.message === 'string' ? payload.message.trim().slice(0, 220) : '',
      state: stateId,
      event: rawEvent,
      updatedAt: ts,
      revertAt: revertMs > 0 ? ts + revertMs : 0,
      expiresAt: ts + ttlMs,
    };

    this.sessions.set(key, entry);
    this.manualState = null;
    this.lastActivityAt = ts;

    if (!this.isDndActive()) {
      if (entry.message) {
        this.pushBubble({
          title: entry.title || meta.label,
          text: entry.message,
          tone: meta.tone,
          durationMs: stateId === 'waiting' ? 0 : DEFAULT_BUBBLE_MS,
          sound: payload?.sound === false ? null : meta.sound || null,
        });
      } else if (meta.sound && payload?.sound !== false) {
        this.triggerSound(meta.sound);
      }
    }

    this.emitChange();
    return { ok: true, key, state: stateId, session: entry };
  }

  removeSession(key) {
    const removed = this.sessions.delete(key);
    if (removed) this.emitChange();
    return removed;
  }

  clearSessions() {
    this.sessions.clear();
    this.manualState = null;
    this.emitChange();
  }

  /**
   * 控制台手动预览某个状态。
   */
  setManualPreviewState(rawState, message) {
    const stateId = normalizeStateName(rawState);
    if (!stateId) return { ok: false, error: `Unknown state: ${rawState}` };
    const ts = this.now();
    const meta = getStateMeta(stateId);
    this.lastActivityAt = ts;
    if (stateId === 'idle') {
      this.manualState = null;
      this.reaction = null;
    } else if (stateId === 'sleeping') {
      this.manualState = { state: 'sleeping', revertAt: 0 };
    } else {
      this.manualState = {
        state: stateId,
        revertAt: meta.autoRevertMs > 0 ? ts + meta.autoRevertMs : 0,
      };
    }

    if (!this.isDndActive()) {
      if (message) {
        this.pushBubble({
          title: meta.label,
          text: String(message).slice(0, 220),
          tone: meta.tone,
          durationMs: stateId === 'waiting' ? 0 : DEFAULT_BUBBLE_MS,
          sound: meta.sound || null,
        });
      } else if (meta.sound) {
        this.triggerSound(meta.sound);
      }
    }

    this.emitChange();
    return { ok: true, state: stateId };
  }

  pushBubble(options = {}) {
    if (this.isDndActive() && !options.force) return null;
    const ts = this.now();
    const text = String(options.text || options.message || '').trim().slice(0, 260);
    if (!text) return null;
    const title = String(options.title || '').trim().slice(0, 64);
    const tone = ['neutral', 'info', 'brand', 'success', 'warning', 'danger'].includes(options.tone)
      ? options.tone
      : 'brand';
    const durationMs = Number.isFinite(Number(options.durationMs))
      ? Math.max(0, Math.min(Number(options.durationMs), 60_000))
      : DEFAULT_BUBBLE_MS;

    this.bubbleSeq += 1;
    this.bubble = {
      id: this.bubbleSeq,
      title,
      text,
      tone,
      action: typeof options.action === 'string' ? options.action : '',
      sticky: durationMs === 0,
      until: durationMs > 0 ? ts + durationMs : 0,
    };

    if (options.pose && POSES[options.pose]) {
      this.reaction = {
        pose: POSES[options.pose],
        motion: 'lift',
        label: title || '新提醒',
        until: ts + Math.max(2200, Math.min(durationMs || 3200, 4500)),
      };
    } else if (options.state) {
      const normalized = normalizeStateName(options.state);
      if (normalized) {
        const meta = getStateMeta(normalized);
        this.reaction = {
          pose: meta.pose,
          motion: meta.motion,
          label: meta.label,
          until: ts + Math.max(2200, Math.min(durationMs || 3200, 4500)),
        };
      }
    }

    if (options.sound) {
      this.triggerSound(options.sound);
    }

    this.lastActivityAt = ts;
    this.emitChange();
    return this.bubble;
  }

  dismissBubble() {
    if (!this.bubble) return;
    this.bubble = null;
    this.emitChange();
  }

  triggerSound(kind) {
    this.lastSoundSeq += 1;
    this.lastSound = { seq: this.lastSoundSeq, kind };
  }

  /**
   * 单击桌宠的趣味互动（连点 4 下触发彩蛋）。
   */
  handlePetClick() {
    const ts = this.now();
    this.lastActivityAt = ts;
    this.recentClicks = this.recentClicks.filter((t) => ts - t <= POKE_WINDOW_MS);
    this.recentClicks.push(ts);

    if (this.isDndActive()) {
      // 免打扰下点击仅轻微提示如何唤醒
      this.pushBubble({
        title: '免打扰中',
        text: '哞哞正在安静休眠，右键菜单可随时唤醒我哦～',
        tone: 'muted',
        durationMs: 2800,
        force: true,
      });
      return { kind: 'dnd-hint' };
    }

    if (this.recentClicks.length >= 4) {
      this.recentClicks = [];
      const quip = POKE_QUIPS[this.pokeIdx % POKE_QUIPS.length];
      this.pokeIdx += 1;
      this.reaction = {
        pose: POSES.error,
        motion: 'shake',
        label: '别戳啦',
        until: ts + 2800,
      };
      this.pushBubble({
        title: '哞哞',
        text: quip,
        tone: 'warning',
        durationMs: 3600,
      });
      return { kind: 'poke-easter-egg' };
    }

    const active = this.resolveBaseState();
    if (active.state === 'waiting') {
      // 等待确认态时点击提醒用户查看气泡，不打断等待姿势
      const topSession = this.getTopSession();
      this.pushBubble({
        title: topSession?.title || '等你确认',
        text: topSession?.message || '有一项操作正在等你确认，请切回对应窗口处理哦～',
        tone: 'warning',
        durationMs: 0,
      });
      return { kind: 'waiting-reminder' };
    }

    const quip = IDLE_QUIPS[this.quipIdx % IDLE_QUIPS.length];
    this.quipIdx += 1;
    this.reaction = {
      pose: POSES.wave,
      motion: 'celebrate',
      label: '打招呼',
      until: ts + 2200,
    };
    this.pushBubble({
      title: '哞哞',
      text: quip,
      tone: 'brand',
      durationMs: 3600,
    });
    return { kind: 'greet' };
  }

  /**
   * 周期性心跳：清理过期会话、处理瞬态回退、自动关闭过期气泡、会议模式到期恢复、空闲打盹。
   */
  tick() {
    const ts = this.now();
    let changed = false;

    if (this.meetingUntil > 0 && ts >= this.meetingUntil) {
      this.meetingUntil = 0;
      this.dnd = false;
      this.lastActivityAt = ts;
      changed = true;
    }

    for (const [key, session] of this.sessions.entries()) {
      if (session.expiresAt > 0 && ts >= session.expiresAt) {
        this.sessions.delete(key);
        changed = true;
      } else if (session.revertAt > 0 && ts >= session.revertAt && session.state !== 'idle') {
        session.state = 'idle';
        session.revertAt = 0;
        changed = true;
      }
    }

    if (this.manualState && this.manualState.revertAt > 0 && ts >= this.manualState.revertAt) {
      this.manualState = null;
      changed = true;
    }

    if (this.reaction && ts >= this.reaction.until) {
      this.reaction = null;
      changed = true;
    }

    if (this.bubble && !this.bubble.sticky && this.bubble.until > 0 && ts >= this.bubble.until) {
      this.bubble = null;
      changed = true;
    }

    if (this.idleVariant && ts >= this.idleVariant.until) {
      this.idleVariant = null;
      changed = true;
    }

    // 检查是否刚刚跨入自动睡眠阈值
    const beforeSleep = this._lastComputedState;
    const snap = this.getDisplaySnapshot();
    if (snap.state !== beforeSleep) {
      changed = true;
    }

    // 空闲时偶尔切一个小表情（闭眼微笑 / 动耳）增加鲜活感
    if (
      snap.state === 'idle' &&
      !this.idleVariant &&
      !this.dragging &&
      !this.reaction &&
      ts - this.lastActivityAt > 18_000 &&
      (this.sleepTimeoutMs === 0 || ts - this.lastActivityAt < this.sleepTimeoutMs - 10_000) &&
      Math.random() < 0.04
    ) {
      this.idleVariant = {
        pose: Math.random() < 0.6 ? POSES.wave : POSES.listening,
        until: ts + 2800,
      };
      changed = true;
    }

    if (changed) this.emitChange();
    return changed;
  }

  getTopSession() {
    let best = null;
    for (const s of this.sessions.values()) {
      if (!best) {
        best = s;
        continue;
      }
      const pA = getStateMeta(s.state).priority;
      const pB = getStateMeta(best.state).priority;
      if (pA > pB || (pA === pB && s.updatedAt > best.updatedAt)) {
        best = s;
      }
    }
    return best;
  }

  resolveBaseState() {
    const ts = this.now();
    if (this.isDndActive()) {
      return { state: 'sleeping', source: 'dnd', session: null };
    }

    const topSession = this.getTopSession();
    if (topSession && topSession.state !== 'idle') {
      return { state: topSession.state, source: topSession.source, session: topSession };
    }

    if (this.manualState) {
      return { state: this.manualState.state, source: 'manual', session: null };
    }

    if (this.sleepTimeoutMs > 0 && ts - this.lastActivityAt >= this.sleepTimeoutMs) {
      return { state: 'sleeping', source: 'auto-sleep', session: null };
    }

    return { state: 'idle', source: topSession?.source || 'local', session: topSession };
  }

  getDisplaySnapshot() {
    const base = this.resolveBaseState();
    const meta = getStateMeta(base.state);
    this._lastComputedState = base.state;

    let pose = meta.pose;
    let motion = meta.motion;
    let label = meta.label;

    if (this.dragging) {
      pose = POSES.drag;
      motion = 'drag';
      label = '拎起来啦';
    } else if (this.reaction && base.state !== 'waiting' && !this.isDndActive()) {
      pose = this.reaction.pose;
      motion = this.reaction.motion;
      label = this.reaction.label;
    } else if (base.state === 'idle' && this.idleVariant) {
      pose = this.idleVariant.pose;
    }

    return {
      state: base.state,
      pose,
      motion,
      label,
      tone: meta.tone,
      badge: this.dragging ? '' : meta.badge,
      dnd: this.isDndActive(),
      meetingUntil: this.meetingUntil,
      dragging: this.dragging,
      bubble: this.bubble,
      sound: this.lastSound,
      sessionCount: this.sessions.size,
      sessions: Array.from(this.sessions.values()).sort((a, b) => b.updatedAt - a.updatedAt),
    };
  }

  emitChange() {
    this.emit('change', this.getDisplaySnapshot());
  }
}

module.exports = {
  PetStateEngine,
  DEFAULT_SESSION_TTL_MS,
  DEFAULT_BUBBLE_MS,
};
