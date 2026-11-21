// 工作台「作品星系」的 3D 场景：每本书 = 一颗行星。
// 与首页能力星系共用 three-utils；随 WorkGalaxy.tsx 动态 import 懒加载。
import * as THREE from 'three';
import {
  createOrbitControls,
  damp,
  makeGlowTexture,
  makeNebula,
  makeStarfield,
  updateStarfield,
} from '../solar/three-utils';

export interface WorkNode {
  id: number;
  title: string;
  genre: string;
  words: number;
  chapters: number;
  finals: number;
}

export type GalaxyLabel = { id: number; x: number; y: number; cx: number; cy: number; visible: boolean };

export interface WorksSceneApi {
  dispose: () => void;
  focus: (id: number | null) => void;
  setReduced: (r: boolean) => void;
}

export interface WorksSceneHooks {
  onSelect: (id: number | null) => void;
  onHover: (id: number | null) => void;
  onLabels: (labels: GalaxyLabel[]) => void;
}

const GENRE_PALETTE = ['#8fb7e0', '#b39ce0', '#6fbfa0', '#e2c07f', '#e08a6a', '#c9ccd4', '#7fd0c0', '#d98fb7'];

function genreColor(genre: string) {
  let h = 0;
  for (const c of genre) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return GENRE_PALETTE[h % GENRE_PALETTE.length];
}

/** 金色角螺旋排布：第 i 本书的轨道半径与基准角 */
const GOLDEN = 2.399963;
const spiralRadius = (i: number) => 9 + Math.sqrt(i) * 7.2;

export function buildWorksScene(
  canvas: HTMLCanvasElement,
  root: HTMLElement,
  works: WorkNode[],
  hooks: WorksSceneHooks,
  reduced: boolean
): WorksSceneApi {
  const reducedRef = { value: reduced };

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 1400);
  scene.add(new THREE.AmbientLight(0x26324a, 0.65));
  const sunLight = new THREE.PointLight(0xffd8a0, 4.8, 0, 0.6);
  scene.add(sunLight);

  // 灵感恒星（比首页的能力恒星小一号）
  const sunTex = makeGlowTexture(256, [
    [0, '#fff6e2'],
    [0.45, '#f2cd88'],
    [0.8, '#c08438'],
    [1, '#7c4a12'],
  ]);
  const sun = new THREE.Mesh(new THREE.SphereGeometry(3.4, 40, 28), new THREE.MeshBasicMaterial({ map: sunTex }));
  scene.add(sun);
  const coronaTex = makeGlowTexture(256, [
    [0, 'rgba(255, 226, 160, 0.45)'],
    [0.4, 'rgba(255, 196, 110, 0.14)'],
    [1, 'rgba(255, 170, 80, 0)'],
  ]);
  const corona = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: coronaTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.5 })
  );
  corona.scale.setScalar(22);
  scene.add(corona);

  /* ---------- 书籍行星 ---------- */
  const meshes: THREE.Mesh[] = [];
  const nodes = works.map((w, i) => {
    const radius = 0.7 + Math.min(1, w.words / 150000) * 1.5;
    const color = genreColor(w.genre || '其他');
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(color),
      roughness: 0.85,
      metalness: 0.06,
      emissive: new THREE.Color(color).multiplyScalar(0.07),
    });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 36, 24), mat);
    mesh.userData.id = w.id;
    scene.add(mesh);
    meshes.push(mesh);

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
    scene.add(halo);

    return {
      w,
      mesh,
      halo,
      radius,
      baseAngle: i * GOLDEN,
      orbitR: spiralRadius(i),
      speed: 0.16 / Math.sqrt(spiralRadius(i) / 10),
      world: new THREE.Vector3(),
      scaleCur: 1,
    };
  });

  /* ---------- 背景 ---------- */
  const stars = makeStarfield({ count: root.clientWidth < 900 ? 900 : 1800, radiusMin: 150, radiusMax: 480, color: '#cdd6e8' });
  scene.add(stars);
  const nebula = makeNebula({ blobs: 5, radius: 360, palette: ['#3d4f7c', '#4a3d6e', '#274b58', '#33507a'] });
  scene.add(nebula);

  /* ---------- 控制与交互 ---------- */
  const controls = createOrbitControls(camera, root, { minDist: 10, maxDist: 130 });
  controls.state.reduced = reducedRef.value;
  controls.state.goal.dist = 62;

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let hoverId: number | null = null;
  let selectedId: number | null = null;
  let downAt: { x: number; y: number } | null = null;

  const raycastAt = (clientX: number, clientY: number) => {
    const r = canvas.getBoundingClientRect();
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    return (raycaster.intersectObjects(meshes, false)[0]?.object.userData.id as number) ?? null;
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
    if (hit != null) {
      selectedId = hit === selectedId ? null : hit;
      hooks.onSelect(selectedId);
    } else if (selectedId != null) {
      selectedId = null;
      hooks.onSelect(null);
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
  const io = new IntersectionObserver((entries) => {
    inView = entries.some((en) => en.isIntersecting);
  });
  io.observe(root);
  // 后台标签页限频绘制：每秒仍出 1 帧，切回前台立即恢复满帧
  let lastHiddenDraw = 0;

  /* ---------- 每帧 ---------- */
  const tmp = new THREE.Vector3();
  const tmp2 = new THREE.Vector3();
  const labels: GalaxyLabel[] = works.map((w) => ({ id: w.id, x: 0, y: 0, cx: 0, cy: 0, visible: false }));
  let simTime = 0;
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
      const paused = reducedRef.value;
      if (!paused) simTime += dt;

      sun.rotation.y += dt * 0.05;
      for (const n of nodes) {
        const a = n.baseAngle + simTime * n.speed;
        n.mesh.position.set(Math.cos(a) * n.orbitR, 0, Math.sin(a) * n.orbitR);
        n.mesh.rotation.y += dt * 0.35;
        const target = hoverId === n.w.id || selectedId === n.w.id ? 1.25 : 1;
        n.scaleCur = damp(n.scaleCur, target, 10, dt);
        n.mesh.scale.setScalar(n.scaleCur);
        n.mesh.getWorldPosition(n.world);
        n.halo.position.copy(n.world);
      }

      if (selectedId != null) {
        const n = nodes.find((x) => x.w.id === selectedId);
        if (n) {
          controls.state.goal.lookAt.copy(n.world);
          controls.state.goal.dist = n.radius * 10 + 6;
        }
      } else {
        controls.state.goal.lookAt.set(0, 0, 0);
        controls.state.goal.dist = 62;
      }

      nebula.rotation.y += dt * (reducedRef.value ? 0 : 0.004);
      updateStarfield(stars, reducedRef.value ? 0 : simTime);
      controls.update(dt);

      if (downAt || document.hasFocus()) {
        raycaster.setFromCamera(ndc, camera);
        const hit = raycaster.intersectObjects(meshes, false)[0];
        const id = (hit?.object.userData.id as number) ?? null;
        if (id !== hoverId) {
          hoverId = id;
          hooks.onHover(id);
          canvas.style.cursor = id ? 'pointer' : '';
        }
      }

      const w = root.clientWidth;
      const h = root.clientHeight;
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        const label = labels[i];
        // 行星中心屏幕投影（精确点击定位）
        tmp.copy(n.world).project(camera);
        label.cx = (tmp.x * 0.5 + 0.5) * w;
        label.cy = (-tmp.y * 0.5 + 0.5) * h;
        tmp2.copy(n.world);
        tmp2.y += n.radius + 0.7;
        tmp2.project(camera);
        label.x = (tmp2.x * 0.5 + 0.5) * w;
        label.y = (-tmp2.y * 0.5 + 0.5) * h;
        label.visible = tmp2.z < 1 && label.x > -60 && label.x < w + 60 && label.y > -30 && label.y < h + 30;
      }
      hooks.onLabels(labels);

      renderer.render(scene, camera);
    } catch (err) {
      if (!warned) {
        warned = true;
        console.error('[works-galaxy]', err);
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
      selectedId = id;
      if (id == null) hooks.onSelect(null);
    },
    setReduced(r: boolean) {
      reducedRef.value = r;
      controls.state.reduced = r;
    },
  };
}
