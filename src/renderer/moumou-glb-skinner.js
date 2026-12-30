import * as THREE from 'three';

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * 在 1024x512 Canvas 上生成地面柔和投影贴图。
 */
function createGroundShadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(128, 128, 10, 128, 128, 122);
  grad.addColorStop(0, 'rgba(20, 28, 45, 0.34)');
  grad.addColorStop(0.55, 'rgba(20, 28, 45, 0.14)');
  grad.addColorStop(1, 'rgba(20, 28, 45, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(canvas);
}

function createBriefCardTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 340;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#339af0';
  ctx.fillRect(0, 0, 512, 340);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.roundRect(28, 28, 456, 284, 34);
  ctx.fill();
  ctx.fillStyle = '#4dabf7';
  ctx.beginPath();
  ctx.roundRect(84, 112, 260, 28, 14);
  ctx.fill();
  ctx.beginPath();
  ctx.roundRect(84, 178, 320, 28, 14);
  ctx.fill();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 给混元 3D 生成的无骨骼高精静态网格（moumou.glb）自动绑定 10 根平滑权重骨骼（THREE.SkinnedMesh）：
 * 100% 保留原始 49k 面精雕几何与 2K PBR 纹理，同时赋予头部转头追鼠标、双耳抖动/垂耳、
 * 双臂抬手挥舞、双腿迈步/坐姿/拎起晃动、尾巴持续摇摆与 3D 道具挂槽！
 *
 * 骨骼索引约定：
 *   0: hips (根躯干)
 *   1: spine (上半身)
 *   2: head (大头)
 *   3: leftEar (左耳，x < 0)
 *   4: rightEar (右耳，x > 0，带黑斑)
 *   5: leftArm (左臂，x < 0)
 *   6: rightArm (右臂，x > 0)
 *   7: leftLeg (左腿，x < 0)
 *   8: rightLeg (右腿，x > 0)
 *   9: tail (后尾，z < -0.20)
 */
export function buildAutoSkinnedGlbRig(gltfScene) {
  let sourceMesh = null;
  gltfScene.traverse((obj) => {
    if (!sourceMesh && obj.isMesh && obj.geometry) {
      sourceMesh = obj;
    }
  });
  if (!sourceMesh) {
    throw new Error('No mesh found inside GLB');
  }

  // 克隆几何并烘焙其世界变换（防止源节点带偏移或旋转）
  gltfScene.updateMatrixWorld(true);
  const geom = sourceMesh.geometry.clone();
  geom.applyMatrix4(sourceMesh.matrixWorld);
  geom.computeBoundingBox();

  const rawBox = geom.boundingBox;
  const rawSize = rawBox.getSize(new THREE.Vector3());
  const rawCenter = rawBox.getCenter(new THREE.Vector3());

  // 归一化到标准桌宠高度 2.22，脚底精确对齐 y=0，X 居中，Z 居中偏前
  const targetHeight = 2.22;
  const scale = targetHeight / (rawSize.y || 1);
  const centerX = rawCenter.x;
  const minY = rawBox.min.y;
  // 以脚底/躯干中心为 Z=0（尾巴在 -Z 突出，所以用躯干中心偏移）
  const centerZ = (rawBox.min.z + rawBox.max.z) * 0.5 + 0.04 * rawSize.z;

  const posAttr = geom.attributes.position;
  const count = posAttr.count;
  for (let i = 0; i < count; i += 1) {
    const nx = (posAttr.getX(i) - centerX) * scale;
    const ny = (posAttr.getY(i) - minY) * scale;
    const nz = (posAttr.getZ(i) - centerZ) * scale;
    posAttr.setXYZ(i, nx, ny, nz);
  }
  posAttr.needsUpdate = true;
  geom.computeBoundingBox();
  geom.computeBoundingSphere();

  const H = targetHeight; // 2.22

  // ── 基于实测 moumou.glb 截面比例定义的 10 根层级骨骼 ──
  // 原始高度 1.127 -> 缩放约 1.97x，所有比例按归一化高度 H 表达
  const hips = new THREE.Bone();
  hips.name = 'hips';
  hips.position.set(0, H * 0.24, 0);

  const spine = new THREE.Bone();
  spine.name = 'spine';
  spine.position.set(0, H * 0.14, 0); // 世界 y ≈ 0.38 H
  hips.add(spine);

  const head = new THREE.Bone();
  head.name = 'head';
  head.position.set(0, H * 0.115, 0.02); // 世界 y ≈ 0.495 H（脖颈项圈处）
  spine.add(head);

  const leftEar = new THREE.Bone();
  leftEar.name = 'leftEar';
  leftEar.position.set(-H * 0.225, H * 0.335, -0.02); // 世界 (-0.50, 0.83 H, 0)
  head.add(leftEar);

  const rightEar = new THREE.Bone();
  rightEar.name = 'rightEar';
  rightEar.position.set(H * 0.225, H * 0.335, -0.02);
  head.add(rightEar);

  const leftArm = new THREE.Bone();
  leftArm.name = 'leftArm';
  leftArm.position.set(-H * 0.185, H * 0.025, 0.0); // 世界 (-0.41, 0.405 H, 0)
  spine.add(leftArm);

  const rightArm = new THREE.Bone();
  rightArm.name = 'rightArm';
  rightArm.position.set(H * 0.185, H * 0.025, 0.0);
  spine.add(rightArm);

  const leftLeg = new THREE.Bone();
  leftLeg.name = 'leftLeg';
  leftLeg.position.set(-H * 0.095, -H * 0.08, -0.01); // 世界 (-0.21, 0.16 H)
  hips.add(leftLeg);

  const rightLeg = new THREE.Bone();
  rightLeg.name = 'rightLeg';
  rightLeg.position.set(H * 0.095, -H * 0.08, -0.01);
  hips.add(rightLeg);

  const tail = new THREE.Bone();
  tail.name = 'tail';
  tail.position.set(0, -H * 0.055, -H * 0.19); // 世界 (0, 0.185 H, -0.42)
  hips.add(tail);

  const boneList = [hips, spine, head, leftEar, rightEar, leftArm, rightArm, leftLeg, rightLeg, tail];

  // ── 为全部 28,591 个顶点计算平滑无撕裂骨骼蒙皮权重 ──
  const skinIndices = new Uint16Array(count * 4);
  const skinWeights = new Float32Array(count * 4);

  for (let i = 0; i < count; i += 1) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    const yn = y / H; // 0..1 归一化高度
    const xn = x / H;
    const zn = z / H;

    // 累加各骨骼原始权重（之后取 Top-4 并严格归一化）
    const w = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

    // 1. 头部区域 (yn >= 0.47，在 0.465..0.535 之间与 spine 平滑过渡保护项圈和下巴)
    const headFactor = smoothstep(0.465, 0.535, yn);

    // 2. 双耳区域（位于头上部 yn >= 0.72 且远离头中心 |xn| >= 0.215）
    const earVert = smoothstep(0.71, 0.79, yn);
    const lEarFactor = headFactor * earVert * smoothstep(-0.21, -0.275, xn);
    const rEarFactor = headFactor * earVert * smoothstep(0.21, 0.275, xn);
    const pureHead = Math.max(0, headFactor - lEarFactor - rEarFactor);

    w[2] += pureHead;
    w[3] += lEarFactor;
    w[4] += rEarFactor;

    // 3. 身体下部剩余权重 (1 - headFactor)
    const belowHead = 1 - headFactor;
    if (belowHead > 0.0001) {
      // 后尾：位于背部下方突出区域 zn < -0.19 且 yn in [0.06, 0.30]
      const tailFactor =
        belowHead *
        smoothstep(-0.185, -0.23, zn) *
        smoothstep(0.05, 0.11, yn) *
        (1 - smoothstep(0.26, 0.32, yn));

      // 左右臂：位于躯干外侧 |xn| > 0.175 且 yn in [0.16, 0.46] 且不在后尾
      const armVert = smoothstep(0.155, 0.205, yn) * (1 - smoothstep(0.44, 0.49, yn));
      const armNotTail = 1 - smoothstep(-0.15, -0.21, zn);
      const lArmFactor = belowHead * armVert * armNotTail * smoothstep(-0.172, -0.228, xn);
      const rArmFactor = belowHead * armVert * armNotTail * smoothstep(0.172, 0.228, xn);

      // 左右腿：位于下半部 yn < 0.21 且靠中心 |xn| < 0.20 且不在后尾
      const legVert = 1 - smoothstep(0.135, 0.215, yn);
      const legNotTail = 1 - smoothstep(-0.155, -0.205, zn);
      const lLegFactor = belowHead * legVert * legNotTail * (1 - smoothstep(-0.02, 0.02, xn));
      const rLegFactor = belowHead * legVert * legNotTail * smoothstep(-0.02, 0.02, xn);

      // 躯干上下分工：spine (上部) vs hips (下部)
      const limbTotal = tailFactor + lArmFactor + rArmFactor + lLegFactor + rLegFactor;
      const core = Math.max(0, belowHead - limbTotal);
      const upperCore = core * smoothstep(0.22, 0.37, yn);
      const lowerCore = core - upperCore;

      w[0] += lowerCore;
      w[1] += upperCore;
      w[5] += lArmFactor;
      w[6] += rArmFactor;
      w[7] += lLegFactor;
      w[8] += rLegFactor;
      w[9] += tailFactor;
    }

    // 选出权重最大的前 4 根骨骼并归一化到和为 1.0
    const pairs = [];
    for (let b = 0; b < 10; b += 1) {
      if (w[b] > 1e-5) pairs.push([b, w[b]]);
    }
    pairs.sort((a, b) => b[1] - a[1]);
    const top4 = pairs.slice(0, 4);
    let sum = 0;
    for (const p of top4) sum += p[1];
    if (sum <= 1e-6) {
      skinIndices[i * 4] = 0;
      skinWeights[i * 4] = 1;
    } else {
      for (let k = 0; k < 4; k += 1) {
        if (k < top4.length) {
          skinIndices[i * 4 + k] = top4[k][0];
          skinWeights[i * 4 + k] = top4[k][1] / sum;
        } else {
          skinIndices[i * 4 + k] = 0;
          skinWeights[i * 4 + k] = 0;
        }
      }
    }
  }

  geom.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  geom.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));

  // 克隆原始材质并微调金属/粗糙度，让盲盒磨砂质感在 WebGL 棚拍光下还原如混元预览般明亮通透
  const rawMat = Array.isArray(sourceMesh.material) ? sourceMesh.material[0] : sourceMesh.material;
  const mat = rawMat.clone();
  mat.skinning = true;
  if ('metalness' in mat) mat.metalness = 0.04;
  if ('roughness' in mat) mat.roughness = 0.72;

  const skinnedMesh = new THREE.SkinnedMesh(geom, mat);
  skinnedMesh.frustumCulled = false;

  const root = new THREE.Group();
  root.add(hips);
  root.add(skinnedMesh);

  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(boneList);
  skinnedMesh.bind(skeleton);

  // ── 挂载 3D 互动道具到精雕模型的真实骨骼插槽上 ──
  const props = {};
  const medalMat = new THREE.MeshPhysicalMaterial({ color: 0xf9cd34, roughness: 0.34, clearcoat: 0.3 });
  const blueMat = new THREE.MeshPhysicalMaterial({ color: 0x238be6, roughness: 0.38, clearcoat: 0.25 });
  const pinkMat = new THREE.MeshStandardMaterial({ color: 0xf4a0b2, roughness: 0.5 });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0xf0dfca, roughness: 0.58 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x2b2220, roughness: 0.5 });

  // 1) 黄框放大镜（挂在左臂末端）
  const magnifier = new THREE.Group();
  const magRing = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.04, 16, 36), medalMat);
  const magGlass = new THREE.Mesh(
    new THREE.CircleGeometry(0.22, 32),
    new THREE.MeshPhysicalMaterial({
      color: 0xdff6ff,
      roughness: 0.08,
      transparent: true,
      opacity: 0.45,
      clearcoat: 1.0,
    })
  );
  const magHandle = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.24, 10, 14), blueMat);
  magHandle.position.set(0, -0.36, 0);
  magnifier.add(magRing, magGlass, magHandle);
  magnifier.position.set(-0.22, -0.36, 0.22);
  magnifier.rotation.set(Math.PI / 2 - 0.1, 0.18, -0.22);
  magnifier.visible = false;
  leftArm.add(magnifier);
  props.magnifier = magnifier;

  // 2) 打开的蓝皮小书（挂在胸前 spine）
  const book = new THREE.Group();
  const bookCoverMat = new THREE.MeshStandardMaterial({ color: 0x3898ec, roughness: 0.45 });
  const bookPageMat = new THREE.MeshStandardMaterial({ color: 0xfffef8, roughness: 0.78 });
  for (const side of [-1, 1]) {
    const pg = new THREE.Group();
    const cover = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.38, 0.026), bookCoverMat);
    cover.position.set(side * 0.16, 0, -0.015);
    const pages = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.35, 0.028), bookPageMat);
    pages.position.set(side * 0.15, 0, 0.01);
    pg.add(cover, pages);
    pg.rotation.y = -side * 0.42;
    book.add(pg);
  }
  book.position.set(0, -0.14, 0.56);
  book.rotation.x = -0.36;
  book.visible = false;
  spine.add(book);
  props.book = book;

  // 3) 黄色小铅笔 + 白色笔记本（working 写字状态）
  const pencil = new THREE.Group();
  const pShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.36, 12), medalMat);
  const pTip = new THREE.Mesh(new THREE.ConeGeometry(0.038, 0.1, 12), woodMat);
  pTip.position.y = -0.23;
  pTip.rotation.x = Math.PI;
  const pLead = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.036, 10), darkMat);
  pLead.position.y = -0.27;
  pLead.rotation.x = Math.PI;
  const pEraser = new THREE.Mesh(new THREE.CylinderGeometry(0.037, 0.037, 0.065, 12), pinkMat);
  pEraser.position.y = 0.21;
  pencil.add(pShaft, pTip, pLead, pEraser);
  pencil.position.set(-0.2, -0.32, 0.14);
  pencil.rotation.set(0.75, 0.1, -0.45);
  pencil.visible = false;
  leftArm.add(pencil);
  props.pencil = pencil;

  const notepad = new THREE.Mesh(
    new THREE.BoxGeometry(0.52, 0.045, 0.38),
    new THREE.MeshStandardMaterial({ color: 0xfbf8f0, roughness: 0.72 })
  );
  notepad.position.set(0, -0.28, 0.56);
  notepad.rotation.x = 0.34;
  notepad.visible = false;
  spine.add(notepad);
  props.notepad = notepad;

  // 4) 圆角蓝边迷你简报卡（brief 状态）
  const briefCard = new THREE.Mesh(
    new THREE.BoxGeometry(0.68, 0.44, 0.045),
    new THREE.MeshStandardMaterial({ map: createBriefCardTexture(), roughness: 0.42 })
  );
  briefCard.position.set(0, -0.1, 0.56);
  briefCard.visible = false;
  spine.add(briefCard);
  props.briefCard = briefCard;

  // ── 容器 + 地面柔和接触阴影 ──
  const container = new THREE.Group();
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(1.55, 1.05),
    new THREE.MeshBasicMaterial({
      map: createGroundShadowTexture(),
      transparent: true,
      depthWrite: false,
      opacity: 0.78,
    })
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = 0.01;
  container.add(shadowPlane);
  container.add(root);

  const bones = {
    hips,
    spine,
    head,
    leftEar,
    rightEar,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    tail,
  };

  const restPos = {};
  for (const [k, b] of Object.entries(bones)) {
    restPos[k] = b.position.clone();
  }

  return {
    isAutoSkinnedGlb: true,
    wrapper: container,
    root,
    skinnedMesh,
    skeleton,
    bones,
    restPos,
    props,
    shadowPlane,
    mixer: null,
    actions: {},
    activeAction: null,
    animations: [],
  };
}
