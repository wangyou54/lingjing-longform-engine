// 指挥舱「创作星轨」：恒星 = 记忆核心，行星 = 每本书，卫星 = 每一章。
// 三层下钻（参考 neural-creator-dashboard 的范式，驱动真实创作数据）：
// 星系态 → 点书（行星飞至焦点、该书的章节卫星伞状展开、镜头跟随）→ 点章节卫星 → 直达编辑器。
// 与 three 一起随 CommandDeck.tsx 动态 import。
import * as THREE from 'three';
import {
  createOrbitControls,
  damp,
  makeGlowTexture,
  makeNebula,
  makeStarfield,
  updateStarfield,
} from '../solar/three-utils';

export interface DeckChapter {
  id: number;
  idx: number;
  title: string;
  status: string;
  words: number;
}
export interface DeckWork {
  id: number;
  title: string;
  genre: string;
  words: number;
  finals: number;
  total: number;
  chapters: DeckChapter[];
}

export type DeckWorkLabel = { id: number; x: number; y: number; cx: number; cy: number; visible: boolean };
export type DeckMoonLabel = { id: number; workId: number; x: number; y: number; visible: boolean };
export type DeckLabels = { works: DeckWorkLabel[]; moons: DeckMoonLabel[] };

export interface DeckSceneHooks {
  onSelectWork: (id: number | null) => void;
  onSelectChapter: (chapterId: number | null) => void;
  onLabels: (labels: DeckLabels) => void;
}

export interface DeckSceneApi {
  dispose: () => void;
  focus: (workId: number | null) => void;
  setReduced: (r: boolean) => void;
}

const GENRE_PALETTE = ['#8fb7e0', '#b39ce0', '#6fbfa0', '#e2c07f', '#e08a6a', '#c9ccd4', '#7fd0c0', '#d98fb7'];
const STATUS_COLOR: Record<string, string> = {
  final: '#6fbfa0',
  draft: '#e2c07f',
  generated: '#b39ce0',
  review: '#b39ce0',
  empty: '#8a8f98',
};
const statusColor = (s: string) => STATUS_COLOR[s] ?? '#8a8f98';

function genreColor(genre: string) {
  let h = 0;
  for (const ch of genre) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return GENRE_PALETTE[h % GENRE_PALETTE.length];
}

const GOLDEN = 2.399963;
const spiralRadius = (i: number) => 8 + Math.sqrt(i) * 5.4;
const SUN_R = 2.6;

export function buildDeckScene(
  canvas: HTMLCanvasElement,
  root: HTMLElement,
  works: DeckWork[],
  hooks: DeckSceneHooks,
  reduced: boolean
): DeckSceneApi {
  const reducedRef = { value: reduced };

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 900);
  scene.add(new THREE.AmbientLight(0x26324a, 0.6));
  const sunLight = new THREE.PointLight(0xffd8a0, 5, 0, 0.6);
  scene.add(sunLight);

  // 记忆恒星：米粒纹理（随时间自转，见帧循环）
  const sunTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(256, 256, 0, 256, 256, 256);
    g.addColorStop(0, '#fff7e6');
    g.addColorStop(0.45, '#f5d28c');
    g.addColorStop(0.8, '#cf9143');
    g.addColorStop(1, '#8f5717');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 240; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * 250;
      ctx.fillStyle = `rgba(255,${212 + Math.random() * 40},${142 + Math.random() * 60},${0.05 + Math.random() * 0.09})`;
      ctx.beginPath();
      ctx.arc(256 + Math.cos(a) * r, 256 + Math.sin(a) * r, 3 + Math.random() * 13, 0, 7);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  })();
  const sun = new THREE.Mesh(
    new THREE.SphereGeometry(SUN_R, 40, 28),
    new THREE.MeshBasicMaterial({ map: sunTex, transparent: true })
  );
  scene.add(sun);
  const corona = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: makeGlowTexture(256, [
        [0, 'rgba(255, 226, 160, 0.45)'],
        [0.4, 'rgba(255, 196, 110, 0.14)'],
        [1, 'rgba(255, 170, 80, 0)'],
      ]),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0.5,
    })
  );
  corona.scale.setScalar(18);
  scene.add(corona);

  /* ---------- 美化：双层冕层 ---------- */
  const corona2 = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: (corona.material as THREE.SpriteMaterial).map,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0.28,
    })
  );
  corona2.scale.setScalar(26);
  scene.add(corona2);

  /* ---------- 美化：程序化行星表面（纬向条纹 + 斑点）与菲涅尔大气 ---------- */
  const planetTexture = (hex: string) => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const n = parseInt(hex.slice(1), 16);
    const R = (n >> 16) & 255, G = (n >> 8) & 255, B = n & 255;
    // 纬向条带：亮暗交替的横向条纹
    for (let y = 0; y < 128; y++) {
      const band = Math.sin(y * 0.22) * 0.5 + Math.sin(y * 0.07 + 1.3) * 0.5;
      const k = 1 + band * 0.16;
      ctx.fillStyle = `rgba(${Math.min(255, R * k) | 0},${Math.min(255, G * k) | 0},${Math.min(255, B * k) | 0},1)`;
      ctx.fillRect(0, y, 256, 1);
    }
    // 风暴斑点
    for (let i = 0; i < 26; i++) {
      const x = Math.random() * 256;
      const y = 24 + Math.random() * 80;
      const light = Math.random() > 0.45;
      ctx.fillStyle = light
        ? `rgba(${Math.min(255, R + 46)},${Math.min(255, G + 40)},${Math.min(255, B + 34)},0.22)`
        : `rgba(${R * 0.55 | 0},${G * 0.55 | 0},${B * 0.55 | 0},0.2)`;
      ctx.beginPath();
      ctx.ellipse(x, y, 6 + Math.random() * 20, 2.5 + Math.random() * 5, 0, 0, 7);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };
  const fresnelMat = (hex: string, scale: number) =>
    new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(hex) } },
      vertexShader: /* glsl */ `
        varying float vF;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vec3 n = normalize(normalMatrix * normal);
          vec3 v = normalize(-mv.xyz);
          vF = pow(1.0 - abs(dot(n, v)), 2.6);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        varying float vF;
        void main() { gl_FragColor = vec4(uColor, vF * ${scale}); }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.FrontSide,
    });

  /* ---------- 书籍行星 + 章节卫星 ---------- */
  const planetMeshes: THREE.Mesh[] = [];
  const moonMeshes: THREE.Mesh[] = [];
  const maxWords = Math.max(1, ...works.map((w) => w.words));
  const nodes = works.map((w, i) => {
    const radius = 0.7 + Math.min(1, w.words / 150000) * 1.4;
    const color = genreColor(w.genre || '其他');
    const group = new THREE.Group();
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(radius, 40, 28),
      new THREE.MeshStandardMaterial({
        map: planetTexture(color),
        roughness: 0.78,
        metalness: 0.05,
        emissive: new THREE.Color(color).multiplyScalar(0.05),
        transparent: true,
      })
    );
    mesh.userData.workId = w.id;
    group.add(mesh);
    planetMeshes.push(mesh);

    // 菲涅尔大气辉光：贴着球面的一层边缘发光（比纯 sprite 更有体积感）
    const atmo = new THREE.Mesh(
      new THREE.SphereGeometry(radius * 1.05, 36, 24),
      fresnelMat(color, 0.5)
    );
    group.add(atmo);

    // 最大著作赐土星环
    let ringMesh: THREE.Mesh | null = null;
    if (w.words >= maxWords && w.words > 0) {
      ringMesh = new THREE.Mesh(
        new THREE.RingGeometry(radius * 1.4, radius * 2.2, 56),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity: 0.28, side: THREE.DoubleSide })
      );
      ringMesh.rotation.x = Math.PI / 2 - 0.3;
      group.add(ringMesh);
    }

    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: makeGlowTexture(128, [
          [0, 'rgba(255,255,255,0.45)'],
          [0.4, 'rgba(255,255,255,0.1)'],
          [1, 'rgba(255,255,255,0)'],
        ]),
        color: new THREE.Color(color),
        transparent: true,
        opacity: 0.3,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    halo.scale.setScalar(radius * 5);
    group.add(halo);

    // 章节卫星：状态着色、字数定大小
    const moons = w.chapters.map((ch, j) => {
      const mr = 0.12 + Math.min(1, ch.words / 3000) * 0.14;
      const mm = new THREE.Mesh(
        new THREE.SphereGeometry(mr, 14, 10),
        new THREE.MeshStandardMaterial({
          color: new THREE.Color(statusColor(ch.status)),
          roughness: 0.6,
          emissive: new THREE.Color(statusColor(ch.status)).multiplyScalar(0.35),
        })
      );
      mm.userData = { chapterId: ch.id, workId: w.id };
      group.add(mm);
      moonMeshes.push(mm);
      return {
        ch,
        mesh: mm,
        ringR: radius + 0.85 + (j % 4) * 0.2,
        ang0: (j / Math.max(w.chapters.length, 1)) * Math.PI * 2,
        tilt: ((j % 3) - 1) * 0.16,
      };
    });

    scene.add(group);
    return {
      w,
      group,
      mesh,
      halo,
      atmo,
      ring: ringMesh,
      opacityCur: 1,
      radius,
      baseAngle: i * GOLDEN,
      orbitR: spiralRadius(i),
      speed: 0.15 / Math.sqrt(spiralRadius(i) / 10),
      world: new THREE.Vector3(),
      scaleCur: 1,
      moons,
    };
  });

  /* ---------- 聚焦丝线：行星 → 章节卫星，状态色顶点着色 ---------- */
  const maxMoons = Math.max(1, works.reduce((s, w) => s + w.chapters.length, 0));
  const threadGeo = new THREE.BufferGeometry();
  const threadPos = new Float32Array(maxMoons * 2 * 3);
  const threadCol = new Float32Array(maxMoons * 2 * 3);
  threadGeo.setAttribute('position', new THREE.BufferAttribute(threadPos, 3));
  threadGeo.setAttribute('color', new THREE.BufferAttribute(threadCol, 3));
  const threads = new THREE.LineSegments(
    threadGeo,
    new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  threads.visible = false;
  scene.add(threads);

  /* ---------- 美化：同心轨道光环 + 暖色星云层 ---------- */
  const seenR = new Set<number>();
  for (const n of nodes) {
    if (seenR.has(n.orbitR)) continue;
    seenR.add(n.orbitR);
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 96; i++) {
      const a = (i / 96) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * n.orbitR, 0, Math.sin(a) * n.orbitR));
    }
    scene.add(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: 0xcfd6e2, transparent: true, opacity: 0.07 })
      )
    );
  }
  const nebulaWarm = makeNebula({ blobs: 4, radius: 240, palette: ['#5c4a3d', '#6e5a3d', '#4a3d5c'] });
  scene.add(nebulaWarm);

  /* ---------- 背景 ---------- */
  const stars = makeStarfield({ count: root.clientWidth < 900 ? 900 : 1700, radiusMin: 120, radiusMax: 380, color: '#cdd6e8' });
  scene.add(stars);
  const nebula = makeNebula({ blobs: 5, radius: 300, palette: ['#3d4f7c', '#4a3d6e', '#274b58', '#33507a'] });
  scene.add(nebula);

  /* ---------- 控制与交互 ---------- */
  const controls = createOrbitControls(camera, root, { minDist: 5, maxDist: 80, autoDrift: 0.05 });
  controls.state.reduced = reducedRef.value;
  controls.state.goal.dist = 38;
  controls.state.dist = 62;

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let hoverWork: number | null = null;
  let hoverMoon: number | null = null;
  let selectedWork: number | null = null;
  let selectedChapter: number | null = null;
  let downAt: { x: number; y: number } | null = null;

  const raycastAt = (clientX: number, clientY: number) => {
    const r = canvas.getBoundingClientRect();
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    if (selectedWork != null) {
      const hit = raycaster.intersectObjects(moonMeshes, false)[0];
      if (hit) return { type: 'moon' as const, chapterId: hit.object.userData.chapterId as number, workId: hit.object.userData.workId as number };
      return { type: 'none' as const };
    }
    const hit = raycaster.intersectObjects(planetMeshes, false)[0];
    if (hit) return { type: 'work' as const, workId: hit.object.userData.workId as number };
    return { type: 'none' as const };
  };
  const onPointerMove = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  };
  const onPointerDown = (e: PointerEvent) => {
    downAt = { x: e.clientX, y: e.clientY };
  };
  const onPointerUp = (e: PointerEvent) => {
    if (!downAt) return;
    const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
    downAt = null;
    if (moved > 6) return;
    const hit = raycastAt(e.clientX, e.clientY);
    if (hit.type === 'work') {
      selectedWork = hit.workId === selectedWork ? null : hit.workId;
      selectedChapter = null;
      hooks.onSelectWork(selectedWork);
      hooks.onSelectChapter(null);
    } else if (hit.type === 'moon') {
      selectedChapter = hit.chapterId === selectedChapter ? null : hit.chapterId;
      hooks.onSelectChapter(selectedChapter);
    } else if (selectedWork != null) {
      selectedWork = null;
      selectedChapter = null;
      hooks.onSelectWork(null);
      hooks.onSelectChapter(null);
    }
  };
  root.addEventListener('pointermove', onPointerMove);
  root.addEventListener('pointerdown', onPointerDown);
  root.addEventListener('pointerup', onPointerUp);

  const resize = () => {
    const w = root.clientWidth || 1;
    const h = root.clientHeight || 1;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, root.clientWidth < 900 ? 1.5 : 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  resize();
  const ro = new ResizeObserver(resize);
  ro.observe(root);

  let inView = true;
  const io = new IntersectionObserver((es) => {
    inView = es.some((en) => en.isIntersecting);
  });
  io.observe(root);
  // 后台标签页限频绘制：每秒仍出 1 帧，切回前台立即恢复满帧
  let lastHiddenDraw = 0;

  /* ---------- 每帧 ---------- */
  const tmp = new THREE.Vector3();
  const tmp2 = new THREE.Vector3();
  const workLabels: DeckWorkLabel[] = works.map((w) => ({ id: w.id, x: 0, y: 0, cx: 0, cy: 0, visible: false }));
  const moonLabels: DeckMoonLabel[] = [];
  for (const w of works) for (const ch of w.chapters) moonLabels.push({ id: ch.id, workId: w.id, x: 0, y: 0, visible: false });
  const moonLabelMap = new Map(moonLabels.map((l) => [l.id, l]));

  let sim = 4;
  let last = performance.now() / 1000;
  let raf = 0;
  let warned = false;

  const frame = () => {
    raf = requestAnimationFrame(frame);
    try {
      const now = performance.now() / 1000;
      const dt = Math.min(0.05, Math.max(0, now - last));
      last = now;
      if (!inView) return;
      if (document.hidden && now - lastHiddenDraw < 1) return;
      if (document.hidden) lastHiddenDraw = now;
      const paused = reducedRef.value;
      if (!paused) sim += dt;
      sun.rotation.y += dt * 0.04;
      corona2.scale.setScalar(26 + (paused ? 0 : Math.sin(now * 0.9) * 1.2));
      if (!paused) nebulaWarm.rotation.y -= dt * 0.002;

      sun.scale.setScalar(damp(sun.scale.x, selectedWork != null ? 0.5 : 1, 4, dt));
      const sunMat = sun.material as THREE.MeshBasicMaterial;
      sunMat.opacity = damp(sunMat.opacity, selectedWork != null ? 0.3 : 1, 6, dt);
      (corona.material as THREE.SpriteMaterial).opacity = damp((corona.material as THREE.SpriteMaterial).opacity, selectedWork != null ? 0.1 : 0.5, 6, dt);
      (corona2.material as THREE.SpriteMaterial).opacity = damp((corona2.material as THREE.SpriteMaterial).opacity, selectedWork != null ? 0.05 : 0.28, 6, dt);

      const focusNode = selectedWork != null ? nodes.find((n) => n.w.id === selectedWork) : null;
      if (focusNode) {
        controls.state.goal.dist = focusNode.radius * 13 + 6;
        // 注视点向面板反方向偏移：行星停在画面左侧，扇面朝中展开
        const right0 = tmp.set(1, 0, 0).applyQuaternion(camera.quaternion);
        controls.state.goal.lookAt.copy(focusNode.world).addScaledVector(right0, 2.6);
      } else {
        controls.state.goal.lookAt.set(0, 0, 0);
        controls.state.goal.dist = 38;
      }

      // 相机右/上向量：聚焦扇面始终面向观众
      const camRight = tmp.set(1, 0, 0).applyQuaternion(camera.quaternion).clone();
      const camUp = tmp2.set(0, 1, 0).applyQuaternion(camera.quaternion).clone();

      // 行星 + 卫星
      for (const n of nodes) {
        const a = n.baseAngle + sim * n.speed;
        const isFocus = selectedWork === n.w.id;
        const hasSel = selectedWork != null;
        if (isFocus) {
          // 焦点行星吸附到固定焦点
          n.mesh.position.lerp(tmp2.set(0, 0, 0), 1 - Math.exp(-4 * dt));
        } else {
          n.mesh.position.set(Math.cos(a) * n.orbitR, 0, Math.sin(a) * n.orbitR);
        }
        n.mesh.rotation.y += dt * 0.35;
        const target = hoverWork === n.w.id || isFocus ? (isFocus ? 1.35 : 1.2) : hasSel ? 0.72 : 1;
        n.scaleCur = damp(n.scaleCur, target, 10, dt);
        n.mesh.scale.setScalar(n.scaleCur);
        n.mesh.getWorldPosition(n.world);
        n.halo.position.copy(n.world);
        n.halo.scale.setScalar(n.radius * 5 * (isFocus ? 1.3 : 1));

        // 深度退场：非聚焦行星整体压暗
        const targetOp = hasSel && !isFocus ? 0.14 : 1;
        n.opacityCur = damp(n.opacityCur, targetOp, 8, dt);
        (n.mesh.material as THREE.MeshStandardMaterial).opacity = n.opacityCur;
        (n.atmo.material as THREE.ShaderMaterial).opacity = n.opacityCur;
        n.halo.material.opacity = 0.3 * n.opacityCur;
        if (n.ring) (n.ring.material as THREE.MeshBasicMaterial).opacity = 0.28 * n.opacityCur;

        // 卫星：星系态绕行星环轨；聚焦态以相机朝向扇形展开并用丝线连回行星
        const n2 = n.moons.length;
        n.moons.forEach((m, j) => {
          let tx: number;
          let ty: number;
          let tz: number;
          if (isFocus) {
            const dir = (-52 + (104 * j) / Math.max(n2 - 1, 1)) * (Math.PI / 180);
            const dist = n.radius + 1.35 + (j % 2) * 0.32;
            tx = n.world.x + camRight.x * Math.cos(dir) * dist + camUp.x * Math.sin(dir) * dist;
            ty = n.world.y + camRight.y * Math.cos(dir) * dist + camUp.y * Math.sin(dir) * dist;
            tz = n.world.z + camRight.z * Math.cos(dir) * dist + camUp.z * Math.sin(dir) * dist;
            m.mesh.position.lerp(tmp.set(tx, ty, tz), 1 - Math.exp(-(4.5 + j * 0.28) * dt));
          } else {
            const am = m.ang0 + sim * 0.3;
            m.mesh.position.set(
              n.mesh.position.x + Math.cos(am) * m.ringR,
              Math.sin(am * 2) * 0.1 + m.tilt * 0.4,
              n.mesh.position.z + Math.sin(am) * m.ringR
            );
          }
          m.mesh.visible = !hasSel || isFocus;
          const targetS = hoverMoon === m.ch.id ? 1.6 : isFocus ? 1.15 : 1;
          m.mesh.scale.setScalar(damp(m.mesh.scale.x, targetS, 10, dt));
          (m.mesh.material as THREE.MeshStandardMaterial).opacity = n.opacityCur;
        });
      }

      // 聚焦丝线：从行星连到每一颗章节卫星
      if (focusNode && !reducedRef.value) {
        threads.visible = true;
        const p0 = focusNode.world;
        focusNode.moons.forEach((m, j) => {
          threadPos[j * 6] = p0.x;
          threadPos[j * 6 + 1] = p0.y;
          threadPos[j * 6 + 2] = p0.z;
          m.mesh.getWorldPosition(tmp);
          threadPos[j * 6 + 3] = tmp.x;
          threadPos[j * 6 + 4] = tmp.y;
          threadPos[j * 6 + 5] = tmp.z;
          const c = new THREE.Color(statusColor(m.ch.status));
          const glow = 0.55 * focusNode.opacityCur;
          threadCol[j * 6] = c.r * glow;
          threadCol[j * 6 + 1] = c.g * glow;
          threadCol[j * 6 + 2] = c.b * glow;
          threadCol[j * 6 + 3] = c.r * glow * 1.4;
          threadCol[j * 6 + 4] = c.g * glow * 1.4;
          threadCol[j * 6 + 5] = c.b * glow * 1.4;
        });
        (threadGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
        (threadGeo.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
        threadGeo.setDrawRange(0, focusNode.moons.length * 2);
      } else {
        threads.visible = false;
      }

      nebula.rotation.y += dt * (reducedRef.value ? 0 : 0.004);
      updateStarfield(stars, paused ? 0 : sim);
      controls.update(dt);

      // 悬停检测
      {
        raycaster.setFromCamera(ndc, camera);
        if (selectedWork != null) {
          const focusNode = nodes.find((n) => n.w.id === selectedWork);
          const hit = focusNode ? raycaster.intersectObjects(focusNode.moons.map((m) => m.mesh), false)[0] : null;
          const id = (hit?.object.userData.chapterId as number) ?? null;
          if (id !== hoverMoon) {
            hoverMoon = id;
            hoverWork = null;
            canvas.style.cursor = id ? 'pointer' : '';
          }
        } else {
          const hit = raycaster.intersectObjects(planetMeshes, false)[0];
          const id = (hit?.object.userData.workId as number) ?? null;
          if (id !== hoverWork) {
            hoverWork = id;
            hoverMoon = null;
            canvas.style.cursor = id ? 'pointer' : '';
          }
        }
      }

      // 标签投影
      const w = root.clientWidth;
      const h = root.clientHeight;
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        const label = workLabels[i];
        tmp.copy(n.world).project(camera);
        label.cx = (tmp.x * 0.5 + 0.5) * w;
        label.cy = (-tmp.y * 0.5 + 0.5) * h;
        tmp2.copy(n.world);
        tmp2.y += n.radius + 0.55;
        tmp2.project(camera);
        label.x = (tmp2.x * 0.5 + 0.5) * w;
        label.y = (-tmp2.y * 0.5 + 0.5) * h;
        label.visible = tmp2.z < 1 && label.x > -60 && label.x < w + 60 && selectedWork == null;
      }
      if (selectedWork != null && focusNode) {
        focusNode.moons.forEach((m) => {
          const label = moonLabelMap.get(m.ch.id);
          if (!label) return;
          tmp.copy(m.mesh.getWorldPosition(tmp2)).project(camera);
          label.x = (tmp.x * 0.5 + 0.5) * w;
          label.y = (-tmp.y * 0.5 + 0.5) * h;
          label.visible =
            tmp.z < 1 &&
            label.x > 8 &&
            label.x < w - 8 &&
            label.y > 8 &&
            label.y < h - 8;
        });
      } else {
        // 退出聚焦后必须显式隐藏，否则标签会停留在最后一次聚焦的位置（幽灵标签）
        for (const l of moonLabels) l.visible = false;
      }
      hooks.onLabels({ works: workLabels, moons: moonLabels });

      renderer.render(scene, camera);
    } catch (err) {
      if (!warned) {
        warned = true;
        console.error('[deck]', err);
      }
    }
  };
  raf = requestAnimationFrame(frame);

  return {
    dispose() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      root.removeEventListener('pointermove', onPointerMove);
      root.removeEventListener('pointerdown', onPointerDown);
      root.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      scene.traverse((obj: THREE.Object3D) => {
        const mesh = obj as THREE.Mesh;
        mesh.geometry?.dispose?.();
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose?.();
      });
      renderer.dispose();
    },
    focus(id: number | null) {
      selectedWork = id;
      selectedChapter = null;
      if (id == null) {
        hooks.onSelectWork(null);
        hooks.onSelectChapter(null);
      }
    },
    setReduced(r: boolean) {
      reducedRef.value = r;
      controls.state.reduced = r;
    },
  };
}
