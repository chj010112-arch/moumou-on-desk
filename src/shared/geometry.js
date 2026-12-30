'use strict';

/**
 * 桌宠窗口几何计算的纯函数模块：
 * - 窗口总尺寸包含上方悬浮气泡区与下方角色本体区
 * - 跨显示器工作区钳制
 * - 左右屏幕边缘吸附检测与极简贴边（Mini Mode）位置计算
 */

const BUBBLE_AREA_HEIGHT = 112;
const BUBBLE_SIDE_PAD = 72;
const BOTTOM_PAD = 18;
const EDGE_SNAP_THRESHOLD = 28;
const MINI_PEEK_HIDDEN_RATIO = 0.08;
const MINI_HOVER_OFFSET = 22;

function getPetWindowMetrics(petSize) {
  const size = clampNumber(Math.round(Number(petSize) || 152), 96, 240);
  const width = Math.max(264, size + BUBBLE_SIDE_PAD * 2);
  const height = BUBBLE_AREA_HEIGHT + size + BOTTOM_PAD;
  const petLeft = Math.round((width - size) / 2);
  const petTop = BUBBLE_AREA_HEIGHT;
  return {
    petSize: size,
    windowWidth: width,
    windowHeight: height,
    petLeft,
    petTop,
    petCenterX: petLeft + size / 2,
    petCenterY: petTop + size / 2,
  };
}

function clampNumber(value, min, max) {
  if (!Number.isFinite(value)) return min;
  if (min > max) return min;
  return Math.max(min, Math.min(max, value));
}

/**
 * 将桌宠窗口钳制在工作区可见范围内（保证角色本体完整可见，气泡上方留出空间）。
 */
function clampPetWindowToWorkArea(pos, metrics, workArea) {
  const minX = workArea.x - metrics.petLeft;
  const maxX = workArea.x + workArea.width - (metrics.petLeft + metrics.petSize);
  const minY = workArea.y - Math.min(metrics.petTop, 20);
  const maxY = workArea.y + workArea.height - (metrics.petTop + metrics.petSize + 6);
  return {
    x: Math.round(clampNumber(pos.x, minX, maxX)),
    y: Math.round(clampNumber(pos.y, minY, maxY)),
  };
}

/**
 * 计算默认初始落点：主屏幕工作区右下角偏内。
 */
function getDefaultPetPosition(metrics, workArea) {
  const marginRight = 28;
  const marginBottom = 24;
  const petRightTarget = workArea.x + workArea.width - marginRight;
  const petBottomTarget = workArea.y + workArea.height - marginBottom;
  const x = petRightTarget - (metrics.petLeft + metrics.petSize);
  const y = petBottomTarget - (metrics.petTop + metrics.petSize);
  return clampPetWindowToWorkArea({ x, y }, metrics, workArea);
}

/**
 * 判断当前位置是否贴近工作区左边缘或右边缘（以角色本体视觉边界为准）。
 */
function detectEdgeSnap(pos, metrics, workArea, threshold = EDGE_SNAP_THRESHOLD) {
  const petScreenLeft = pos.x + metrics.petLeft;
  const petScreenRight = petScreenLeft + metrics.petSize;
  const distLeft = petScreenLeft - workArea.x;
  const distRight = workArea.x + workArea.width - petScreenRight;
  if (distRight <= threshold) return 'right';
  if (distLeft <= threshold) return 'left';
  return null;
}

/**
 * 计算极简贴边模式下的窗口位置：
 * - peeked = false：半身贴边藏在屏幕外沿，只露出探头
 * - peeked = true：悬停或提醒时往屏幕内侧滑出
 */
function computeMiniModePosition(y, edge, peeked, metrics, workArea) {
  const hidePx = Math.round(metrics.petSize * MINI_PEEK_HIDDEN_RATIO);
  const slideOut = peeked ? Math.min(hidePx - 4, MINI_HOVER_OFFSET) : 0;
  const clampedY = clampPetWindowToWorkArea({ x: workArea.x, y }, metrics, workArea).y;

  if (edge === 'left') {
    const petScreenLeft = workArea.x - hidePx + slideOut;
    return {
      x: Math.round(petScreenLeft - metrics.petLeft),
      y: clampedY,
    };
  }
  const petScreenRight = workArea.x + workArea.width + hidePx - slideOut;
  return {
    x: Math.round(petScreenRight - (metrics.petLeft + metrics.petSize)),
    y: clampedY,
  };
}

module.exports = {
  BUBBLE_AREA_HEIGHT,
  BUBBLE_SIDE_PAD,
  BOTTOM_PAD,
  EDGE_SNAP_THRESHOLD,
  MINI_PEEK_HIDDEN_RATIO,
  MINI_HOVER_OFFSET,
  getPetWindowMetrics,
  clampNumber,
  clampPetWindowToWorkArea,
  getDefaultPetPosition,
  detectEdgeSnap,
  computeMiniModePosition,
};
