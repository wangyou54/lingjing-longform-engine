// 首页「能力星系」的 3D 场景本体。
// 本模块与 three 一起，只在 SolarHero3D.tsx 动态 import 时才进 bundle。
// 性能设计：无后处理管线（辉光用加法混合精灵）、星野/小行星带各只占
// 1 个 draw call、行星 6 颗、全部顶点/像素开销预算在一帧 <2ms（桌面）。
import * as THREE from 'three';
import { PLANETS } from './planets';
import {
  createOrbitControls,
  damp,
  makeBelt,
  makeComet,
  makeGlowTexture,
  makeNebula,
  makeStarfield,
  updateStarfield,
} from './three-utils';

export type HeroLabel = { id: string; x: number; y: number; cx: number; cy: number; visible: boolean; front: boolean };

export interface HeroSceneApi {
  dispose: () => void;
  focus: (id: string | null) => void;
  /** 重播开场：镜头回到远处重新推近 */
  replay: () => void;
  setPaused: (p: boolean) => void;
  setReduced: (r: boolean) => void;
}

export interface HeroSceneHooks {
  onHover: (id: string | null) => void;
  onFocus: (id: string | null) => void;
  onLabels: (labels: HeroLabel[]) => void;
}

/** 行星轨道半径（世界单位）：内密外疏，最近 13、最远 50.5 */
const orbitRadius = (k: number) => 13 + k * 7.5;
/** 行星球体半径（加大体量保证存在感） */
const planetRadius = (size: number) => 1.5 + (size - 20) * 0.08;
/** 角速度缩放：数据里的速率在 3D 里稍慢一点，更"宏伟" */
const SPEED_K = 0.55;

export function buildHeroScene(
  canvas: HTMLCanvasElement,
  root: HTMLElement,
  hooks: HeroSceneHooks,
  reduced: boolean
): HeroSceneApi {
  const reducedRef = { value: reduced };
  const pausedRef = { value: false };

  /* ---------- 渲染器 / 场景 / 相机 ---------- */
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  });
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 1600);

  const isNarrow = () => root.clientWidth < 900;
  const dprCap = () => (root.clientWidth < 900 ? 1.5 : 2);

  /* ---------- 光照：中心恒星点光 + 冷环境光 ---------- */
  scene.add(new THREE.AmbientLight(0x26324a, 0.6));
  const sunLight = new THREE.PointLight(0xffd8a0, 5.5, 0, 0.6);
  scene.add(sunLight);

  /* ---------- 恒星 ---------- */
  const sunTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(256, 256, 0, 256, 256, 256);
    g.addColorStop(0, '#fff6e2');
    g.addColorStop(0.42, '#f6d18a');
    g.addColorStop(0.8, '#c98a3e');
    g.addColorStop(1, '#8a5316');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);
    // 米粒组织：随机暖色斑点，模拟恒星表面翻涌
    for (let i = 0; i < 260; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * 250;
      const x = 256 + Math.cos(a) * r;
      const y = 256 + Math.sin(a) * r;
      ctx.fillStyle = `rgba(${255},${210 + Math.random() * 40},${140 + Math.random() * 60},${0.05 + Math.random() * 0.09})`;
      ctx.beginPath();
      ctx.arc(x, y, 3 + Math.random() * 14, 0, 7);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  })();
  const SUN_R = 5.2;
  const sun = new THREE.Mesh(new THREE.SphereGeometry(SUN_R, 48, 32), new THREE.MeshBasicMaterial({ map: sunTex }));
  scene.add(sun);
  const coronaTex = makeGlowTexture(256, [
    [0, 'rgba(255, 226, 160, 0.5)'],
    [0.35, 'rgba(255, 196, 110, 0.18)'],
    [1, 'rgba(255, 170, 80, 0)'],
  ]);
  const corona = [30, 44, 62].map((scale, i) => {
    const s = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: coronaTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.55 - i * 0.14 })
    );
    s.scale.setScalar(scale);
    s.userData.phase = i * 2.1;
    scene.add(s);
    return s;
  });

  /* ---------- 行星系统 ---------- */
  const planetMeshes: THREE.Mesh[] = [];
  const planetMeta = PLANETS.map((p, k) => {
    const group = new THREE.Group();
    // 每条轨道给一点倾角，远景看去黄道有厚度
    group.rotation.x = ((k % 3) - 1) * 0.05;
    group.rotation.z = ((k % 2) - 0.5) * 0.03;
    const r = planetRadius(p.size);
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(p.color),
      roughness: 0.82,
      metalness: 0.08,
      emissive: new THREE.Color(p.color).multiplyScalar(0.07),
    });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, 40, 28), mat);
    mesh.userData.id = p.id;
    mesh.userData.baseScale = 1;
    group.add(mesh);
    planetMeshes.push(mesh);

    // 光晕：贴着行星的加法精灵，代替 bloom
    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: makeGlowTexture(128, [
          [0, 'rgba(255,255,255,0.5)'],
          [0.4, 'rgba(255,255,255,0.12)'],
          [1, 'rgba(255,255,255,0)'],
        ]),
        color: new THREE.Color(p.color),
        transparent: true,
        opacity: 0.32,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    halo.scale.setScalar(r * 5.2);
    group.add(halo);

    // 轨道环
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 128; i++) {
      const a = (i / 128) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * orbitRadius(k), 0, Math.sin(a) * orbitRadius(k)));
    }
    const ring = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: new THREE.Color(p.color), transparent: true, opacity: 0.14 })
    );
    group.add(ring);

    // 土星环（技能星）
    if (p.ring) {
      const ringMesh = new THREE.Mesh(
        new THREE.RingGeometry(r * 1.45, r * 2.35, 64),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(p.color), transparent: true, opacity: 0.3, side: THREE.DoubleSide })
      );
      ringMesh.rotation.x = Math.PI / 2 - 0.32;
      group.add(ringMesh);
    }

    // 卫星
    const moons = p.moons.map((m, j) => {
      const pivot = new THREE.Group();
      const mm = new THREE.Mesh(
        new THREE.SphereGeometry(0.17 + (j % 2) * 0.07, 16, 12),
        new THREE.MeshStandardMaterial({ color: 0xaeb6bd, roughness: 0.95 })
      );
      mm.position.x = r + 1.5 + j * 0.85;
      pivot.add(mm);
      pivot.rotation.x = 0.2 + j * 0.14;
      group.add(pivot);
      return { pivot, speed: 0.5 + j * 0.16, phase: j * 2.2 };
    });

    scene.add(group);
    return {
      data: p,
      group,
      mesh,
      ring,
      halo,
      moons,
      orbitK: k,
      inclX: group.rotation.x,
      world: new THREE.Vector3(),
      scaleCur: 1,
      label: { x: 0, y: 0, front: true, visible: true },
    };
  });

  /* ---------- 小行星带 / 星野 / 星云 / 彗星 ---------- */
  const belt = makeBelt({ count: isNarrow() ? 240 : 520, innerRadius: 36.5, outerRadius: 40.5 });
  scene.add(belt);

  const starsCool = makeStarfield({ count: isNarrow() ? 1200 : 2600, radiusMin: 190, radiusMax: 560, color: '#cdd6e8' });
  const starsWarm = makeStarfield({ count: isNarrow() ? 500 : 900, radiusMin: 210, radiusMax: 600, color: '#ffe3b8', size: 1.2 });
  scene.add(starsCool, starsWarm);

  const nebula = makeNebula({
    blobs: isNarrow() ? 4 : 7,
    radius: 420,
    palette: ['#3d4f7c', '#4a3d6e', '#274b58', '#6e4a3d', '#33507a'],
  });
  scene.add(nebula);

  const comet = makeComet();
  scene.add(comet.group);

  /* ---------- 控制器 ---------- */
  const controls = createOrbitControls(camera, root, { minDist: 15, maxDist: 150 });
  controls.state.reduced = reducedRef.value;
  controls.state.goal.dist = 62;

  /* ---------- 交互：射线拾取 ---------- */
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let pointerOnScene = false;
  let hoverId: string | null = null;
  let downAt: { x: number; y: number } | null = null;
  let focusId: string | null = null;

  const raycastAt = (clientX: number, clientY: number) => {
    const r = canvas.getBoundingClientRect();
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    return (raycaster.intersectObjects(planetMeshes, false)[0]?.object.userData.id as string) ?? null;
  };
  const onPointerMove = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    pointerOnScene = true;
  };
  const onPointerDown = (e: PointerEvent) => {
    downAt = { x: e.clientX, y: e.clientY };
  };
  const onPointerUp = (e: PointerEvent) => {
    if (!downAt) return;
    const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
    downAt = null;
    if (moved > 6) return; // 拖拽不是点击
    // 点击时用落点坐标现场做射线，不依赖此前是否有 hover
    const hit = raycastAt(e.clientX, e.clientY);
    if (hit) {
      focusId = hit === focusId ? null : hit;
      hooks.onFocus(focusId);
    } else if (focusId) {
      focusId = null;
      hooks.onFocus(null);
    }
  };
  root.addEventListener('pointermove', onPointerMove);
  root.addEventListener('pointerdown', onPointerDown);
  root.addEventListener('pointerup', onPointerUp);

  /* ---------- 焦点 / 尺寸 / 可见性 ---------- */
  const resize = () => {
    const w = root.clientWidth || 1;
    const h = root.clientHeight || 1;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap()));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  resize();
  const ro = new ResizeObserver(resize);
  ro.observe(root);

  let inView = true;
  const io = new IntersectionObserver((entries) => {
    inView = entries.some((en) => en.isIntersecting);
  });
  io.observe(root);
  // 后台标签页限频绘制：每秒仍出 1 帧，切回前台立即恢复满帧
  let lastHiddenDraw = 0;

  /* ---------- 每帧 ---------- */
  const tmp = new THREE.Vector3();
  const tmp2 = new THREE.Vector3();
  const labels: HeroLabel[] = PLANETS.map((p) => ({ id: p.id, x: 0, y: 0, cx: 0, cy: 0, visible: false, front: true }));
  let simTime = 6; // 起始相位让布局一开场就错落
  let last = performance.now() / 1000;
  let raf = 0;
  let warned = false;

  const frame = () => {
    raf = requestAnimationFrame(frame);
    try {
      const now = performance.now() / 1000;
      const dt = Math.min(0.033, Math.max(0, now - last));
      last = now;
      if (!inView) return;
      if (document.hidden && now - lastHiddenDraw < 1) return;
      if (document.hidden) lastHiddenDraw = now;

      const paused = pausedRef.value || reducedRef.value;
      if (!paused) simTime += dt;

      // 恒星
      sun.rotation.y += dt * 0.05;
      for (const c of corona) {
        const pulse = reducedRef.value ? 1 : 1 + Math.sin(now * 0.7 + c.userData.phase) * 0.045;
        c.scale.setScalar(c.scale.x > 0 ? (c.userData.base ||= c.scale.x) * pulse : c.scale.x);
      }

      // 行星
      for (let i = 0; i < planetMeta.length; i++) {
        const m = planetMeta[i];
        const p = m.data;
        const a = p.phase + simTime * p.speed * SPEED_K;
        m.mesh.position.set(Math.cos(a) * orbitRadius(m.orbitK), 0, Math.sin(a) * orbitRadius(m.orbitK));
        m.mesh.rotation.y += dt * 0.4;
        // 悬停 / 聚焦放大（阻尼）
        const target = hoverId === p.id || focusId === p.id ? 1.16 : 1;
        m.scaleCur = damp(m.scaleCur, target, 10, dt);
        m.mesh.scale.setScalar(m.scaleCur);
        m.mesh.getWorldPosition(m.world);
        // 卫星
        for (const moon of m.moons) {
          moon.pivot.rotation.y = moon.phase + simTime * moon.speed;
        }
      }

      // 聚焦跟随：相机 goal 锁定行星实时位置（行星在动，镜头跟着飞）
      if (focusId) {
        const m = planetMeta.find((x) => x.data.id === focusId);
        if (m) {
          controls.state.goal.lookAt.copy(m.world);
          controls.state.goal.dist = planetRadius(m.data.size) * 9 + 7;
        }
      } else {
        controls.state.goal.lookAt.set(0, 0, 0);
        controls.state.goal.dist = 62;
      }

      // 背景
      belt.rotation.y += dt * (reducedRef.value ? 0 : belt.userData.spin);
      nebula.rotation.y += dt * (reducedRef.value ? 0 : 0.004);
      updateStarfield(starsCool, reducedRef.value ? 0 : simTime);
      updateStarfield(starsWarm, reducedRef.value ? 0 : simTime * 1.3);
      comet.update(reducedRef.value ? 4 : simTime * 1.1);

      controls.update(dt);

      // 悬停检测（每帧一次，不随事件频率抖动）
      if (pointerOnScene) {
        raycaster.setFromCamera(ndc, camera);
        const hit = raycaster.intersectObjects(planetMeshes, false)[0];
        const id = (hit?.object.userData.id as string) ?? null;
        if (id !== hoverId) {
          hoverId = id;
          hooks.onHover(id);
          canvas.style.cursor = id ? 'pointer' : '';
        }
      }

      // 行星标签：世界坐标投影到屏幕
      const w = root.clientWidth;
      const h = root.clientHeight;
      for (let i = 0; i < planetMeta.length; i++) {
        const m = planetMeta[i];
        const label = labels[i];
        // 行星中心的屏幕投影（供点击定位与 DOM 标签锚定）
        tmp.copy(m.world).project(camera);
        label.cx = (tmp.x * 0.5 + 0.5) * w;
        label.cy = (-tmp.y * 0.5 + 0.5) * h;
        // 标签锚在行星上方：世界坐标先加偏移再投影
        tmp2.copy(m.world);
        tmp2.y += planetRadius(m.data.size) + 0.9;
        tmp2.project(camera);
        label.x = (tmp2.x * 0.5 + 0.5) * w;
        label.y = (-tmp2.y * 0.5 + 0.5) * h;
        // 行星比恒星更靠近相机 → 在黄道近侧
        label.front = m.world.distanceTo(camera.position) < camera.position.length();
        label.visible = tmp2.z < 1 && label.x > -80 && label.x < w + 80;
      }
      hooks.onLabels(labels);

      renderer.render(scene, camera);
    } catch (err) {
      if (!warned) {
        warned = true;
        console.error('[solar3d]', err);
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
    focus(id: string | null) {
      focusId = id;
      if (!id) hooks.onFocus(null);
    },
    /** 重播开场：镜头跳到远处重新推近 */
    replay() {
      focusId = null;
      hooks.onFocus(null);
      controls.state.interacted = false;
      controls.setAngles(2.2, 0.62);
      controls.jumpDist(190);
      controls.setDist(62);
    },
    setPaused(p: boolean) {
      pausedRef.value = p;
    },
    setReduced(r: boolean) {
      reducedRef.value = r;
      controls.state.reduced = r;
    },
  };
}
