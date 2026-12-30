import * as THREE from 'three';
import { createMouMou3DRig, loadExternalGlbModel } from './moumou-3d-rig.js';

function damp(current, target, lambda, dt) {
  return THREE.MathUtils.lerp(current, target, 1 - Math.exp(-lambda * dt));
}

function dampVec3(vec, tx, ty, tz, lambda, dt) {
  vec.x = damp(vec.x, tx, lambda, dt);
  vec.y = damp(vec.y, ty, lambda, dt);
  vec.z = damp(vec.z, tz, lambda, dt);
}

function dampEuler(euler, rx, ry, rz, lambda, dt) {
  euler.x = damp(euler.x, rx, lambda, dt);
  euler.y = damp(euler.y, ry, lambda, dt);
  euler.z = damp(euler.z, rz, lambda, dt);
}

/**
 * 60fps 实时 3D 骨骼动画与交互渲染引擎：
 * - 任意状态之间指数阻尼连续过渡，彻底告别静态表情包硬切
 * - 真实 3D 转头与眼球追踪鼠标、随机自然眨眼、胸腹呼吸、耳朵/尾巴/钟表吊牌惯性微动
 * - 拖拽抓起双腿物理摆荡 + 落地 Q 弹缓冲 + 待机偶尔自主踏步张望
 * - 支持挂载外部 .glb 模型无缝替换皮肤
 */
export class MouMou3DStage {
  constructor(canvas) {
    this.canvas = canvas;
    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(28, 1, 0.1, 30);
    this.camera.position.set(0, 1.24, 6.5);
    this.camera.lookAt(0, 1.12, 0);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.setupLighting();

    this.rig = createMouMou3DRig();
    // 默认先隐藏内置几何兜底体，避免加载 moumou.glb 的数十毫秒内闪屏
    this.rig.container.visible = false;
    this.scene.add(this.rig.container);

    this.externalModel = null;
    this.state = {
      name: 'idle',
      motion: 'breathe',
      dragging: false,
      miniMode: false,
      miniEdge: 'right',
      miniPeeked: false,
      reactionPose: null,
    };

    this.look = { x: 0, y: 0 };
    this.dragVel = { x: 0, y: 0 };
    this.wasDragging = false;
    this.landBounce = 0;

    // 生命微动作计时器
    this.time = 0;
    this.blinkTimer = 2.6;
    this.blinkProgress = 0;
    this.isBlinking = false;
    this.roamPhase = { active: false, dir: 1, until: 0, nextAt: 11 };

    this.rafId = 0;
    this.lastFrameTime = performance.now();
  }

  setupLighting() {
    // 柔和棚拍三点布光：复刻盲盒手办软糯温润质感
    const hemi = new THREE.HemisphereLight(0xfffdf9, 0xdce6f5, 1.45);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff8f0, 1.35);
    keyLight.position.set(2.4, 4.4, 4.2);
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xe4f1ff, 0.62);
    fillLight.position.set(-3.2, 1.8, 3.0);
    this.scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xfff2dc, 0.55);
    rimLight.position.set(0.4, 2.8, -3.6);
    this.scene.add(rimLight);
  }

  resize(cssWidth, cssHeight) {
    const w = Math.max(64, Math.round(cssWidth));
    const h = Math.max(64, Math.round(cssHeight));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setState(next) {
    const prevDragging = this.state.dragging;
    this.state = { ...this.state, ...next };
    if (prevDragging && !this.state.dragging) {
      // 松手落地 Q 弹反馈
      this.landBounce = 1.0;
    }
  }

  setLookTarget(dx, dy) {
    this.look.x = THREE.MathUtils.clamp(Number(dx) || 0, -1, 1);
    this.look.y = THREE.MathUtils.clamp(Number(dy) || 0, -1, 1);
  }

  setDragVelocity(vx, vy) {
    this.dragVel.x = THREE.MathUtils.clamp(Number(vx) || 0, -1.5, 1.5);
    this.dragVel.y = THREE.MathUtils.clamp(Number(vy) || 0, -1.5, 1.5);
  }

  async tryLoadCustomGlb(url) {
    try {
      const ext = await loadExternalGlbModel(url);
      if (this.externalModel) {
        this.scene.remove(this.externalModel.wrapper);
      }
      this.externalModel = ext;
      this.rig.container.visible = false;
      this.scene.add(ext.wrapper);
      const firstAction = Object.values(ext.actions)[0];
      if (firstAction) firstAction.play();
      return true;
    } catch {
      return false;
    }
  }

  useBuiltInModel() {
    if (this.externalModel) {
      this.scene.remove(this.externalModel.wrapper);
      this.externalModel = null;
    }
    this.rig.container.visible = true;
  }

  start() {
    if (this.rafId) return;
    this.lastFrameTime = performance.now();
    const loop = (now) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
      this.lastFrameTime = now;
      this.step(dt);
      this.renderer.render(this.scene, this.camera);
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  /**
   * 针对混元 3D 精雕 moumou.glb 的 10 骨骼平滑蒙皮 60fps 动画驱动：
   * 100% 保持 49k 面原模原样盲盒颜值，关节转角优雅克制绝不撕裂网格，同时具备完整连续生命感！
   */
  stepAutoSkinnedGlb(dt) {
    const ext = this.externalModel;
    const b = ext.bones;
    const rest = ext.restPos;
    const t = this.time;
    const s = this.state;

    this.dragVel.x = damp(this.dragVel.x, 0, 8, dt);
    this.dragVel.y = damp(this.dragVel.y, 0, 8, dt);
    this.landBounce = damp(this.landBounce, 0, 9, dt);

    let mode = s.name || 'idle';
    if (s.dragging) {
      mode = 'drag';
    } else if (s.miniMode) {
      const urgent = ['waiting', 'brief', 'done', 'celebrate', 'error'].includes(s.name);
      if (s.name === 'sleeping') mode = 'sleeping';
      else if (!urgent) mode = s.miniPeeked ? 'wave' : 'mini-peek';
    } else if (s.reactionPose === 'wave.png') {
      mode = 'wave';
    } else if (s.reactionPose === 'error.png') {
      mode = 'error';
    }

    // 待机闲置偶尔自主小踏步张望
    let idleWalking = false;
    if (mode === 'idle') {
      if (!this.roamPhase.active && t >= this.roamPhase.nextAt) {
        this.roamPhase.active = true;
        this.roamPhase.dir = Math.random() < 0.5 ? -1 : 1;
        this.roamPhase.until = t + 2.4 + Math.random() * 1.4;
      } else if (this.roamPhase.active && t >= this.roamPhase.until) {
        this.roamPhase.active = false;
        this.roamPhase.nextAt = t + 9 + Math.random() * 8;
      }
      idleWalking = this.roamPhase.active;
    } else {
      this.roamPhase.active = false;
    }

    // ── 默认目标骨骼参数 ──
    let rootX = 0;
    let rootY = 0;
    let rootRotX = 0;
    let rootRotY = 0;
    let rootRotZ = 0;

    let hipsYOff = Math.sin(t * 2.2) * 0.015;
    let hipsRotX = 0;
    let hipsRotY = 0;
    let hipsRotZ = Math.sin(t * 1.1) * 0.018;
    let spineRotX = 0;
    let spineRotY = 0;
    let spineRotZ = 0;
    let spineScaleX = 1 + Math.sin(t * 2.2) * 0.014;
    let spineScaleY = 1 - Math.sin(t * 2.2) * 0.012;

    let trackFactor = 1.0;
    let headRotX = 0;
    let headRotY = 0;
    let headRotZ = 0;

    let lEarZ = Math.sin(t * 1.9) * 0.045;
    let rEarZ = -Math.sin(t * 1.9 + 0.5) * 0.045;

    let lArmX = 0;
    let lArmZ = 0;
    let rArmX = 0;
    let rArmZ = 0;

    let lLegX = 0;
    let lLegZ = 0;
    let rLegX = 0;
    let rLegZ = 0;

    let tailSpeed = 2.6;
    let tailAmp = 0.28;
    let tailLift = 0.06;

    const propTarget = {
      magnifier: false,
      book: false,
      pencil: false,
      notepad: false,
      briefCard: false,
    };

    switch (mode) {
      case 'idle': {
        if (idleWalking) {
          const stepPhase = t * 6.4;
          rootY = Math.abs(Math.sin(stepPhase)) * 0.07;
          rootRotY = this.roamPhase.dir * 0.34;
          hipsRotZ = Math.sin(stepPhase) * 0.055;
          lLegX = Math.sin(stepPhase) * 0.42;
          rLegX = -Math.sin(stepPhase) * 0.42;
          lArmX = -Math.sin(stepPhase) * 0.36;
          rArmX = Math.sin(stepPhase) * 0.36;
          tailSpeed = 6.2;
          tailAmp = 0.42;
        }
        break;
      }

      case 'wave':
      case 'done':
      case 'drafting': {
        rootRotY = -0.2;
        hipsRotZ = -0.04 + Math.sin(t * 6.0) * 0.025;
        headRotZ = -0.08;
        // 右臂优雅向外抬起欢快招手（克制角度保证肩腋零拉扯）
        rArmX = -0.42;
        rArmZ = 1.02 + Math.sin(t * 9.5) * 0.24;
        lArmZ = -0.14;
        lEarZ = 0.1;
        rEarZ = -0.12;
        tailSpeed = 7.6;
        tailAmp = 0.44;
        if (mode === 'done') {
          rootY = Math.abs(Math.sin(t * 5.2)) * 0.14;
        }
        break;
      }

      case 'listening': {
        rootRotY = 0.22;
        headRotZ = 0.16 + Math.sin(t * 2.2) * 0.04;
        headRotY = -0.14;
        lArmX = -0.48;
        lArmZ = -0.92 - Math.sin(t * 3.0) * 0.06;
        lEarZ = -0.16;
        tailSpeed = 3.4;
        break;
      }

      case 'thinking': {
        trackFactor = 0.4;
        headRotZ = -0.15 + Math.sin(t * 1.6) * 0.04;
        headRotX = -0.1;
        rArmX = -0.92;
        rArmZ = -0.22 + Math.sin(t * 2.0) * 0.05;
        lArmZ = -0.1;
        lEarZ = -0.06;
        rEarZ = -0.12;
        tailSpeed = 1.5;
        tailAmp = 0.16;
        break;
      }

      case 'reading': {
        trackFactor = 0.3;
        hipsYOff = -0.12 + Math.sin(t * 2.0) * 0.01;
        lLegX = -0.82;
        rLegX = -0.82;
        lLegZ = -0.14;
        rLegZ = 0.14;
        lArmX = -0.85;
        rArmX = -0.85;
        lArmZ = 0.18;
        rArmZ = -0.18;
        headRotX = 0.16;
        headRotY = Math.sin(t * 1.9) * 0.15;
        propTarget.book = true;
        tailSpeed = 2.4;
        break;
      }

      case 'searching': {
        trackFactor = 0.45;
        const scan = Math.sin(t * 2.4);
        spineRotX = 0.08;
        lArmX = -1.08 + scan * 0.08;
        lArmZ = -0.15 + scan * 0.1;
        rArmZ = 0.22;
        headRotY = scan * 0.22;
        headRotZ = scan * 0.06;
        propTarget.magnifier = true;
        tailSpeed = 5.2;
        tailAmp = 0.38;
        break;
      }

      case 'working': {
        trackFactor = 0.25;
        hipsYOff = -0.12 + Math.sin(t * 3.0) * 0.01;
        spineRotX = 0.1;
        lLegX = -0.82;
        rLegX = -0.82;
        lLegZ = -0.14;
        rLegZ = 0.14;
        lArmX = -0.88 + Math.sin(t * 9.0) * 0.1;
        lArmZ = 0.18 + Math.cos(t * 9.0) * 0.12;
        rArmX = -0.78;
        rArmZ = -0.16;
        headRotX = 0.18 + Math.sin(t * 4.5) * 0.04;
        headRotY = Math.sin(t * 3.0) * 0.09;
        propTarget.pencil = true;
        propTarget.notepad = true;
        tailSpeed = 5.2;
        tailAmp = 0.34;
        break;
      }

      case 'waiting': {
        lArmX = -0.52;
        lArmZ = -0.88 - Math.sin(t * 4.0) * 0.12;
        rArmZ = 0.12;
        headRotZ = 0.07;
        hipsYOff = Math.abs(Math.sin(t * 3.6)) * 0.03;
        tailSpeed = 4.0;
        break;
      }

      case 'brief': {
        lArmX = -0.82;
        rArmX = -0.82;
        lArmZ = 0.18;
        rArmZ = -0.18;
        hipsRotY = Math.sin(t * 2.4) * 0.14;
        hipsYOff = Math.abs(Math.sin(t * 4.2)) * 0.04;
        propTarget.briefCard = true;
        tailSpeed = 6.0;
        tailAmp = 0.38;
        break;
      }

      case 'celebrate': {
        trackFactor = 0.25;
        const jump = Math.abs(Math.sin(t * 5.6));
        rootY = jump * 0.26;
        spineScaleX = 1 + (1 - jump) * 0.05;
        spineScaleY = 1 - (1 - jump) * 0.045;
        hipsRotZ = Math.sin(t * 5.6) * 0.08;
        lArmX = -0.35;
        rArmX = -0.35;
        lArmZ = -1.08 - Math.sin(t * 10.5) * 0.18;
        rArmZ = 1.08 + Math.sin(t * 10.5) * 0.18;
        lLegZ = -0.26;
        rLegZ = 0.26;
        lEarZ = -0.14;
        rEarZ = 0.14;
        tailSpeed = 11.0;
        tailAmp = 0.5;
        break;
      }

      case 'error': {
        trackFactor = 0.25;
        spineRotX = 0.08;
        headRotX = 0.16;
        headRotZ = Math.sin(t * 2.4) * 0.05;
        // 双耳软软垂下委屈撒娇
        lEarZ = 0.32;
        rEarZ = -0.32;
        lArmX = -0.35;
        rArmX = -0.35;
        lArmZ = 0.16;
        rArmZ = -0.16;
        tailSpeed = 1.0;
        tailAmp = 0.08;
        tailLift = -0.22;
        break;
      }

      case 'sleeping': {
        trackFactor = 0;
        const breath = Math.sin(t * 1.35);
        rootRotY = -0.52;
        hipsYOff = -0.22 + breath * 0.015;
        hipsRotX = 0.88;
        spineScaleX = 1.03 + breath * 0.02;
        spineScaleY = 0.97 - breath * 0.018;
        headRotX = -0.58;
        headRotY = 0.34;
        headRotZ = 0.12;
        lArmX = -0.78;
        rArmX = -0.78;
        lLegX = 0.48;
        rLegX = 0.48;
        lEarZ = 0.18;
        rEarZ = -0.18;
        tailSpeed = 0.9;
        tailAmp = 0.09;
        break;
      }

      case 'drag': {
        trackFactor = 0.2;
        rootY = 0.15 + Math.sin(t * 5.2) * 0.03;
        rootRotZ = -this.dragVel.x * 0.24 + Math.sin(t * 6.5) * 0.06;
        lArmZ = -0.68 - Math.sin(t * 9.5) * 0.14;
        rArmZ = 0.68 + Math.sin(t * 9.5) * 0.14;
        lLegX = Math.sin(t * 9.2) * 0.42;
        rLegX = -Math.sin(t * 9.2) * 0.42;
        lLegZ = -0.12 - this.dragVel.x * 0.18;
        rLegZ = 0.12 - this.dragVel.x * 0.18;
        lEarZ = -0.14;
        rEarZ = 0.14;
        tailSpeed = 8.8;
        tailAmp = 0.42;
        break;
      }

      case 'mini-peek': {
        trackFactor = 0.5;
        const sideSign = s.miniEdge === 'left' ? -1 : 1;
        rootX = sideSign * 0.22;
        rootRotY = -sideSign * 0.34;
        rootRotZ = sideSign * 0.22;
        lArmX = -0.62;
        rArmX = -0.62;
        tailSpeed = 4.2;
        break;
      }
    }

    if (this.landBounce > 0.01) {
      const sq = Math.sin(this.landBounce * Math.PI * 1.5) * this.landBounce * 0.11;
      spineScaleX += sq;
      spineScaleY -= sq;
    }

    // ── 平滑应用骨骼阻尼插值 ──
    const smooth = 9.5;
    dampVec3(ext.root.position, rootX, rootY, 0, smooth, dt);
    dampEuler(ext.root.rotation, rootRotX, rootRotY, rootRotZ, smooth, dt);

    b.hips.position.y = damp(b.hips.position.y, rest.hips.y + hipsYOff, smooth, dt);
    dampEuler(b.hips.rotation, hipsRotX, hipsRotY, hipsRotZ, smooth, dt);

    dampEuler(b.spine.rotation, spineRotX, spineRotY, spineRotZ, smooth, dt);
    dampVec3(b.spine.scale, spineScaleX, spineScaleY, spineScaleX, smooth, dt);

    const targetHeadY = headRotY + this.look.x * 0.4 * trackFactor;
    const targetHeadX = headRotX + this.look.y * 0.22 * trackFactor;
    const targetHeadZ = headRotZ - this.look.x * 0.07 * trackFactor;
    dampEuler(b.head.rotation, targetHeadX, targetHeadY, targetHeadZ, 10, dt);

    b.leftEar.rotation.z = damp(b.leftEar.rotation.z, lEarZ, 10, dt);
    b.rightEar.rotation.z = damp(b.rightEar.rotation.z, rEarZ, 10, dt);

    dampEuler(b.leftArm.rotation, lArmX, 0, lArmZ, 11, dt);
    dampEuler(b.rightArm.rotation, rArmX, 0, rArmZ, 11, dt);
    dampEuler(b.leftLeg.rotation, lLegX, 0, lLegZ, 11, dt);
    dampEuler(b.rightLeg.rotation, rLegX, 0, rLegZ, 11, dt);

    b.tail.rotation.y = damp(b.tail.rotation.y, Math.sin(t * tailSpeed) * tailAmp, 10, dt);
    b.tail.rotation.x = damp(b.tail.rotation.x, tailLift, 8, dt);

    // 道具丝滑弹出收起
    for (const [key, mesh] of Object.entries(ext.props)) {
      const active = Boolean(propTarget[key]);
      if (active) {
        mesh.visible = true;
        mesh.scale.setScalar(damp(mesh.scale.x, 1, 14, dt));
      } else if (mesh.visible) {
        const sv = damp(mesh.scale.x, 0.01, 16, dt);
        mesh.scale.setScalar(sv);
        if (sv < 0.05) mesh.visible = false;
      }
    }

    const shadowScale = mode === 'sleeping' ? 1.24 : Math.max(0.55, 1 - rootY * 0.9);
    ext.shadowPlane.scale.set(shadowScale, shadowScale, 1);
    ext.shadowPlane.material.opacity = mode === 'mini-peek' || mode === 'drag' ? 0.16 : 0.78 * shadowScale;
  }

  /**
   * 驱动外部精雕 .glb 模型（优先支持自动 10 骨骼平滑蒙皮 SkinnedMesh + 3D 道具挂槽，其次兼容原生 AnimationClip）。
   */
  stepExternalModel(dt) {
    const ext = this.externalModel;
    if (ext.isAutoSkinnedGlb) {
      this.stepAutoSkinnedGlb(dt);
      return;
    }
    const t = this.time;
    const s = this.state;

    this.dragVel.x = damp(this.dragVel.x, 0, 8, dt);
    this.dragVel.y = damp(this.dragVel.y, 0, 8, dt);
    this.landBounce = damp(this.landBounce, 0, 9, dt);

    let mode = s.name || 'idle';
    if (s.dragging) mode = 'drag';
    else if (s.miniMode && !['waiting', 'brief', 'done', 'celebrate', 'error'].includes(s.name)) {
      mode = s.name === 'sleeping' ? 'sleeping' : s.miniPeeked ? 'wave' : 'mini-peek';
    }

    // 1) 若 .glb 自带动画剪辑，按状态关键字智能平滑 crossFade
    if (ext.mixer && ext.animations.length > 0) {
      const actionKeys = Object.keys(ext.actions);
      const preferred =
        mode === 'sleeping'
          ? actionKeys.find((k) => /sleep|rest|lie|sit/.test(k))
          : mode === 'celebrate' || mode === 'done'
            ? actionKeys.find((k) => /jump|cheer|happy|dance|celebrat|wave/.test(k))
            : mode === 'wave' || mode === 'waiting'
              ? actionKeys.find((k) => /wave|greet|hello|talk/.test(k))
              : mode === 'working' || mode === 'searching' || mode === 'thinking'
                ? actionKeys.find((k) => /work|walk|run|think|type|read/.test(k))
                : actionKeys.find((k) => /idle|breath|stand/.test(k));
      const targetKey = preferred || actionKeys[0];
      const nextAction = ext.actions[targetKey];
      if (nextAction && nextAction !== ext.activeAction) {
        nextAction.reset().fadeIn(0.28).play();
        if (ext.activeAction) ext.activeAction.fadeOut(0.28);
        ext.activeAction = nextAction;
      }
      ext.mixer.update(dt);
    }

    // 2) 整体 3D 动效与物理交互（无论有无内置剪辑都生效）
    let posX = 0;
    let posY = Math.sin(t * 2.2) * 0.025;
    let rotX = 0;
    let rotY = this.look.x * 0.36;
    let rotZ = 0;
    let scaleY = 1 + Math.sin(t * 2.2) * 0.015;
    let scaleXZ = 1 - Math.sin(t * 2.2) * 0.01;

    if (mode === 'celebrate' || mode === 'done') {
      const jump = Math.abs(Math.sin(t * 5.6));
      posY = jump * 0.28;
      rotZ = Math.sin(t * 5.6) * 0.08;
      scaleY = 1 + jump * 0.05;
    } else if (mode === 'thinking') {
      rotZ = -0.1 + Math.sin(t * 1.8) * 0.03;
      rotX = -0.06;
    } else if (mode === 'working' || mode === 'reading') {
      rotX = 0.12;
      rotY = Math.sin(t * 2.8) * 0.12;
    } else if (mode === 'searching') {
      rotX = 0.08;
      rotY = Math.sin(t * 2.4) * 0.32;
    } else if (mode === 'error') {
      rotX = 0.16;
      rotZ = Math.sin(t * 3.0) * 0.06;
    } else if (mode === 'sleeping') {
      posY = -0.12;
      rotX = 0.42;
      rotY = -0.35;
      scaleY = 0.94 + Math.sin(t * 1.3) * 0.02;
      scaleXZ = 1.04 - Math.sin(t * 1.3) * 0.015;
    } else if (mode === 'drag') {
      posY = 0.18 + Math.sin(t * 5.2) * 0.03;
      rotZ = -this.dragVel.x * 0.28 + Math.sin(t * 6.5) * 0.06;
    } else if (mode === 'mini-peek') {
      const side = s.miniEdge === 'left' ? -1 : 1;
      posX = side * 0.25;
      rotY = -side * 0.38;
      rotZ = side * 0.22;
    }

    if (this.landBounce > 0.01) {
      const sq = Math.sin(this.landBounce * Math.PI * 1.5) * this.landBounce * 0.12;
      scaleXZ += sq;
      scaleY -= sq;
    }

    dampVec3(ext.wrapper.position, posX, posY, 0, 9.5, dt);
    dampEuler(ext.wrapper.rotation, rotX, rotY, rotZ, 9.5, dt);
    dampVec3(ext.wrapper.scale, scaleXZ, scaleY, scaleXZ, 10, dt);

    // 3) 若自动识别出真实骨骼且没有剪辑覆盖，直接叠加平滑骨骼追鼠标与动作
    if (!ext.activeAction && ext.bones) {
      const b = ext.bones;
      const rest = ext.restRotations;
      if (b.head && rest.head) {
        dampEuler(
          b.head.rotation,
          rest.head.x + this.look.y * 0.22,
          rest.head.y + this.look.x * 0.36,
          rest.head.z + (mode === 'thinking' ? -0.14 : 0),
          10,
          dt
        );
      }
      if (b.rightArm && rest.rightArm) {
        const waveZ = mode === 'wave' || mode === 'celebrate' ? 1.4 + Math.sin(t * 9) * 0.3 : 0;
        b.rightArm.rotation.z = damp(b.rightArm.rotation.z, rest.rightArm.z + waveZ, 10, dt);
      }
      if (b.leftArm && rest.leftArm) {
        const liftZ = mode === 'celebrate' ? -1.4 - Math.sin(t * 9) * 0.3 : 0;
        b.leftArm.rotation.z = damp(b.leftArm.rotation.z, rest.leftArm.z + liftZ, 10, dt);
      }
      if (b.leftLeg && rest.leftLeg && b.rightLeg && rest.rightLeg) {
        const swing = mode === 'drag' ? Math.sin(t * 9.5) * 0.42 : 0;
        b.leftLeg.rotation.x = damp(b.leftLeg.rotation.x, rest.leftLeg.x + swing, 10, dt);
        b.rightLeg.rotation.x = damp(b.rightLeg.rotation.x, rest.rightLeg.x - swing, 10, dt);
      }
      if (b.tail && rest.tail) {
        b.tail.rotation.y = damp(b.tail.rotation.y, rest.tail.y + Math.sin(t * 3.5) * 0.28, 10, dt);
      }
    }
  }

  /**
   * 单帧推进（同时供离屏预览截图脚本调用，确定性推进到指定姿态）。
   */
  step(dt) {
    this.time += dt;
    const t = this.time;

    if (this.externalModel) {
      this.stepExternalModel(dt);
      return;
    }

    const r = this.rig;
    const s = this.state;

    // 衰减拖拽速度与落地弹跳
    this.dragVel.x = damp(this.dragVel.x, 0, 8, dt);
    this.dragVel.y = damp(this.dragVel.y, 0, 8, dt);
    this.landBounce = damp(this.landBounce, 0, 9, dt);

    // 确定逻辑动作模式
    let mode = s.name || 'idle';
    if (s.dragging) {
      mode = 'drag';
    } else if (s.miniMode) {
      const urgent = ['waiting', 'brief', 'done', 'celebrate', 'error'].includes(s.name);
      if (s.name === 'sleeping') mode = 'sleeping';
      else if (!urgent) mode = s.miniPeeked ? 'wave' : 'mini-peek';
    } else if (s.reactionPose === 'wave.png') {
      mode = 'wave';
    } else if (s.reactionPose === 'error.png') {
      mode = 'error';
    }

    // 待机自主微漫步（每隔十余秒原地欢快小踏步转身看一看，增添真实生命感）
    let idleWalking = false;
    if (mode === 'idle') {
      if (!this.roamPhase.active && t >= this.roamPhase.nextAt) {
        this.roamPhase.active = true;
        this.roamPhase.dir = Math.random() < 0.5 ? -1 : 1;
        this.roamPhase.until = t + 2.6 + Math.random() * 1.4;
      } else if (this.roamPhase.active && t >= this.roamPhase.until) {
        this.roamPhase.active = false;
        this.roamPhase.nextAt = t + 10 + Math.random() * 9;
      }
      idleWalking = this.roamPhase.active;
    } else {
      this.roamPhase.active = false;
    }

    // 自然随机眨眼（每 2.6~5.4 秒眨一次）
    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0 && !this.isBlinking) {
      this.isBlinking = true;
      this.blinkProgress = 0;
      this.blinkTimer = 2.6 + Math.random() * 2.8;
    }
    let blinkWeight = 0;
    if (this.isBlinking) {
      this.blinkProgress += dt / 0.16;
      if (this.blinkProgress >= 1) {
        this.isBlinking = false;
        blinkWeight = 0;
      } else {
        blinkWeight = Math.sin(this.blinkProgress * Math.PI);
      }
    }

    // ── 默认目标姿态参数 ──
    let rootX = 0;
    let rootY = 0;
    let rootRotX = 0;
    let rootRotY = 0;
    let rootRotZ = 0;

    let bodyY = 0.76 + Math.sin(t * 2.3) * 0.018;
    let bodyRotX = 0;
    let bodyRotY = 0;
    let bodyRotZ = Math.sin(t * 1.15) * 0.018;
    let bodyScaleX = 1 + Math.sin(t * 2.3) * 0.012;
    let bodyScaleY = 1 - Math.sin(t * 2.3) * 0.012;

    // 鼠标凝视目标（默认柔和追随鼠标）
    let trackFactor = 1.0;
    let headRotX = 0;
    let headRotY = 0;
    let headRotZ = 0;

    let lEarZ = 0.04 + Math.sin(t * 1.8) * 0.03;
    let rEarZ = -0.04 - Math.sin(t * 1.8 + 0.4) * 0.03;

    let lArmX = 0.05;
    let lArmZ = -0.14;
    let rArmX = 0.05;
    let rArmZ = 0.14;

    let lLegX = 0;
    let lLegZ = 0;
    let rLegX = 0;
    let rLegZ = 0;

    let tailSpeed = 2.6;
    let tailAmp = 0.24;
    let tailLift = 0.12;

    // 表情控制
    let mouthType = 'smile'; // smile | open | o | sad
    let leftEyeMode = 'open'; // open | happy | sleep
    let rightEyeMode = 'open';
    let lBrowZ = 0;
    let rBrowZ = 0;
    let lBrowY = 0.94;
    let rBrowY = 0.94;
    let showVFingers = false;

    // 道具显隐
    const propTarget = {
      magnifier: false,
      book: false,
      pencil: false,
      notepad: false,
      briefCard: false,
    };

    // ── 按当前连续动态模式设定骨骼目标 ──
    switch (mode) {
      case 'idle': {
        if (idleWalking) {
          const stepPhase = t * 6.8;
          rootY = Math.abs(Math.sin(stepPhase)) * 0.08;
          rootRotY = this.roamPhase.dir * 0.34;
          bodyRotZ = Math.sin(stepPhase) * 0.06;
          lLegX = Math.sin(stepPhase) * 0.55;
          rLegX = -Math.sin(stepPhase) * 0.55;
          lArmX = -Math.sin(stepPhase) * 0.45;
          rArmX = Math.sin(stepPhase) * 0.45;
          tailSpeed = 6.5;
          tailAmp = 0.38;
          tailLift = 0.28;
        }
        break;
      }

      case 'wave':
      case 'done':
      case 'drafting': {
        rootRotY = -0.22;
        bodyRotZ = -0.04 + Math.sin(t * 6.5) * 0.03;
        headRotZ = -0.06;
        // 右手向外上方高举欢快左右挥手（右手系：+Z 向外上方抬起！）
        rArmX = -0.32;
        rArmZ = 2.28 + Math.sin(t * 10.5) * 0.34;
        lArmZ = -0.2;
        mouthType = 'open';
        rightEyeMode = 'happy';
        tailSpeed = 8.0;
        tailAmp = 0.42;
        tailLift = 0.3;
        if (mode === 'done') {
          rootY = Math.abs(Math.sin(t * 5.2)) * 0.14;
        }
        break;
      }

      case 'listening': {
        rootRotY = 0.22;
        headRotZ = 0.14 + Math.sin(t * 2.2) * 0.04;
        headRotY = -0.14;
        // 左手向外上方抬起拢在耳后倾听（左手系：-Z 向外上方抬起！）
        lArmX = -0.35;
        lArmZ = -2.05 - Math.sin(t * 3.0) * 0.08;
        lEarZ = 0.22;
        lBrowY = 0.98;
        lBrowZ = -0.18;
        tailSpeed = 3.6;
        break;
      }

      case 'thinking': {
        trackFactor = 0.35;
        headRotZ = -0.13 + Math.sin(t * 1.6) * 0.035;
        headRotX = -0.08;
        // 右手向前内上方弯起托住粉嫩下巴
        rArmX = -1.68;
        rArmZ = -0.46 + Math.sin(t * 2.2) * 0.04;
        lArmZ = -0.18;
        mouthType = 'o';
        lBrowY = 0.98;
        lBrowZ = 0.22;
        rBrowZ = -0.08;
        tailSpeed = 1.6;
        tailAmp = 0.14;
        break;
      }

      case 'reading': {
        trackFactor = 0.28;
        // 坐姿：身子坐下，双腿向前伸直微张露出小粉蹄
        bodyY = 0.56 + Math.sin(t * 2.2) * 0.012;
        lLegX = -1.38;
        rLegX = -1.38;
        lLegZ = -0.26;
        rLegZ = 0.26;
        // 双手向前内收稳稳捧住蓝皮小书两边
        lArmX = -1.18;
        rArmX = -1.18;
        lArmZ = 0.34;
        rArmZ = -0.34;
        headRotX = 0.14;
        headRotY = Math.sin(t * 1.9) * 0.13;
        propTarget.book = true;
        tailSpeed = 2.4;
        break;
      }

      case 'searching': {
        trackFactor = 0.45;
        bodyRotX = 0.08;
        // 左手向前举起放大镜，镜圈稳稳停在左眼前方并左右扫描
        const scan = Math.sin(t * 2.4);
        lArmX = -1.48 + scan * 0.06;
        lArmZ = -0.16 + scan * 0.1;
        rArmZ = 0.36;
        headRotY = scan * 0.16;
        headRotZ = scan * 0.05;
        mouthType = 'open';
        propTarget.magnifier = true;
        tailSpeed = 5.4;
        tailAmp = 0.34;
        break;
      }

      case 'working': {
        trackFactor = 0.25;
        // 坐姿微前倾，左手拿黄铅笔在白色小本上连续画圈写字
        bodyY = 0.56 + Math.sin(t * 3.2) * 0.012;
        bodyRotX = 0.1;
        lLegX = -1.38;
        rLegX = -1.38;
        lLegZ = -0.26;
        rLegZ = 0.26;
        lArmX = -1.15 + Math.sin(t * 9.5) * 0.1;
        lArmZ = 0.32 + Math.cos(t * 9.5) * 0.14;
        rArmX = -1.02;
        rArmZ = -0.28;
        headRotX = 0.2 + Math.sin(t * 4.8) * 0.04;
        headRotY = Math.sin(t * 3.2) * 0.08;
        mouthType = 'open';
        propTarget.pencil = true;
        propTarget.notepad = true;
        tailSpeed = 5.2;
        tailAmp = 0.3;
        break;
      }

      case 'waiting': {
        // 礼貌抬起左手掌微微轻晃提醒确认
        lArmX = -0.52;
        lArmZ = -1.68 - Math.sin(t * 4.2) * 0.12;
        rArmZ = 0.18;
        headRotZ = 0.06;
        bodyY = 0.76 + Math.abs(Math.sin(t * 3.6)) * 0.035;
        tailSpeed = 4.2;
        break;
      }

      case 'brief': {
        // 双手捧起蓝边迷你简报卡展示
        lArmX = -1.12;
        rArmX = -1.12;
        lArmZ = 0.3;
        rArmZ = -0.3;
        bodyRotY = Math.sin(t * 2.4) * 0.12;
        bodyY = 0.76 + Math.abs(Math.sin(t * 4.4)) * 0.045;
        mouthType = 'open';
        propTarget.briefCard = true;
        tailSpeed = 6.2;
        tailAmp = 0.35;
        break;
      }

      case 'celebrate': {
        trackFactor = 0.25;
        const jumpWave = Math.abs(Math.sin(t * 5.6));
        rootY = jumpWave * 0.26;
        bodyScaleX = 1 + (1 - jumpWave) * 0.06;
        bodyScaleY = 1 - (1 - jumpWave) * 0.05;
        bodyRotZ = Math.sin(t * 5.6) * 0.07;
        // 双臂高高向外上方张开欢呼比耶！
        lArmX = -0.25;
        rArmX = -0.25;
        lArmZ = -2.28 - Math.sin(t * 11) * 0.16;
        rArmZ = 2.28 + Math.sin(t * 11) * 0.16;
        lLegZ = -0.38;
        rLegZ = 0.38;
        lLegX = -0.18;
        rLegX = -0.18;
        leftEyeMode = 'happy';
        rightEyeMode = 'happy';
        mouthType = 'open';
        showVFingers = true;
        tailSpeed = 12.0;
        tailAmp = 0.5;
        tailLift = 0.35;
        break;
      }

      case 'error': {
        trackFactor = 0.25;
        bodyRotX = 0.08;
        headRotX = 0.14;
        headRotZ = Math.sin(t * 2.6) * 0.05;
        lEarZ = -0.46;
        rEarZ = 0.46;
        lArmX = -0.58;
        rArmX = -0.58;
        lArmZ = 0.32;
        rArmZ = -0.32;
        mouthType = 'sad';
        lBrowZ = 0.32;
        rBrowZ = -0.32;
        tailSpeed = 1.0;
        tailAmp = 0.06;
        tailLift = -0.25;
        break;
      }

      case 'sleeping': {
        trackFactor = 0;
        // 微侧身 3D 趴卧安睡姿势：完整展现圆润趴卧身体、斑点、小手枕头与翘起小尾巴！
        const breath = Math.sin(t * 1.35);
        rootRotY = -0.62;
        bodyY = 0.54 + breath * 0.014;
        bodyRotX = 1.15;
        bodyScaleX = 1.04 + breath * 0.02;
        bodyScaleY = 0.96 - breath * 0.015;
        headRotX = -0.96;
        headRotY = 0.48;
        headRotZ = 0.1;
        lArmX = -1.45;
        rArmX = -1.45;
        lArmZ = 0.26;
        rArmZ = -0.26;
        lLegX = 0.88;
        rLegX = 0.88;
        lLegZ = -0.22;
        rLegZ = 0.22;
        lEarZ = -0.18;
        rEarZ = 0.18;
        leftEyeMode = 'sleep';
        rightEyeMode = 'sleep';
        mouthType = 'smile';
        tailSpeed = 0.9;
        tailAmp = 0.08;
        tailLift = -0.12;
        break;
      }

      case 'drag': {
        trackFactor = 0.2;
        rootY = 0.16 + Math.sin(t * 5.2) * 0.03;
        // 随实际拖拽速度产生真实物理惯性摆动
        rootRotZ = -this.dragVel.x * 0.24 + Math.sin(t * 6.5) * 0.06;
        lArmZ = -0.95 - Math.sin(t * 10) * 0.16;
        rArmZ = 0.95 + Math.sin(t * 10) * 0.16;
        lLegX = Math.sin(t * 9.5) * 0.48;
        rLegX = -Math.sin(t * 9.5) * 0.48;
        lLegZ = -0.18 - this.dragVel.x * 0.2;
        rLegZ = 0.18 - this.dragVel.x * 0.2;
        lEarZ = 0.22;
        rEarZ = -0.22;
        mouthType = 'o';
        tailSpeed = 9.0;
        tailAmp = 0.4;
        break;
      }

      case 'mini-peek': {
        trackFactor = 0.5;
        const sideSign = s.miniEdge === 'left' ? -1 : 1;
        rootX = sideSign * 0.24;
        rootRotY = -sideSign * 0.36;
        rootRotZ = sideSign * 0.24;
        // 贴边伸出两只小粉手扒在屏幕边缘
        lArmX = -0.82;
        rArmX = -0.82;
        lArmZ = sideSign === 1 ? 0.35 : -0.68;
        rArmZ = sideSign === 1 ? 0.68 : -0.35;
        mouthType = 'open';
        if (sideSign === 1) leftEyeMode = 'happy';
        else rightEyeMode = 'happy';
        tailSpeed = 4.2;
        break;
      }
    }

    // 落地 Q 弹 Squash & Stretch 叠加
    if (this.landBounce > 0.01) {
      const sq = Math.sin(this.landBounce * Math.PI * 1.5) * this.landBounce * 0.12;
      bodyScaleX += sq;
      bodyScaleY -= sq;
    }

    // ── 平滑应用所有骨骼变换（指数阻尼）──
    const smooth = 9.5;
    dampVec3(r.root.position, rootX, rootY, 0, smooth, dt);
    dampEuler(r.root.rotation, rootRotX, rootRotY, rootRotZ, smooth, dt);

    r.body.position.y = damp(r.body.position.y, bodyY, smooth, dt);
    dampEuler(r.body.rotation, bodyRotX, bodyRotY, bodyRotZ, smooth, dt);
    dampVec3(r.body.scale, bodyScaleX, bodyScaleY, bodyScaleX, smooth, dt);

    // 头部 = 动作基础角 + 实时鼠标 3D 凝视
    const targetHeadY = headRotY + this.look.x * 0.42 * trackFactor;
    const targetHeadX = headRotX + this.look.y * 0.24 * trackFactor;
    const targetHeadZ = headRotZ - this.look.x * 0.07 * trackFactor;
    dampEuler(r.head.rotation, targetHeadX, targetHeadY, targetHeadZ, 10, dt);

    // 耳朵 & 吊牌惯性轻摆
    r.leftEar.rotation.z = damp(r.leftEar.rotation.z, lEarZ, 10, dt);
    r.rightEar.rotation.z = damp(r.rightEar.rotation.z, rEarZ, 10, dt);
    r.medal.rotation.z = damp(r.medal.rotation.z, -bodyRotZ * 1.8 - rootRotZ * 1.2, 8, dt);

    // 双臂与双腿
    dampEuler(r.leftArm.pivot.rotation, lArmX, 0, lArmZ, 11, dt);
    dampEuler(r.rightArm.pivot.rotation, rArmX, 0, rArmZ, 11, dt);
    dampEuler(r.leftLeg.pivot.rotation, lLegX, 0, lLegZ, 11, dt);
    dampEuler(r.rightLeg.pivot.rotation, rLegX, 0, rLegZ, 11, dt);
    r.leftArm.vFingers.visible = showVFingers;
    r.rightArm.vFingers.visible = showVFingers;

    // 两节柔性尾巴连续正弦摆动
    const tailWave = Math.sin(t * tailSpeed) * tailAmp;
    r.tail1.rotation.y = damp(r.tail1.rotation.y, tailWave, 10, dt);
    r.tail1.rotation.x = damp(r.tail1.rotation.x, tailLift, 8, dt);
    r.tail2.rotation.y = damp(r.tail2.rotation.y, Math.sin(t * tailSpeed - 0.85) * tailAmp * 1.25, 10, dt);

    // ── 眼睛、真实 3D 眨眼、眼球追踪与眉毛 ──
    const updateEye = (eye, eyeMode, browZ, browY) => {
      const isHappy = eyeMode === 'happy';
      const isSleep = eyeMode === 'sleep';
      eye.eyeballGroup.visible = !isHappy && !isSleep;
      eye.eyelid.visible = !isHappy && !isSleep;
      eye.happyArc.visible = isHappy;
      eye.sleepArc.visible = isSleep;

      // 眼球独立微移追鼠标
      eye.eyeballGroup.position.x = damp(eye.eyeballGroup.position.x, this.look.x * 0.032 * trackFactor, 14, dt);
      eye.eyeballGroup.position.y = damp(eye.eyeballGroup.position.y, -this.look.y * 0.024 * trackFactor, 14, dt);

      // 3D 上眼睑下拉眨眼
      const lidTarget = -Math.PI * 0.62 + blinkWeight * Math.PI * 0.56;
      eye.eyelid.rotation.x = damp(eye.eyelid.rotation.x, lidTarget, 28, dt);

      eye.browPivot.rotation.z = damp(eye.browPivot.rotation.z, browZ, 12, dt);
      eye.browPivot.position.y = damp(eye.browPivot.position.y, browY, 12, dt);
    };

    updateEye(r.leftEye, leftEyeMode, lBrowZ, lBrowY);
    updateEye(r.rightEye, rightEyeMode, rBrowZ, rBrowY);

    // ── 表情嘴型切换 ──
    r.mouths.smile.visible = mouthType === 'smile';
    r.mouths.open.visible = mouthType === 'open';
    r.mouths.o.visible = mouthType === 'o';
    r.mouths.sad.visible = mouthType === 'sad';
    if (mouthType === 'open') {
      const talkPulse = 1 + Math.sin(t * 7.5) * 0.06;
      r.mouths.open.scale.set(1, talkPulse, 1);
    }

    // ── 道具丝滑弹出/收起 ──
    for (const [key, mesh] of Object.entries(r.props)) {
      const active = Boolean(propTarget[key]);
      if (active) {
        mesh.visible = true;
        const sVal = damp(mesh.scale.x, 1, 14, dt);
        mesh.scale.setScalar(sVal);
      } else if (mesh.visible) {
        const sVal = damp(mesh.scale.x, 0.01, 16, dt);
        mesh.scale.setScalar(sVal);
        if (sVal < 0.05) mesh.visible = false;
      }
    }

    // ── 地面接触阴影随高度与姿态动态变化 ──
    const shadowScale = mode === 'sleeping' ? 1.24 : Math.max(0.55, 1 - rootY * 0.9);
    r.shadowPlane.scale.set(shadowScale, shadowScale, 1);
    r.shadowPlane.material.opacity = mode === 'mini-peek' || mode === 'drag' ? 0.16 : 0.85 * shadowScale;
  }
}
