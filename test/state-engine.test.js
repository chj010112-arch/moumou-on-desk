'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PetStateEngine } = require('../src/main/state-engine');
const { POSES, normalizeStateName } = require('../src/shared/states');

test('normalizeStateName supports aliases and hook event names', () => {
  assert.equal(normalizeStateName('working'), 'working');
  assert.equal(normalizeStateName('typing'), 'working');
  assert.equal(normalizeStateName('permission'), 'waiting');
  assert.equal(normalizeStateName('failed'), 'error');
  assert.equal(normalizeStateName(undefined, 'UserPromptSubmit'), 'thinking');
  assert.equal(normalizeStateName(undefined, 'PermissionRequest'), 'waiting');
  assert.equal(normalizeStateName(undefined, 'Stop'), 'done');
  assert.equal(normalizeStateName('unknown-xyz'), null);
});

test('multi-session priority arbitration favors waiting over working over thinking', () => {
  let clock = 10_000;
  const engine = new PetStateEngine({ now: () => clock, sleepTimeoutSec: 60 });

  engine.reportSessionState({ source: 'aistore', sessionId: 's1', state: 'thinking' });
  assert.equal(engine.getDisplaySnapshot().state, 'thinking');

  clock += 100;
  engine.reportSessionState({ source: 'claude', sessionId: 's2', state: 'working' });
  assert.equal(engine.getDisplaySnapshot().state, 'working');

  clock += 100;
  engine.reportSessionState({ source: 'claude', sessionId: 's3', state: 'waiting', message: '请确认' });
  const snap = engine.getDisplaySnapshot();
  assert.equal(snap.state, 'waiting');
  assert.equal(snap.pose, POSES.waiting);
  assert.equal(snap.bubble.text, '请确认');
  assert.equal(snap.bubble.sticky, true);

  // 结束等待确认会话后自动回落到 working
  engine.reportSessionState({ source: 'claude', sessionId: 's3', event: 'SessionEnd' });
  assert.equal(engine.getDisplaySnapshot().state, 'working');
});

test('auto-revert transient done state and auto-sleep after inactivity', () => {
  let clock = 10_000;
  const engine = new PetStateEngine({ now: () => clock, sleepTimeoutSec: 60 });

  engine.reportSessionState({ source: 'aistore', sessionId: 's1', state: 'done' });
  assert.equal(engine.getDisplaySnapshot().state, 'done');

  clock += 6000;
  engine.tick();
  assert.equal(engine.getDisplaySnapshot().state, 'idle');

  clock += 65_000;
  engine.tick();
  assert.equal(engine.getDisplaySnapshot().state, 'sleeping');
  assert.equal(engine.getDisplaySnapshot().pose, POSES.sleeping);

  // 鼠标活动唤醒
  engine.touchActivity();
  const awake = engine.getDisplaySnapshot();
  assert.equal(awake.state, 'idle');
  assert.equal(awake.pose, POSES.wave);
});

test('4 rapid clicks trigger poke easter egg and DND suppresses bubbles', () => {
  let clock = 50_000;
  const engine = new PetStateEngine({ now: () => clock });

  assert.equal(engine.handlePetClick().kind, 'greet');
  clock += 200;
  assert.equal(engine.handlePetClick().kind, 'greet');
  clock += 200;
  assert.equal(engine.handlePetClick().kind, 'greet');
  clock += 200;
  assert.equal(engine.handlePetClick().kind, 'poke-easter-egg');
  assert.equal(engine.getDisplaySnapshot().pose, POSES.error);

  engine.setDnd(true);
  assert.equal(engine.getDisplaySnapshot().state, 'sleeping');
  const suppressed = engine.pushBubble({ text: '测试免打扰屏蔽' });
  assert.equal(suppressed, null);
});
