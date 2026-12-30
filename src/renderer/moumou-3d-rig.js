import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { buildAutoSkinnedGlbRig } from './moumou-glb-skinner.js';

/**
 * 在 1024x1024 Canvas 上绘制无缝奶牛斑点 UV 贴图（用于圆润身体，绝不穿模浮空）。
 */
function createBodySpotTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');

  // 温暖奶油白底色
  ctx.fillStyle = '#faf3e6';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // 柔和微暖腹底渐变
  const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
  grad.addColorStop(0, 'rgba(255,255,255,0.22)');
  grad.addColorStop(0.75, 'rgba(246,232,214,0.0)');
  grad.addColorStop(1, 'rgba(222,202,182,0.26)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  function drawBlob(cx, cy, rx, ry, rot = 0) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.fillStyle = '#332d2b';
    ctx.beginPath();
    ctx.moveTo(rx, 0);
    ctx.bezierCurveTo(rx, ry * 0.65, rx * 0.55, ry, 0, ry * 0.96);
    ctx.bezierCurveTo(-rx * 0.68, ry * 1.04, -rx * 1.02, ry * 0.52, -rx * 0.94, 0);
    ctx.bezierCurveTo(-rx * 1.0, -ry * 0.62, -rx * 0.45, -ry * 1.04, 0.08 * rx, -ry * 0.94);
    ctx.bezierCurveTo(rx * 0.66, -ry * 0.98, rx * 1.02, -ry * 0.48, rx, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // Three.js SphereGeometry UV: u=0.25 朝向 +Z（正前方），u=0.75 朝向 -Z（正后方）
  // 正面左胸上斑 & 右下腹大斑（严格对齐母版 moumou-3d-turnaround.jpg）
  drawBlob(185, 225, 44, 58, 0.18);
  drawBlob(340, 322, 54, 66, -0.35);
  // 侧面与背面不对称奶牛斑
  drawBlob(690, 290, 68, 74, 0.25);
  drawBlob(825, 210, 56, 48, -0.2);
  drawBlob(855, 345, 40, 44, 0.15);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * 右耳内侧标志性黑尖斑点贴图。
 */
function createRightEarTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#faf3e6';
  ctx.fillRect(0, 0, 512, 512);

  // 耳朵远端下侧标志性圆润黑斑（与母版一致）
  ctx.fillStyle = '#332d2b';
  ctx.beginPath();
  ctx.ellipse(270, 355, 118, 86, -0.15, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 钟表挂坠高清表盘贴图（青蓝底 + 亮黄 L 形指针）。
 */
function createClockFaceTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#2499c7';
  ctx.fillRect(0, 0, 256, 256);

  const rad = ctx.createRadialGradient(110, 100, 12, 128, 128, 126);
  rad.addColorStop(0, '#3bb8e3');
  rad.addColorStop(1, '#1a7ea8');
  ctx.fillStyle = rad;
  ctx.beginPath();
  ctx.arc(128, 128, 124, 0, Math.PI * 2);
  ctx.fill();

  // 标志 L 形黄色指针
  ctx.strokeStyle = '#ffdf4d';
  ctx.lineWidth = 24;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(128, 66);
  ctx.lineTo(128, 134);
  ctx.lineTo(182, 134);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 迷你简报卡片贴图（圆角蓝框白底 + 两条简洁蓝横线）。
 */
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
 * 脚底柔和接触阴影贴图。
 */
function createShadowTexture() {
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

/**
 * 雕塑柔和的梨形球体（让头部与身体比纯球更饱满软萌，接近母版盲盒比例）。
 */
function createSculptedSphere(radius, widthSeg, heightSeg, deformFn) {
  const geo = new THREE.SphereGeometry(radius, widthSeg, heightSeg);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const [nx, ny, nz] = deformFn(x, y, z, radius);
    pos.setXYZ(i, nx, ny, nz);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * 创建一套完整的 3D 盲盒手办质感「哞哞」分层骨骼模型。
 */
export function createMouMou3DRig() {
  // ── 盲盒磨砂软黏土 PBR 材质组 ──
  const creamMat = new THREE.MeshPhysicalMaterial({
    color: 0xfffaf0,
    roughness: 0.64,
    metalness: 0.0,
    sheen: 0.35,
    sheenRoughness: 0.72,
    sheenColor: new THREE.Color(0xffffff),
  });

  const bodySpotMat = new THREE.MeshPhysicalMaterial({
    map: createBodySpotTexture(),
    roughness: 0.64,
    metalness: 0.0,
    sheen: 0.32,
    sheenRoughness: 0.74,
    sheenColor: new THREE.Color(0xffffff),
  });

  const spotMat = new THREE.MeshStandardMaterial({
    color: 0x332d2b,
    roughness: 0.64,
    metalness: 0.0,
  });

  const snoutMat = new THREE.MeshPhysicalMaterial({
    color: 0xffb3c2,
    roughness: 0.4,
    metalness: 0.0,
    clearcoat: 0.16,
    clearcoatRoughness: 0.42,
    sheen: 0.32,
    sheenColor: new THREE.Color(0xffe0e8),
  });

  const pinkHoofMat = new THREE.MeshPhysicalMaterial({
    color: 0xf7a4b6,
    roughness: 0.46,
    metalness: 0.0,
    clearcoat: 0.12,
    clearcoatRoughness: 0.48,
  });

  const hornMat = new THREE.MeshStandardMaterial({
    color: 0xf0dfca,
    roughness: 0.58,
    metalness: 0.0,
  });

  const nostrilMat = new THREE.MeshStandardMaterial({
    color: 0xc26e7f,
    roughness: 0.55,
  });

  const eyeMat = new THREE.MeshPhysicalMaterial({
    color: 0x1c1716,
    roughness: 0.1,
    metalness: 0.05,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
  });

  const eyeHighlightMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

  const darkFeatureMat = new THREE.MeshStandardMaterial({
    color: 0x2b2220,
    roughness: 0.5,
  });

  const mouthInnerMat = new THREE.MeshStandardMaterial({
    color: 0x6f2836,
    roughness: 0.6,
  });

  const tongueMat = new THREE.MeshStandardMaterial({
    color: 0xf07892,
    roughness: 0.45,
  });

  const collarMat = new THREE.MeshPhysicalMaterial({
    color: 0x238be6,
    roughness: 0.36,
    metalness: 0.04,
    clearcoat: 0.28,
    clearcoatRoughness: 0.3,
  });

  const medalMat = new THREE.MeshPhysicalMaterial({
    color: 0xf9cd34,
    roughness: 0.32,
    metalness: 0.08,
    clearcoat: 0.35,
    clearcoatRoughness: 0.25,
  });

  const clockFaceMat = new THREE.MeshStandardMaterial({
    map: createClockFaceTexture(),
    roughness: 0.35,
  });

  const innerEarMat = new THREE.MeshStandardMaterial({
    color: 0xe6d4c5,
    roughness: 0.72,
  });

  const rightEarMat = new THREE.MeshPhysicalMaterial({
    map: createRightEarTexture(),
    roughness: 0.66,
    sheen: 0.25,
    sheenColor: new THREE.Color(0xfff8ee),
  });

  // ── 根容器与地面接触阴影 ──
  const container = new THREE.Group();

  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(1.72, 1.1),
    new THREE.MeshBasicMaterial({
      map: createShadowTexture(),
      transparent: true,
      depthWrite: false,
      opacity: 0.85,
    })
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = 0.01;
  container.add(shadowPlane);

  const root = new THREE.Group();
  container.add(root);

  // ── 身体枢纽（中心位于腹部，便于呼吸、前倾与坐卧）──
  const body = new THREE.Group();
  body.position.set(0, 0.76, 0);
  root.add(body);

  // 圆润梨形胖肚肚
  const torsoGeo = createSculptedSphere(0.58, 40, 32, (x, y, z, r) => {
    const t = y / r; // -1 (底) .. +1 (顶)
    const widthScale = t < 0 ? 1.04 - 0.06 * Math.abs(t) : 1.04 - 0.16 * t;
    const depthScale = t < 0 ? 0.94 : 0.92 - 0.12 * t;
    return [x * widthScale, y * 1.06, z * depthScale];
  });
  const torsoMesh = new THREE.Mesh(torsoGeo, bodySpotMat);
  torsoMesh.castShadow = true;
  torsoMesh.receiveShadow = true;
  body.add(torsoMesh);

  // ── 天蓝立体项圈 + 亮黄圆形钟表挂牌 ──
  const collar = new THREE.Group();
  collar.position.set(0, 0.56, 0.02);
  body.add(collar);

  const collarRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.46, 0.105, 22, 48),
    collarMat
  );
  collarRing.rotation.x = Math.PI / 2 + 0.16;
  collarRing.scale.set(1.06, 1.0, 0.92);
  collar.add(collarRing);

  const medal = new THREE.Group();
  medal.position.set(0, -0.1, 0.52);
  collar.add(medal);

  const medalBody = new THREE.Mesh(
    new THREE.CylinderGeometry(0.165, 0.165, 0.072, 32),
    medalMat
  );
  medalBody.rotation.x = Math.PI / 2;
  medal.add(medalBody);

  const medalRim = new THREE.Mesh(
    new THREE.TorusGeometry(0.145, 0.028, 14, 32),
    medalMat
  );
  medalRim.position.z = 0.025;
  medal.add(medalRim);

  const medalFace = new THREE.Mesh(
    new THREE.CircleGeometry(0.122, 28),
    clockFaceMat
  );
  medalFace.position.z = 0.039;
  medal.add(medalFace);

  // ── 头部枢纽（位于脖颈中心，支持平滑 3D 转头追鼠标）──
  const head = new THREE.Group();
  head.position.set(0, 0.62, 0.02);
  body.add(head);

  // 饱满梨形团子大头（额头圆润、两腮微微鼓出）
  const headGeo = createSculptedSphere(0.76, 48, 36, (x, y, z, r) => {
    const t = y / r;
    const cheekBulge = t < 0.05 ? 1.06 + 0.06 * (1 - Math.abs(t + 0.3)) : 1.0 - 0.08 * t;
    return [x * cheekBulge * 1.04, y * 0.96, z * 0.95];
  });
  const headMesh = new THREE.Mesh(headGeo, creamMat);
  headMesh.position.set(0, 0.56, 0);
  head.add(headMesh);

  // 一对乳白圆润小牛角
  function makeHorn(side) {
    const hGroup = new THREE.Group();
    const hornGeo = new THREE.CapsuleGeometry(0.082, 0.16, 12, 18);
    const horn = new THREE.Mesh(hornGeo, hornMat);
    horn.scale.set(1.0, 1.0, 0.95);
    hGroup.add(horn);
    hGroup.position.set(side * 0.3, 1.24, 0.04);
    hGroup.rotation.z = -side * 0.24;
    hGroup.rotation.x = 0.08;
    return hGroup;
  }
  head.add(makeHorn(-1));
  head.add(makeHorn(1));

  // 一对可动圆润牛耳（右耳带标志性黑尖斑点）
  function makeEar(side) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.72, 0.88, -0.02);

    const earGeo = createSculptedSphere(0.28, 28, 22, (x, y, z, r) => {
      return [x * 1.28, y * 0.78, z * 0.54];
    });
    const earMesh = new THREE.Mesh(earGeo, side === 1 ? rightEarMat : creamMat);
    earMesh.position.set(side * 0.22, 0.02, 0.02);
    earMesh.rotation.z = side * 0.16;
    pivot.add(earMesh);

    // 淡柔耳窝
    const inner = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 18, 14),
      innerEarMat
    );
    inner.scale.set(1.1, 0.62, 0.3);
    inner.position.set(side * 0.2, 0.0, 0.12);
    inner.rotation.z = side * 0.16;
    pivot.add(inner);

    // 右耳标志性黑斑补充立体贴合（保证正面角度绝对清晰醒目）
    if (side === 1) {
      const patch = new THREE.Mesh(
        new THREE.SphereGeometry(0.175, 22, 16),
        spotMat
      );
      patch.scale.set(1.12, 0.58, 0.42);
      patch.position.set(0.32, -0.06, 0.065);
      patch.rotation.z = 0.18;
      pivot.add(patch);
    }

    return pivot;
  }

  const leftEar = makeEar(-1);
  const rightEar = makeEar(1);
  head.add(leftEar);
  head.add(rightEar);

  // ── 标志性大蜜桃粉鼻嘴区 ──
  const snout = new THREE.Group();
  snout.position.set(0, 0.32, 0.55);
  head.add(snout);

  const snoutGeo = createSculptedSphere(0.45, 36, 28, (x, y, z, r) => {
    const t = y / r;
    const w = 1.48 - 0.12 * Math.max(0, t);
    return [x * w, y * 0.88, z * 0.66];
  });
  const snoutMesh = new THREE.Mesh(snoutGeo, snoutMat);
  snout.add(snoutMesh);

  // 两个精致小鼻孔
  for (const side of [-1, 1]) {
    const nostril = new THREE.Mesh(
      new THREE.SphereGeometry(0.048, 16, 12),
      nostrilMat
    );
    nostril.scale.set(1.18, 0.82, 0.5);
    nostril.position.set(side * 0.21, 0.145, 0.265);
    nostril.rotation.z = -side * 0.26;
    snout.add(nostril);
  }

  // 4 种平滑可切表情嘴型
  const mouths = {};

  // 1) 温柔微笑弧线
  const smileCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.22, -0.03, 0.275),
    new THREE.Vector3(-0.11, -0.105, 0.295),
    new THREE.Vector3(0.0, -0.125, 0.302),
    new THREE.Vector3(0.11, -0.105, 0.295),
    new THREE.Vector3(0.22, -0.03, 0.275),
  ]);
  mouths.smile = new THREE.Mesh(
    new THREE.TubeGeometry(smileCurve, 24, 0.022, 10, false),
    new THREE.MeshStandardMaterial({ color: 0x6a2934, roughness: 0.45 })
  );
  snout.add(mouths.smile);

  // 2) 开心张嘴大笑（可爱宽弧 D 形开口 + 立体粉红小舌头）
  const openMouthGroup = new THREE.Group();
  openMouthGroup.position.set(0, -0.02, 0.275);
  const dShape = new THREE.Shape();
  dShape.moveTo(-0.22, 0.02);
  dShape.quadraticCurveTo(0, 0.055, 0.22, 0.02);
  dShape.bezierCurveTo(0.22, -0.17, 0.11, -0.23, 0, -0.23);
  dShape.bezierCurveTo(-0.11, -0.23, -0.22, -0.17, -0.22, 0.02);
  const dGeo = new THREE.ExtrudeGeometry(dShape, {
    depth: 0.045,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.012,
    bevelSegments: 4,
  });
  const mouthCavity = new THREE.Mesh(dGeo, mouthInnerMat);
  mouthCavity.position.z = -0.032;
  openMouthGroup.add(mouthCavity);

  const tongue = new THREE.Mesh(
    new THREE.SphereGeometry(0.115, 20, 14),
    tongueMat
  );
  tongue.scale.set(1.25, 0.62, 0.36);
  tongue.position.set(0, -0.145, 0.022);
  openMouthGroup.add(tongue);
  openMouthGroup.visible = false;
  snout.add(openMouthGroup);
  mouths.open = openMouthGroup;

  // 3) 好奇/思考小圆嘴 "o"
  const oMouth = new THREE.Mesh(
    new THREE.SphereGeometry(0.072, 20, 16),
    mouthInnerMat
  );
  oMouth.scale.set(0.95, 1.15, 0.45);
  oMouth.position.set(0, -0.08, 0.285);
  oMouth.visible = false;
  snout.add(oMouth);
  mouths.o = oMouth;

  // 4) 委屈撇嘴
  const sadCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.15, -0.11, 0.282),
    new THREE.Vector3(-0.07, -0.065, 0.295),
    new THREE.Vector3(0.0, -0.055, 0.298),
    new THREE.Vector3(0.07, -0.065, 0.295),
    new THREE.Vector3(0.15, -0.11, 0.282),
  ]);
  mouths.sad = new THREE.Mesh(
    new THREE.TubeGeometry(sadCurve, 20, 0.02, 10, false),
    new THREE.MeshStandardMaterial({ color: 0x6a2934, roughness: 0.45 })
  );
  mouths.sad.visible = false;
  snout.add(mouths.sad);

  // ── 独立可追踪眼睛 + 3D 眼睑（真眨眼）+ 月牙笑眼 + 独立眉毛 ──
  function makeEyeAssembly(side) {
    const eyeSocket = new THREE.Group();
    eyeSocket.position.set(side * 0.245, 0.745, 0.675);
    eyeSocket.rotation.y = side * 0.16;

    const eyeballGroup = new THREE.Group();
    eyeSocket.add(eyeballGroup);

    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(0.112, 24, 20),
      eyeMat
    );
    ball.scale.set(0.82, 1.12, 0.56);
    eyeballGroup.add(ball);

    // 两大一小晶亮高光
    const hi1 = new THREE.Mesh(new THREE.SphereGeometry(0.032, 12, 10), eyeHighlightMat);
    hi1.position.set(-0.028, 0.045, 0.055);
    eyeballGroup.add(hi1);

    const hi2 = new THREE.Mesh(new THREE.SphereGeometry(0.015, 10, 8), eyeHighlightMat);
    hi2.position.set(0.026, -0.035, 0.058);
    eyeballGroup.add(hi2);

    // 3D 上眼睑（平素藏在眼眶内，眨眼或睡眠时下拉闭合！）
    const eyelid = new THREE.Mesh(
      new THREE.SphereGeometry(0.125, 22, 16, 0, Math.PI * 2, 0, Math.PI * 0.56),
      creamMat
    );
    eyelid.scale.set(0.92, 1.14, 0.66);
    eyelid.rotation.x = -Math.PI * 0.62;
    eyeSocket.add(eyelid);

    // 闭合/安睡时的弯睫毛线
    const sleepCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.09, 0.01, 0.072),
      new THREE.Vector3(0, -0.042, 0.082),
      new THREE.Vector3(0.09, 0.01, 0.072),
    ]);
    const sleepArc = new THREE.Mesh(
      new THREE.TubeGeometry(sleepCurve, 16, 0.019, 8, false),
      darkFeatureMat
    );
    sleepArc.visible = false;
    eyeSocket.add(sleepArc);

    // 开心月牙笑眼（上弯弧）
    const happyCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.1, -0.02, 0.072),
      new THREE.Vector3(0, 0.055, 0.082),
      new THREE.Vector3(0.1, -0.02, 0.072),
    ]);
    const happyArc = new THREE.Mesh(
      new THREE.TubeGeometry(happyCurve, 16, 0.021, 8, false),
      darkFeatureMat
    );
    happyArc.visible = false;
    eyeSocket.add(happyArc);

    // 独立眉毛
    const browPivot = new THREE.Group();
    browPivot.position.set(side * 0.25, 0.94, 0.66);
    browPivot.rotation.y = side * 0.16;
    const browCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.09, -0.015, 0.0),
      new THREE.Vector3(0, 0.028, 0.018),
      new THREE.Vector3(0.09, -0.015, 0.0),
    ]);
    const browMesh = new THREE.Mesh(
      new THREE.TubeGeometry(browCurve, 14, 0.021, 8, false),
      darkFeatureMat
    );
    browPivot.add(browMesh);
    head.add(browPivot);
    head.add(eyeSocket);

    return { eyeSocket, eyeballGroup, eyelid, sleepArc, happyArc, browPivot };
  }

  const leftEye = makeEyeAssembly(-1);
  const rightEye = makeEyeAssembly(1);

  // ── 可动圆润双臂 + 粉嫩小手掌 ──
  function makeArm(side) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.56, 0.34, 0.02);

    const upper = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.155, 0.24, 14, 20),
      creamMat
    );
    upper.position.set(side * 0.05, -0.18, 0);
    upper.rotation.z = side * 0.22;
    pivot.add(upper);

    // 肩部小黑斑（与母版一致）
    const shoulderSpot = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 16, 12),
      spotMat
    );
    shoulderSpot.scale.set(0.75, 1.1, 0.85);
    shoulderSpot.position.set(side * 0.13, -0.06, 0.05);
    pivot.add(shoulderSpot);

    // 粉嫩圆润小手掌 + 迷你手指感
    const handGroup = new THREE.Group();
    handGroup.position.set(side * 0.1, -0.35, 0.02);
    const palm = new THREE.Mesh(
      new THREE.SphereGeometry(0.145, 20, 16),
      pinkHoofMat
    );
    palm.scale.set(1.04, 0.92, 0.86);
    handGroup.add(palm);

    // 侧边可爱小拇指凸起
    const thumb = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.042, 0.05, 8, 12),
      pinkHoofMat
    );
    thumb.position.set(-side * 0.11, 0.02, 0.04);
    thumb.rotation.z = side * 0.65;
    handGroup.add(thumb);

    // 可切换的庆祝剪刀手 V（仅 celebrate 时显现）
    const vFingers = new THREE.Group();
    const f1 = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, 0.13, 8, 12), pinkHoofMat);
    f1.position.set(-0.045, -0.14, 0.02);
    f1.rotation.z = -0.25;
    const f2 = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, 0.13, 8, 12), pinkHoofMat);
    f2.position.set(0.045, -0.14, 0.02);
    f2.rotation.z = 0.25;
    vFingers.add(f1, f2);
    vFingers.visible = false;
    handGroup.add(vFingers);

    pivot.add(handGroup);

    // 道具挂槽
    const propSocket = new THREE.Group();
    propSocket.position.set(0, -0.02, 0.1);
    handGroup.add(propSocket);

    body.add(pivot);
    return { pivot, handGroup, vFingers, propSocket };
  }

  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);

  // ── 可动短腿 + 粉嫩分瓣小蹄子 ──
  function makeLeg(side) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.255, -0.44, 0.02);

    const thigh = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.185, 0.18, 14, 20),
      creamMat
    );
    thigh.position.set(0, -0.11, 0);
    pivot.add(thigh);

    // 外侧腿部小黑斑
    const legSpot = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 16, 12),
      spotMat
    );
    legSpot.scale.set(0.65, 1.15, 0.85);
    legSpot.position.set(side * 0.145, -0.06, 0.04);
    pivot.add(legSpot);

    // 粉嫩分瓣小蹄子
    const hoofGroup = new THREE.Group();
    hoofGroup.position.set(0, -0.24, 0.035);
    const leftToe = new THREE.Mesh(new THREE.SphereGeometry(0.115, 18, 14), pinkHoofMat);
    leftToe.scale.set(0.92, 0.72, 1.15);
    leftToe.position.set(-0.065, 0, 0);
    const rightToe = new THREE.Mesh(new THREE.SphereGeometry(0.115, 18, 14), pinkHoofMat);
    rightToe.scale.set(0.92, 0.72, 1.15);
    rightToe.position.set(0.065, 0, 0);
    hoofGroup.add(leftToe, rightToe);
    pivot.add(hoofGroup);

    body.add(pivot);
    return { pivot, hoofGroup };
  }

  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);

  // ── 两节柔性小尾巴 + 炭黑水滴毛尖 ──
  const tail1 = new THREE.Group();
  tail1.position.set(0, -0.34, -0.49);
  body.add(tail1);

  const tailCord1 = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.042, 0.22, 8, 14),
    creamMat
  );
  tailCord1.rotation.x = Math.PI / 2 - 0.35;
  tailCord1.position.set(0, 0.04, -0.14);
  tail1.add(tailCord1);

  const tail2 = new THREE.Group();
  tail2.position.set(0, 0.09, -0.26);
  tail1.add(tail2);

  const tailTuft = new THREE.Mesh(
    createSculptedSphere(0.125, 18, 14, (x, y, z, r) => {
      const t = y / r;
      const taper = t > 0 ? 1 - 0.72 * t : 1 + 0.1 * t;
      return [x * taper * 0.88, y * 1.45, z * taper * 0.88];
    }),
    spotMat
  );
  tailTuft.rotation.x = -0.7;
  tailTuft.position.set(0, 0.11, -0.08);
  tail2.add(tailTuft);

  // ── 3D 可弹出互动道具组（按状态平滑缩放显现）──
  const props = {};

  // 1) 黄框蓝柄放大镜（挂在左手，举手后竖直正对左眼！）
  const magnifier = new THREE.Group();
  const magRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.27, 0.044, 16, 36),
    medalMat
  );
  const magGlass = new THREE.Mesh(
    new THREE.CircleGeometry(0.25, 32),
    new THREE.MeshPhysicalMaterial({
      color: 0xdff6ff,
      roughness: 0.08,
      metalness: 0.05,
      transparent: true,
      opacity: 0.45,
      clearcoat: 1.0,
    })
  );
  const magHandle = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.052, 0.28, 10, 16),
    collarMat
  );
  magHandle.position.set(0, -0.42, 0);
  magnifier.add(magRing, magGlass, magHandle);
  // 适配左手前举姿态，使镜圈稳稳竖直停在左眼前方
  magnifier.position.set(0.06, -0.18, 0.34);
  magnifier.rotation.set(Math.PI / 2 - 0.15, 0.18, -0.25);
  magnifier.visible = false;
  leftArm.propSocket.add(magnifier);
  props.magnifier = magnifier;

  // 2) 打开的蓝皮小书（挂在胸前）
  const book = new THREE.Group();
  const bookCoverMat = new THREE.MeshStandardMaterial({ color: 0x3898ec, roughness: 0.45 });
  const bookPageMat = new THREE.MeshStandardMaterial({ color: 0xfffef8, roughness: 0.78 });
  for (const side of [-1, 1]) {
    const pageGroup = new THREE.Group();
    const cover = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.42, 0.03), bookCoverMat);
    cover.position.set(side * 0.18, 0, -0.018);
    const pages = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.39, 0.032), bookPageMat);
    pages.position.set(side * 0.17, 0, 0.012);
    pageGroup.add(cover, pages);
    pageGroup.rotation.y = -side * 0.42;
    book.add(pageGroup);
  }
  book.position.set(0, 0.06, 0.74);
  book.rotation.x = -0.35;
  book.visible = false;
  body.add(book);
  props.book = book;

  // 3) 黄色小铅笔 + 白色笔记本（working 写字状态）
  const pencil = new THREE.Group();
  const pencilShaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.044, 0.044, 0.42, 12),
    medalMat
  );
  const pencilTip = new THREE.Mesh(
    new THREE.ConeGeometry(0.044, 0.12, 12),
    hornMat
  );
  pencilTip.position.y = -0.27;
  pencilTip.rotation.x = Math.PI;
  const pencilLead = new THREE.Mesh(
    new THREE.ConeGeometry(0.016, 0.04, 10),
    darkFeatureMat
  );
  pencilLead.position.y = -0.315;
  pencilLead.rotation.x = Math.PI;
  const pencilEraser = new THREE.Mesh(
    new THREE.CylinderGeometry(0.043, 0.043, 0.075, 12),
    pinkHoofMat
  );
  pencilEraser.position.y = 0.24;
  pencil.add(pencilShaft, pencilTip, pencilLead, pencilEraser);
  pencil.position.set(0.06, -0.02, 0.12);
  pencil.rotation.set(0.85, 0.15, -0.55);
  pencil.visible = false;
  leftArm.propSocket.add(pencil);
  props.pencil = pencil;

  const notepad = new THREE.Mesh(
    new THREE.BoxGeometry(0.62, 0.055, 0.44),
    new THREE.MeshStandardMaterial({ color: 0xfbf8f0, roughness: 0.72 })
  );
  notepad.position.set(0.02, -0.14, 0.74);
  notepad.rotation.x = 0.35;
  notepad.visible = false;
  body.add(notepad);
  props.notepad = notepad;

  // 4) 圆角蓝边迷你简报卡（brief 状态）
  const briefCard = new THREE.Mesh(
    new THREE.BoxGeometry(0.76, 0.5, 0.05),
    new THREE.MeshStandardMaterial({ map: createBriefCardTexture(), roughness: 0.4 })
  );
  briefCard.position.set(0, 0.08, 0.69);
  briefCard.visible = false;
  body.add(briefCard);
  props.briefCard = briefCard;

  return {
    container,
    root,
    body,
    collar,
    medal,
    head,
    leftEar,
    rightEar,
    snout,
    mouths,
    leftEye,
    rightEye,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    tail1,
    tail2,
    props,
    shadowPlane,
  };
}

/**
 * 标准 .glb 外部精雕模型无缝加载口：
 * - 自动居中归一化高度（适配混元 3D / Tripo3D / Blender 导出模型）
 * - 自动扫描并映射常见人型/Q版骨骼节点（Head / Spine / LeftArm / RightArm / LeftUpLeg / RightUpLeg / Tail）
 * - 若模型自带 AnimationClip，则建立 AnimationMixer 与平滑淡入淡出控制器
 */
export async function loadExternalGlbModel(url) {
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(url);
  const model = gltf.scene;

  let hasNativeSkin = false;
  model.traverse((node) => {
    if (node.isSkinnedMesh || node.isBone) hasNativeSkin = true;
  });

  // 若是混元 3D / Tripo3D 导出的高精静态 .glb（无内置骨骼），自动升级为 10 骨骼平滑蒙皮 SkinnedMesh！
  if (!hasNativeSkin && (!gltf.animations || gltf.animations.length === 0)) {
    const autoRig = buildAutoSkinnedGlbRig(model);
    console.info('[moumou-3d] Auto-skinned static GLB with 10 smooth bones');
    return autoRig;
  }

  // 确保外部模型材质色彩与光照自然柔和，避免金属度过高发暗
  model.traverse((node) => {
    if (node.isMesh && node.material) {
      const mats = Array.isArray(node.material) ? node.material : [node.material];
      mats.forEach((m) => {
        if ('roughness' in m && typeof m.roughness === 'number' && m.roughness < 0.25) {
          m.roughness = 0.45;
        }
        if ('metalness' in m && typeof m.metalness === 'number' && m.metalness > 0.35) {
          m.metalness = 0.08;
        }
      });
    }
  });

  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  const targetHeight = 2.18;
  const scale = targetHeight / maxDim;
  model.scale.setScalar(scale);
  model.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);

  const wrapper = new THREE.Group();
  wrapper.add(model);

  // 自动发现标准骨骼映射（兼容 Tripo3D / Mixamo / 混元 3D / Blender 命名）
  const bones = {};
  const restRotations = {};
  const matchers = [
    ['hips', /(^|[:_.\-\s])(hips|pelvis|root_bone|bip001)$/i],
    ['spine', /(^|[:_.\-\s])(spine1?|chest|torso|upperbody)$/i],
    ['head', /(^|[:_.\-\s])(head|neck)$/i],
    ['leftArm', /(left|l[._\-]).*(upperarm|shoulder|arm)$/i],
    ['rightArm', /(right|r[._\-]).*(upperarm|shoulder|arm)$/i],
    ['leftLeg', /(left|l[._\-]).*(upleg|thigh|leg)$/i],
    ['rightLeg', /(right|r[._\-]).*(upleg|thigh|leg)$/i],
    ['tail', /tail/i],
  ];

  const allBoneNames = [];
  model.traverse((obj) => {
    if (!obj.isBone) return;
    allBoneNames.push(obj.name);
    for (const [slot, regex] of matchers) {
      if (!bones[slot] && regex.test(obj.name)) {
        bones[slot] = obj;
        restRotations[slot] = obj.rotation.clone();
      }
    }
  });

  let mixer = null;
  const actions = {};
  if (gltf.animations && gltf.animations.length > 0) {
    mixer = new THREE.AnimationMixer(model);
    gltf.animations.forEach((clip) => {
      actions[clip.name.toLowerCase()] = mixer.clipAction(clip);
    });
  }

  console.info('[moumou-3d] Loaded external .glb:', {
    bonesFound: Object.keys(bones),
    totalBones: allBoneNames.length,
    animations: Object.keys(actions),
  });

  return {
    wrapper,
    model,
    bones,
    restRotations,
    allBoneNames,
    mixer,
    actions,
    activeAction: null,
    animations: gltf.animations || [],
  };
}
