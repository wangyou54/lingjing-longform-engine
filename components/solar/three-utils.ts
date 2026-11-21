// 共享 3D 工具：首页能力星系与工作台作品星系共用的底层。
// 只在此模块 import three —— 上层组件通过动态 import 本模块，
// three（约 150KB gz）只在场景真正挂载时才进 bundle。
import * as THREE from 'three';

/* ─────────────── 帧率无关阻尼 ─────────────── */
export const damp = (cur: number, target: number, lambda: number, dt: number) =>
  THREE.MathUtils.lerp(cur, target, 1 - Math.exp(-lambda * dt));

/* ─────────────── 程序化辉光贴图 ───────────────
   太阳光晕 / 彗星头部 / 星云 / 行星光晕共用：
   中心亮、边缘指数衰减的径向渐变，画在离屏 canvas 上。 */
export function makeGlowTexture(size = 256, stops: Array<[number, string]>): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, color] of stops) g.addColorStop(o, color);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export const GLOW_WARM = () =>
  makeGlowTexture(256, [
    [0, 'rgba(255, 244, 214, 1)'],
    [0.25, 'rgba(255, 214, 140, 0.55)'],
    [0.55, 'rgba(255, 186, 100, 0.16)'],
    [1, 'rgba(255, 170, 80, 0)'],
  ]);

export const GLOW_SOFT = () =>
  makeGlowTexture(128, [
    [0, 'rgba(255, 255, 255, 0.9)'],
    [0.4, 'rgba(255, 255, 255, 0.25)'],
    [1, 'rgba(255, 255, 255, 0)'],
  ]);

/* ─────────────── 星野（Points + 闪烁着色器） ───────────────
   一颗 InstancedMesh 都不用：三千颗星只有 1 个 draw call。
   闪烁与近大远小都在顶点着色器里完成，CPU 每帧零负担。 */
export function makeStarfield({
  count,
  radiusMin,
  radiusMax,
  color,
  size = 1.6,
}: {
  count: number;
  radiusMin: number;
  radiusMax: number;
  color: string;
  size?: number;
}): THREE.Points {
  const pos = new Float32Array(count * 3);
  const aSize = new Float32Array(count);
  const aPhase = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    // 球壳均匀分布：随机方向 + 半径幂次偏外
    const v = new THREE.Vector3().randomDirection();
    const r = radiusMin + (radiusMax - radiusMin) * Math.pow(Math.random(), 0.6);
    v.multiplyScalar(r);
    pos.set([v.x, v.y, v.z], i * 3);
    aSize[i] = 0.5 + Math.random() * 1.4;
    aPhase[i] = Math.random();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(aSize, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(aPhase, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uColor: { value: new THREE.Color(color) },
      uSize: { value: size },
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aPhase;
      uniform float uTime;
      uniform float uPixelRatio;
      uniform float uSize;
      varying float vA;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float tw = 0.68 + 0.32 * sin(uTime * (0.5 + aPhase * 1.6) + aPhase * 6.2831);
        vA = tw;
        gl_PointSize = aSize * uSize * uPixelRatio * (320.0 / -mv.z);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying float vA;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.06, d) * vA;
        if (a < 0.012) discard;
        gl_FragColor = vec4(uColor, a);
      }
    `,
  });
  const points = new THREE.Points(geo, mat);
  points.userData.mat = mat;
  return points;
}

export function updateStarfield(points: THREE.Points, t: number) {
  const mat = points.userData.mat as THREE.ShaderMaterial;
  mat.uniforms.uTime.value = t;
}

/* ─────────────── 星云幕布 ───────────────
   几张巨大的加法混合辉光精灵铺在深空，构成"宏伟"的底色。 */
export function makeNebula({
  blobs,
  radius,
  palette,
}: {
  blobs: number;
  radius: number;
  palette: string[];
}): THREE.Group {
  const group = new THREE.Group();
  const tex = makeGlowTexture(128, [
    [0, 'rgba(255, 255, 255, 0.55)'],
    [0.5, 'rgba(255, 255, 255, 0.12)'],
    [1, 'rgba(255, 255, 255, 0)'],
  ]);
  for (let i = 0; i < blobs; i++) {
    const mat = new THREE.SpriteMaterial({
      map: tex,
      color: new THREE.Color(palette[i % palette.length]),
      transparent: true,
      opacity: 0.05 + Math.random() * 0.07,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const s = new THREE.Sprite(mat);
    const dir = new THREE.Vector3().randomDirection();
    dir.y *= 0.45; // 压扁，星云集中在黄道附近的天空
    s.position.copy(dir.normalize().multiplyScalar(radius * (0.75 + Math.random() * 0.4)));
    const scale = radius * (0.5 + Math.random() * 0.9);
    s.scale.setScalar(scale);
    group.add(s);
  }
  return group;
}

/* ─────────────── 小行星带 ───────────────
   整条带只有 1 个 InstancedMesh；动起来靠整体旋转而非逐实例更新。 */
export function makeBelt({
  count,
  innerRadius,
  outerRadius,
}: {
  count: number;
  innerRadius: number;
  outerRadius: number;
}): THREE.Group {
  const group = new THREE.Group();
  const geo = new THREE.DodecahedronGeometry(1, 0);
  const mat = new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 1, metalness: 0.05 });
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = innerRadius + Math.random() * (outerRadius - innerRadius);
    p.set(Math.cos(a) * r, (Math.random() - 0.5) * 1.1, Math.sin(a) * r);
    e.set(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28);
    q.setFromEuler(e);
    const k = 0.14 + Math.random() * 0.34;
    s.set(k, k * (0.6 + Math.random() * 0.5), k);
    m.compose(p, q, s);
    mesh.setMatrixAt(i, m);
  }
  mesh.instanceMatrix.needsUpdate = true;
  group.add(mesh);
  group.userData.spin = 0.02 + Math.random() * 0.01;
  return group;
}

/* ─────────────── 彗星 ───────────────
   头部一颗辉光精灵，尾巴是 24 段渐隐折线，每帧只写 25 个顶点。 */
export function makeComet(color = 'rgba(214, 228, 255, 1)') {
  const group = new THREE.Group();
  const head = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: GLOW_SOFT(),
      color: new THREE.Color(color),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  head.scale.setScalar(4);
  const TRAIL = 26;
  const positions = new Float32Array(TRAIL * 3);
  const colors = new Float32Array(TRAIL * 3);
  const base = new THREE.Color(color);
  for (let i = 0; i < TRAIL; i++) {
    const f = Math.pow(1 - i / (TRAIL - 1), 1.6);
    colors.set([base.r * f, base.g * f, base.b * f], i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const trail = new THREE.Line(
    geo,
    new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  group.add(head, trail);
  const history: THREE.Vector3[] = [];
  // 二次贝塞尔掠过轨道面，周期 22s，其中前 8s 可见
  const p0 = new THREE.Vector3(-160, 34, 90);
  const p1 = new THREE.Vector3(20, 86, -40);
  const p2 = new THREE.Vector3(170, 10, -110);
  const headPos = new THREE.Vector3();
  return {
    group,
    update(t: number) {
      const cycle = t % 22;
      if (cycle > 8) {
        group.visible = false;
        history.length = 0;
        return;
      }
      group.visible = true;
      const u = cycle / 8;
      const a = p0.clone().multiplyScalar((1 - u) * (1 - u));
      const b = p1.clone().multiplyScalar(2 * (1 - u) * u);
      const c = p2.clone().multiplyScalar(u * u);
      headPos.copy(a).add(b).add(c);
      head.position.copy(headPos);
      history.unshift(headPos.clone());
      if (history.length > TRAIL) history.pop();
      for (let i = 0; i < TRAIL; i++) {
        const pt = history[Math.min(i, history.length - 1)] ?? headPos;
        positions[i * 3] = pt.x;
        positions[i * 3 + 1] = pt.y;
        positions[i * 3 + 2] = pt.z;
      }
      (geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    },
  };
}

/* ─────────────── 轨道控制器 ───────────────
   自研极简版：拖拽 yaw/pitch（带惯性）、滚轮/双指缩放、空闲缓慢自转、
   焦点跟随（lookAt 与距离以指数阻尼趋近目标，飞行运镜因此免费获得）。
   不引 OrbitControls 示例模块，控制 bundle 体积。 */
export interface OrbitGoal {
  lookAt: THREE.Vector3;
  dist: number;
}

export function createOrbitControls(
  camera: THREE.PerspectiveCamera,
  dom: HTMLElement,
  opts: { minDist: number; maxDist: number; minPitch?: number; maxPitch?: number; autoDrift?: number }
) {
  const minPitch = opts.minPitch ?? 0.1;
  const maxPitch = opts.maxPitch ?? 1.2;
  const autoDrift = opts.autoDrift ?? 0.016;

  const state = {
    yaw: 2.2,
    pitch: 0.62,
    dist: opts.maxDist * 1.6,
    goal: { lookAt: new THREE.Vector3(), dist: 92 } as OrbitGoal,
    dragging: false,
    interacted: false,
    reduced: false,
  };
  let tYaw = state.yaw;
  let tPitch = state.pitch;
  let velYaw = 0;
  let velPitch = 0;
  const lookAt = state.goal.lookAt.clone();
  let lastTouchDist = 0;
  const pointers = new Map<number, { x: number; y: number }>();

  const clampDist = (d: number) => THREE.MathUtils.clamp(d, opts.minDist, opts.maxDist);

  const onDown = (e: PointerEvent) => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      state.dragging = true;
      velYaw = velPitch = 0;
      dom.setPointerCapture?.(e.pointerId);
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      lastTouchDist = Math.hypot(a.x - b.x, a.y - b.y);
    }
  };
  const onMove = (e: PointerEvent) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    state.interacted = true;
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (lastTouchDist > 0) state.goal.dist = clampDist(state.goal.dist * THREE.MathUtils.clamp(lastTouchDist / Math.max(d, 1), 0.9, 1.1));
      lastTouchDist = d;
      return;
    }
    if (!state.dragging) return;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    tYaw -= dx * 0.0052;
    tPitch = THREE.MathUtils.clamp(tPitch + dy * 0.0038, minPitch, maxPitch);
    velYaw = -dx * 0.0052;
    velPitch = dy * 0.0038;
  };
  const onUp = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    if (pointers.size === 0) state.dragging = false;
    lastTouchDist = 0;
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    state.interacted = true;
    // 滚轮直接改写 goal.dist：goal 是距离的单一事实源，
    // 聚焦飞行 / 开场推近 / 用户缩放共用同一条阻尼路径
    state.goal.dist = clampDist(state.goal.dist * Math.exp(e.deltaY * 0.0011));
  };

  dom.addEventListener('pointerdown', onDown);
  dom.addEventListener('pointermove', onMove);
  dom.addEventListener('pointerup', onUp);
  dom.addEventListener('pointercancel', onUp);
  dom.addEventListener('wheel', onWheel, { passive: false });

  return {
    state,
    /** 每帧调用：dt 秒。goal.lookAt 可传行星实时位置实现跟随飞行 */
    update(dt: number) {
      if (!state.dragging) {
        // 松手惯性 + 空闲自转
        tYaw += velYaw;
        tPitch = THREE.MathUtils.clamp(tPitch + velPitch, minPitch, maxPitch);
        velYaw *= Math.exp(-3.2 * dt);
        velPitch *= Math.exp(-3.2 * dt);
        if (!state.reduced && !state.interacted) tYaw += autoDrift * dt;
        if (state.interacted && !state.dragging) {
          // 用户操作后仍保留极慢的呼吸式漂移
          if (!state.reduced) tYaw += autoDrift * 0.35 * dt;
        }
      }
      state.yaw = damp(state.yaw, tYaw, 9, dt);
      state.pitch = damp(state.pitch, tPitch, 9, dt);
      // 距离向 goal 阻尼趋近：开场推近、聚焦飞行、滚轮缩放全走这一条
      state.dist = damp(state.dist, state.goal.dist, 3.0, dt);
      lookAt.lerp(state.goal.lookAt, 1 - Math.exp(-3.4 * dt));
      camera.position.setFromSphericalCoords(state.dist, Math.PI / 2 - state.pitch, state.yaw).add(lookAt);
      camera.lookAt(lookAt);
    },
    setDist(d: number) {
      state.goal.dist = clampDist(d);
    },
    /** 直接跳到某距离（不阻尼），配合 setDist 实现"跳远再推近"的重播 */
    jumpDist(d: number) {
      state.dist = clampDist(d);
    },
    setAngles(yaw: number, pitch: number) {
      tYaw = yaw;
      tPitch = THREE.MathUtils.clamp(pitch, minPitch, maxPitch);
    },
    dispose() {
      dom.removeEventListener('pointerdown', onDown);
      dom.removeEventListener('pointermove', onMove);
      dom.removeEventListener('pointerup', onUp);
      dom.removeEventListener('pointercancel', onUp);
      dom.removeEventListener('wheel', onWheel);
    },
  };
}
