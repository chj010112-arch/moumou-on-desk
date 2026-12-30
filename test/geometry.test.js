'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getPetWindowMetrics,
  clampPetWindowToWorkArea,
  getDefaultPetPosition,
  detectEdgeSnap,
  computeMiniModePosition,
} = require('../src/shared/geometry');

const WORK_AREA = { x: 0, y: 0, width: 1920, height: 1040 };

test('default position stays cleanly inside primary work area bottom-right', () => {
  const metrics = getPetWindowMetrics(124);
  const pos = getDefaultPetPosition(metrics, WORK_AREA);
  const petRight = pos.x + metrics.petLeft + metrics.petSize;
  const petBottom = pos.y + metrics.petTop + metrics.petSize;

  assert.ok(petRight <= WORK_AREA.width);
  assert.ok(petBottom <= WORK_AREA.height);
  assert.ok(petRight >= WORK_AREA.width - 60);
});

test('clampPetWindowToWorkArea pulls offscreen coordinates back inside work area', () => {
  const metrics = getPetWindowMetrics(124);
  const clamped = clampPetWindowToWorkArea({ x: 5000, y: -500 }, metrics, WORK_AREA);
  assert.ok(clamped.x + metrics.petLeft + metrics.petSize <= WORK_AREA.width);
  assert.ok(clamped.y + metrics.petTop >= 0);
});

test('detectEdgeSnap detects left and right screen edges accurately', () => {
  const metrics = getPetWindowMetrics(124);

  const nearRight = { x: WORK_AREA.width - metrics.petLeft - metrics.petSize - 10, y: 300 };
  assert.equal(detectEdgeSnap(nearRight, metrics, WORK_AREA), 'right');

  const nearLeft = { x: -metrics.petLeft + 8, y: 300 };
  assert.equal(detectEdgeSnap(nearLeft, metrics, WORK_AREA), 'left');

  const center = { x: 800, y: 300 };
  assert.equal(detectEdgeSnap(center, metrics, WORK_AREA), null);
});

test('computeMiniModePosition hides half body off edge and slides inward when peeked', () => {
  const metrics = getPetWindowMetrics(124);
  const hiddenRight = computeMiniModePosition(400, 'right', false, metrics, WORK_AREA);
  const peekedRight = computeMiniModePosition(400, 'right', true, metrics, WORK_AREA);
  assert.ok(peekedRight.x < hiddenRight.x);

  const hiddenLeft = computeMiniModePosition(400, 'left', false, metrics, WORK_AREA);
  const peekedLeft = computeMiniModePosition(400, 'left', true, metrics, WORK_AREA);
  assert.ok(peekedLeft.x > hiddenLeft.x);
});
