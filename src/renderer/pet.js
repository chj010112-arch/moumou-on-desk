import { MouMou3DStage } from './moumou-3d-animator.js';

const petHitbox = document.getElementById('pet-hitbox');
const petCanvas = document.getElementById('pet-canvas');
const spriteLayer = document.getElementById('sprite-layer');
const petTilt = document.getElementById('pet-tilt');
const petMotion = document.getElementById('pet-motion');
const petImageBack = document.getElementById('pet-image-back');
const petImage = document.getElementById('pet-image');
const stateBadge = document.getElementById('state-badge');
const sleepZzz = document.getElementById('sleep-zzz');
const thinkDots = document.getElementById('think-dots');
const bubbleCard = document.getElementById('bubble-card');
const bubbleTitle = document.getElementById('bubble-title');
const bubbleText = document.getElementById('bubble-text');
const bubbleClose = document.getElementById('bubble-close');

let currentPayload = null;
let lastClickThrough = null;
let lastSoundSeq = 0;
let audioCtx = null;

let pointerDown = false;
let dragStarted = false;
let downX = 0;
let downY = 0;
let clickTimer = null;

let stage3d = null;
let loadedGlbUrl = '';
let lastCanvasSize = 0;

function ensureStage3D(size) {
  if (!stage3d) {
    stage3d = new MouMou3DStage(petCanvas);
    stage3d.start();
  }
  if (size && size !== lastCanvasSize) {
    lastCanvasSize = size;
    stage3d.resize(size, size);
  }
}

function setClickThrough(ignore) {
  const next = Boolean(ignore);
  if (lastClickThrough === next) return;
  lastClickThrough = next;
  window.moumouPet.setClickThrough(next);
}

function isPointOverInteractive(clientX, clientY) {
  const el = document.elementFromPoint(clientX, clientY);
  if (!el) return false;
  if (petHitbox.contains(el)) return true;
  if (!bubbleCard.classList.contains('hidden') && bubbleCard.contains(el)) return true;
  return false;
}

function playChime(kind) {
  if (!currentPayload?.prefs?.soundEnabled) return;
  if (currentPayload?.snapshot?.dnd) return;
  try {
    const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextCtor) return;
    if (!audioCtx) audioCtx = new AudioContextCtor();
    if (audioCtx.state === 'suspended') audioCtx.resume();

    const now = audioCtx.currentTime;
    const notes =
      kind === 'alert'
        ? [880, 1174.66]
        : kind === 'notify'
          ? [783.99, 987.77]
          : [1046.5, 1318.51];

    notes.forEach((freq, idx) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.09);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.09);
      gain.gain.exponentialRampToValueAtTime(0.045, now + idx * 0.09 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.09 + 0.22);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + idx * 0.09);
      osc.stop(now + idx * 0.09 + 0.24);
    });
  } catch {
    // ignore audio errors
  }
}

function render(payload) {
  if (!payload || !payload.snapshot) return;
  currentPayload = payload;
  const { prefs, metrics, snapshot, miniPeeked, customGlbUrl } = payload;

  document.documentElement.style.setProperty('--pet-size', `${metrics.petSize}px`);
  document.documentElement.style.setProperty(
    '--pet-opacity',
    String(typeof prefs.opacity === 'number' ? prefs.opacity : 1)
  );
  petHitbox.classList.toggle('is-dragging', Boolean(snapshot.dragging));
  petHitbox.classList.toggle('is-mini', Boolean(prefs.miniMode));

  const use3D = prefs.renderMode !== 'sprite';
  petCanvas.classList.toggle('hidden', !use3D);
  spriteLayer.classList.toggle('hidden', use3D);

  if (use3D) {
    try {
      ensureStage3D(metrics.petSize);
      stage3d.setState({
        name: snapshot.state,
        motion: snapshot.motion,
        dragging: Boolean(snapshot.dragging),
        miniMode: Boolean(prefs.miniMode),
        miniEdge: prefs.miniEdge || 'right',
        miniPeeked: Boolean(miniPeeked),
        reactionPose: snapshot.pose,
      });

      const targetGlb = customGlbUrl || '';
      if (targetGlb !== loadedGlbUrl) {
        loadedGlbUrl = targetGlb;
        if (targetGlb) {
          stage3d.tryLoadCustomGlb(targetGlb);
        } else {
          stage3d.useBuiltInModel();
        }
      }
    } catch (err) {
      console.error('[moumou-3d] WebGL fallback to sprite:', err);
      petCanvas.classList.add('hidden');
      spriteLayer.classList.remove('hidden');
    }
  } else {
    if (stage3d) stage3d.stop();
    let poseFile = snapshot.pose;
    let mirrored = false;
    if (prefs.miniMode && !snapshot.dragging) {
      const hasUrgentState = ['waiting', 'brief', 'done', 'celebrate', 'error'].includes(snapshot.state);
      if (snapshot.state === 'sleeping') {
        poseFile = 'sleeping.png';
      } else if (!hasUrgentState) {
        poseFile = miniPeeked ? 'wave.png' : 'mini-peek.png';
        if (!miniPeeked && prefs.miniEdge === 'right') {
          mirrored = true;
        }
      }
    }

    // 优先加载 assets/animations/<stem>.webp（或 .apng/.gif），无动图时平滑回退到 assets/poses/<poseFile>
    const stem = poseFile.replace(/\.[^.]+$/, '');
    const animMap = payload.availableAnimations || {};
    const hasAnimatedLoop = Boolean(animMap[stem]);
    const nextSrc = hasAnimatedLoop
      ? `../../assets/animations/${animMap[stem]}`
      : `../../assets/poses/${poseFile}`;

    const curSrc = petImage.getAttribute('src') || '';
    if (curSrc !== nextSrc) {
      // 双图层交叉淡入，消除状态切换时的硬切闪跳感
      if (curSrc && petImageBack) {
        petImageBack.setAttribute('src', curSrc);
        petImageBack.classList.toggle('mirrored', petImage.classList.contains('mirrored'));
        petImageBack.classList.remove('is-fading-out');
        requestAnimationFrame(() => {
          petImageBack.classList.add('is-fading-out');
        });
      }
      petImage.setAttribute('src', nextSrc);
    }
    petImage.classList.toggle('mirrored', mirrored);

    const nextMotion = hasAnimatedLoop && !snapshot.dragging ? 'animated' : snapshot.motion;
    if (petMotion.dataset.motion !== nextMotion) {
      petMotion.dataset.motion = nextMotion;
    }
  }

  // 状态微特效与角标
  const isSleeping = snapshot.state === 'sleeping';
  const isThinking = snapshot.state === 'thinking' && !snapshot.dragging;
  sleepZzz.classList.toggle('hidden', !isSleeping);
  thinkDots.classList.toggle('hidden', !isThinking);

  const showBadge = Boolean(snapshot.badge) && !isSleeping && !isThinking && !prefs.miniMode;
  stateBadge.classList.toggle('hidden', !showBadge);
  if (showBadge) {
    stateBadge.textContent = snapshot.badge;
    stateBadge.dataset.tone = snapshot.tone || 'brand';
  }

  // 气泡渲染
  if (snapshot.bubble && snapshot.bubble.text) {
    bubbleCard.classList.remove('hidden');
    bubbleCard.dataset.tone = snapshot.bubble.tone || 'brand';
    bubbleCard.dataset.action = snapshot.bubble.action || '';
    bubbleCard.classList.toggle('is-clickable', Boolean(snapshot.bubble.action));
    bubbleTitle.textContent = snapshot.bubble.title || '哞哞';
    bubbleText.textContent = snapshot.bubble.text;
  } else {
    bubbleCard.classList.add('hidden');
    bubbleCard.dataset.action = '';
    bubbleCard.classList.remove('is-clickable');
  }

  // 提示音去重触发
  if (snapshot.sound && snapshot.sound.seq > lastSoundSeq) {
    lastSoundSeq = snapshot.sound.seq;
    playChime(snapshot.sound.kind);
  }
}

window.addEventListener('pointermove', (e) => {
  if (pointerDown) {
    const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
    if (!dragStarted && dist >= 4) {
      dragStarted = true;
    }
    if (dragStarted) {
      window.moumouPet.moveDrag();
    }
    return;
  }
  const interactive = isPointOverInteractive(e.clientX, e.clientY);
  setClickThrough(!interactive);
});

window.addEventListener('pointerleave', () => {
  if (!pointerDown) setClickThrough(true);
});

petHitbox.addEventListener('pointerenter', () => {
  setClickThrough(false);
  window.moumouPet.setMiniHover(true);
});

petHitbox.addEventListener('pointerleave', () => {
  window.moumouPet.setMiniHover(false);
  if (!pointerDown) setClickThrough(true);
});

petHitbox.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  pointerDown = true;
  dragStarted = false;
  downX = e.clientX;
  downY = e.clientY;
  petHitbox.setPointerCapture(e.pointerId);
  window.moumouPet.startDrag();
});

petHitbox.addEventListener('pointerup', (e) => {
  if (!pointerDown || e.button !== 0) return;
  const wasDrag = dragStarted;
  pointerDown = false;
  dragStarted = false;
  try {
    petHitbox.releasePointerCapture(e.pointerId);
  } catch {
    // ignore
  }
  window.moumouPet.endDrag();

  if (!wasDrag) {
    if (e.detail >= 2) {
      if (clickTimer) {
        clearTimeout(clickTimer);
        clickTimer = null;
      }
      if (e.detail === 2) {
        window.moumouPet.dblClickPet();
      } else {
        window.moumouPet.clickPet();
      }
    } else {
      clickTimer = setTimeout(() => {
        clickTimer = null;
        window.moumouPet.clickPet();
      }, 210);
    }
  }
});

petHitbox.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  window.moumouPet.openContextMenu();
});

bubbleCard.addEventListener('pointerenter', () => setClickThrough(false));
bubbleCard.addEventListener('pointerleave', () => {
  if (!pointerDown) setClickThrough(true);
});

bubbleCard.addEventListener('click', () => {
  const action = bubbleCard.dataset.action;
  if (action) {
    window.moumouPet.clickBubble(action);
  }
});

bubbleClose.addEventListener('click', (e) => {
  e.stopPropagation();
  window.moumouPet.dismissBubble();
});

window.moumouPet.onCursorHint(({ dx, dy }) => {
  if (stage3d) {
    stage3d.setLookTarget(dx, dy);
  }
  if (!currentPayload?.snapshot) return;
  const { prefs, snapshot } = currentPayload;
  if (prefs.renderMode !== 'sprite') return;
  if (snapshot.dragging || snapshot.state === 'sleeping' || prefs.miniMode) {
    petTilt.style.setProperty('--look-x', '0px');
    petTilt.style.setProperty('--look-y', '0px');
    petTilt.style.setProperty('--look-rot', '0deg');
    return;
  }
  petTilt.style.setProperty('--look-x', `${(dx * 4.2).toFixed(2)}px`);
  petTilt.style.setProperty('--look-y', `${(dy * 2.8).toFixed(2)}px`);
  petTilt.style.setProperty('--look-rot', `${(dx * 4.0).toFixed(2)}deg`);
});

window.moumouPet.onDragVelocity(({ vx, vy }) => {
  if (stage3d) stage3d.setDragVelocity(vx, vy);
});

window.moumouPet.onUpdate((payload) => render(payload));
window.moumouPet.getBootstrap().then((payload) => render(payload));
