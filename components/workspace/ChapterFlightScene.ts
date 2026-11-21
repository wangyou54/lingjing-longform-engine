// 星轨飞行 · 炫酷版：螺旋星河 + 曲速星流 + 银河数据流 + 过境脉冲环 + 弯道侧倾 + 终点信标。
// 与 three 一起随 ChapterFlight.tsx 动态 import。
import * as THREE from 'three';
import { makeGlowTexture, makeNebula, makeStarfield, updateStarfield } from '../solar/three-utils';

export interface FlightChapter {
  id: number;
  idx: number;
  title: string;
  status: string;
  words: number;
}

export interface FlightHooks {
  onNear: (chapterId: number | null) => void;
  onSelect: (chapterId: number) => void;
  onProgress: (p: number) => void;
}

export interface FlightApi {
  dispose: () => void;
  jump: (p: number) => void;
  nudge: (dp: number) => void;
  setReduced: (r: boolean) => void;
}

const STATUS_COLOR: Record<string, string> = {
  final: '#6fbfa0',
  draft: '#e2c07f',
  generated: '#b39ce0',
  review: '#b39ce0',
  empty: '#7d8288',
};

function statusColorOf(status: string) {
  return STATUS_COLOR[status] ?? '#8a8f98';
}

/** 章节在星河上的位置：一条有机起伏的上升螺旋 */
function riverPoint(i: number, n: number, out: THREE.Vector3) {
  const t = n <= 1 ? 0 : i / (n - 1);
  const a = t * Math.PI * 2.6 - Math.PI * 0.6;
  const r = 26 + Math.sin(t * Math.PI * 1.4) * 7;
  out.set(Math.cos(a) * r, (t - 0.5) * 34 + Math.sin(t * 9) * 1.2, Math.sin(a) * r);
  return out;
}

/** 圆环贴图（过境脉冲环用） */
function makeRingTexture(size = 128) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = size * 0.055;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size * 0.36, 0, Math.PI * 2);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildFlightScene(
  canvas: HTMLCanvasElement,
  root: HTMLElement,
  chapters: FlightChapter[],
  hooks: FlightHooks,
  reduced: boolean
): FlightApi {
  const reducedRef = { value: reduced };
  const n = chapters.length;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(46, 1, 0.1, 700);
  scene.add(new THREE.AmbientLight(0x2a3550, 0.75));
  const key = new THREE.PointLight(0xffd8a0, 4, 0, 0.55);
  key.position.set(0, 6, 0);
  scene.add(key);

  // 星河曲线
  const raw: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) raw.push(riverPoint(i, n, new THREE.Vector3()));
  const curve = new THREE.CatmullRomCurve3(raw, false, 'catmullrom', 0.5);

  /* ---------- 章节节点 ---------- */
  const nodeMeshes: THREE.Mesh[] = [];
  const glowTex = makeGlowTexture(128, [
    [0, 'rgba(255,255,255,0.9)'],
    [0.35, 'rgba(255,255,255,0.2)'],
    [1, 'rgba(255,255,255,0)'],
  ]);
  const nodes = chapters.map((ch, i) => {
    const status = statusColorOf(ch.status);
    const future = ch.status === 'empty';
    const r = 0.55 + Math.min(1, ch.words / 3000) * 0.75;
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(r, 22, 16),
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(status),
        roughness: 0.55,
        emissive: new THREE.Color(status).multiplyScalar(future ? 0.06 : 0.4),
        transparent: true,
        opacity: future ? 0.45 : 1,
      })
    );
    mesh.userData.chapterId = ch.id;
    mesh.position.copy(curve.getPoint(n <= 1 ? 0.5 : i / (n - 1)));
    scene.add(mesh);
    nodeMeshes.push(mesh);

    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: new THREE.Color(status),
        transparent: true,
        opacity: future ? 0.12 : 0.5,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    halo.scale.setScalar(r * (future ? 4 : 7));
    mesh.add(halo);

    return { ch, mesh, halo, r, t: n <= 1 ? 0.5 : i / (n - 1), future };
  });

  /* ---------- 星河光带：按章节状态着色的发光河床 ---------- */
  const SEG = 260;
  const linePts: number[] = [];
  const lineCols: number[] = [];
  const col = new THREE.Color();
  for (let i = 0; i <= SEG; i++) {
    const t = i / SEG;
    const v = curve.getPoint(t);
    linePts.push(v.x, v.y, v.z);
    const idx = Math.round(t * (n - 1));
    const st = chapters[Math.min(n - 1, Math.max(0, idx))].status;
    const future = st === 'empty';
    col.set(future ? '#3a4152' : '#8cc4ae');
    const a = future ? 0.14 : 0.55;
    lineCols.push(col.r * a, col.g * a, col.b * a);
  }
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePts, 3));
  lineGeo.setAttribute('color', new THREE.Float32BufferAttribute(lineCols, 3));
  scene.add(
    new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }))
  );

  /* ---------- 银河数据流：粒子沿河向"未来"流动 ---------- */
  const FLOW = 170;
  const flowGeo = new THREE.BufferGeometry();
  const flowPos = new Float32Array(FLOW * 3);
  const flowT: number[] = [];
  const flowOff: Array<[number, number]> = [];
  for (let i = 0; i < FLOW; i++) {
    flowT.push(Math.random());
    flowOff.push([(Math.random() - 0.5) * 2.4, (Math.random() - 0.5) * 1.1]);
  }
  flowGeo.setAttribute('position', new THREE.BufferAttribute(flowPos, 3));
  const flowTex = makeGlowTexture(64, [
    [0, 'rgba(255,255,255,1)'],
    [0.4, 'rgba(255,255,255,0.3)'],
    [1, 'rgba(255,255,255,0)'],
  ]);
  const flow = new THREE.Points(
    flowGeo,
    new THREE.PointsMaterial({
      map: flowTex,
      size: 0.85,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
      color: 0xcfe8dd,
    })
  );
  scene.add(flow);

  /* ---------- 曲速星流：速度感拉线（LineSegments，速度为 0 时隐形） ---------- */
  const WARP = 240;
  const warpGeo = new THREE.BufferGeometry();
  const warpPos = new Float32Array(WARP * 2 * 3);
  const warpCol = new Float32Array(WARP * 2 * 3);
  const warpT: number[] = [];
  const warpOff: Array<[number, number, number]> = [];
  for (let i = 0; i < WARP; i++) {
    warpT.push(Math.random());
    const a = Math.random() * Math.PI * 2;
    const rr = 3 + Math.random() * 14;
    warpOff.push([Math.cos(a) * rr, Math.sin(a) * rr * 0.6, (Math.random() - 0.5) * 3]);
  }
  warpGeo.setAttribute('position', new THREE.BufferAttribute(warpPos, 3));
  warpGeo.setAttribute('color', new THREE.BufferAttribute(warpCol, 3));
  const warp = new THREE.LineSegments(
    warpGeo,
    new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  warp.visible = false;
  scene.add(warp);

  /* ---------- 过境脉冲环池 ---------- */
  const ringTex = makeRingTexture();
  const rings: Array<{ sprite: THREE.Sprite; age: number }> = [];
  for (let i = 0; i < 8; i++) {
    const s = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: ringTex, color: 0xffe9c2, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    s.visible = false;
    scene.add(s);
    rings.push({ sprite: s, age: 1 });
  }
  let ringCursor = 0;
  const spawnRing = (pos: THREE.Vector3, colorHex: string) => {
    const r = rings[ringCursor++ % rings.length];
    r.sprite.position.copy(pos);
    r.sprite.material.color.set(colorHex);
    r.age = 0;
    r.sprite.visible = true;
  };

  /* ---------- 终点信标：星河尽头的目的地之光 ---------- */
  const destTex = makeGlowTexture(256, [
    [0, 'rgba(255, 244, 220, 1)'],
    [0.3, 'rgba(255, 220, 150, 0.5)'],
    [1, 'rgba(255, 200, 120, 0)'],
  ]);
  const dest = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: destTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 })
  );
  dest.position.copy(curve.getPoint(1)).add(new THREE.Vector3(0, 4.5, 0));
  dest.scale.setScalar(10);
  scene.add(dest);

  /* ---------- 背景 ---------- */
  const stars = makeStarfield({ count: root.clientWidth < 900 ? 900 : 2100, radiusMin: 60, radiusMax: 280, color: '#cdd6e8' });
  scene.add(stars);
  const nebula = makeNebula({ blobs: 8, radius: 170, palette: ['#3d4f7c', '#4a3d6e', '#274b58', '#33507a', '#5c4a3d'] });
  scene.add(nebula);

  /* ---------- 飞行控制 ---------- */
  let p = -0.055; // 开场：从星河稍后方滑入
  let targetP = 0;
  let vel = 0;
  let dragY = 0;
  let dragging = false;
  let downAt: { x: number; y: number } | null = null;
  let selectedId: number | null = null;
  let passedUpTo = -1;

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    targetP = THREE.MathUtils.clamp(targetP + e.deltaY * 0.00045, 0, 1);
  };
  const onPointerDown = (e: PointerEvent) => {
    downAt = { x: e.clientX, y: e.clientY };
    dragY = e.clientY;
    dragging = true;
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!dragging) return;
    targetP = THREE.MathUtils.clamp(targetP - (e.clientY - dragY) * 0.0016, 0, 1);
    dragY = e.clientY;
  };
  const onPointerUp = (e: PointerEvent) => {
    dragging = false;
    if (!downAt) return;
    const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
    downAt = null;
    if (moved > 6) return;
    const r = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects(nodeMeshes, false)[0];
    if (hit) {
      selectedId = hit.object.userData.chapterId as number;
      hooks.onSelect(selectedId);
    }
  };
  root.addEventListener('wheel', onWheel, { passive: false });
  root.addEventListener('pointerdown', onPointerDown);
  root.addEventListener('pointermove', onPointerMove);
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

  /* ---------- 每帧 ---------- */
  const tmp = new THREE.Vector3();
  const tmp2 = new THREE.Vector3();
  const camPos = new THREE.Vector3();
  const lookPos = new THREE.Vector3();
  const back = new THREE.Vector3();
  let roll = 0;
  let prevHeading = 0;
  let last = performance.now() / 1000;
  let raf = 0;
  let warned = false;
  let lastNearId: number | null = null;
  let lastProgress = -1;
  let lastHiddenDraw = 0;

  const frame = () => {
    raf = requestAnimationFrame(frame);
    try {
      const now = performance.now() / 1000;
      const dt = Math.min(0.05, Math.max(0, now - last));
      last = now;
      if (!inView) return;
      if (document.hidden && now - lastHiddenDraw < 1) return;
      lastHiddenDraw = now;
      const paused = reducedRef.value;
      if (!paused) {
        const prev = p;
        p += (targetP - p) * (1 - Math.exp(-3.2 * dt));
        vel = Math.abs(p - prev) / Math.max(dt, 1e-4);
      }

      // 相机：沿河后上方，看向下游；过弯侧倾
      const pc = THREE.MathUtils.clamp(p, 0, 1);
      curve.getPoint(pc, camPos);
      curve.getPoint(THREE.MathUtils.clamp(pc + 0.03, 0, 1), lookPos);
      back.copy(camPos).sub(lookPos).normalize().multiplyScalar(3.4);
      camera.position.copy(lookPos).add(back).add(tmp.set(0, 2.6, 0));
      // 速度 FOV
      const targetFov = 46 + Math.min(16, vel * 260);
      camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-5 * dt));
      camera.updateProjectionMatrix();
      camera.lookAt(lookPos);
      // 弯道侧倾：航向角变化率 → 滚转
      const heading = Math.atan2(lookPos.x - camera.position.x, lookPos.z - camera.position.z);
      let dh = heading - prevHeading;
      if (dh > Math.PI) dh -= Math.PI * 2;
      if (dh < -Math.PI) dh += Math.PI * 2;
      prevHeading = heading;
      const targetRoll = THREE.MathUtils.clamp(-dh / Math.max(dt, 1e-4) * 0.12, -0.09, 0.09);
      roll += (targetRoll - roll) * (1 - Math.exp(-4 * dt));
      camera.rotateZ(roll);

      // 过境检测：飞越章节 → 脉冲环
      const passedIdx = Math.round(pc * (n - 1));
      if (passedIdx > passedUpTo && passedUpTo >= 0) {
        for (let i = passedUpTo + 1; i <= Math.min(passedIdx, n - 1); i++) {
          const node = nodes[i];
          if (node && !node.future) spawnRing(node.mesh.position, statusColorOf(node.ch.status));
        }
      }
      passedUpTo = Math.max(passedUpTo, passedIdx);

      // 脉冲环动画
      for (const r of rings) {
        if (!r.sprite.visible) continue;
        r.age += dt;
        const k = r.age / 0.7;
        if (k >= 1) {
          r.sprite.visible = false;
          continue;
        }
        r.sprite.scale.setScalar(0.8 + k * 7);
        (r.sprite.material as THREE.SpriteMaterial).opacity = (1 - k) * 0.85;
      }

      // 银河数据流：粒子沿河漂向未来
      if (!paused) {
        const posAttr = flowGeo.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i < FLOW; i++) {
          flowT[i] = (flowT[i] + dt * 0.012) % 1;
          const v = curve.getPoint(flowT[i]);
          flowPos[i * 3] = v.x + flowOff[i][0];
          flowPos[i * 3 + 1] = v.y + flowOff[i][1] + Math.sin(now * 2 + i) * 0.15;
          flowPos[i * 3 + 2] = v.z + flowOff[i][0] * 0.4;
        }
        posAttr.needsUpdate = true;
      }

      // 曲速星流：只在有速度时现身，拉线长度随速度增长
      if (!paused && vel > 0.012) {
        warp.visible = true;
        const camDir = tmp2.set(0, 0, -1).applyQuaternion(camera.quaternion);
        const posAttr = warpGeo.getAttribute('position') as THREE.BufferAttribute;
        const colAttr = warpGeo.getAttribute('color') as THREE.BufferAttribute;
        const stretch = 0.5 + Math.min(4.5, vel * 90);
        const alpha = Math.min(0.85, vel * 26);
        for (let i = 0; i < WARP; i++) {
          // 星流锚定在相机前后一段的河道带上，向身后流动
          warpT[i] -= dt * (0.05 + vel * 3);
          if (warpT[i] < pc - 0.06 || warpT[i] > pc + 0.16) {
            warpT[i] = pc + 0.14 + Math.random() * 0.03;
            const a = Math.random() * Math.PI * 2;
            const rr = 3 + Math.random() * 14;
            warpOff[i][0] = Math.cos(a) * rr;
            warpOff[i][1] = Math.sin(a) * rr * 0.6;
            warpOff[i][2] = (Math.random() - 0.5) * 3;
          }
          const base = curve.getPoint(THREE.MathUtils.clamp(warpT[i], 0, 1));
          const hx = base.x + warpOff[i][0];
          const hy = base.y + warpOff[i][1];
          const hz = base.z + warpOff[i][2];
          warpPos[i * 6] = hx;
          warpPos[i * 6 + 1] = hy;
          warpPos[i * 6 + 2] = hz;
          warpPos[i * 6 + 3] = hx + camDir.x * stretch;
          warpPos[i * 6 + 4] = hy + camDir.y * stretch;
          warpPos[i * 6 + 5] = hz + camDir.z * stretch;
          const a2 = alpha * (0.4 + Math.random() * 0.6);
          warpCol[i * 6] = 220 * a2 * 0.004;
          warpCol[i * 6 + 1] = 232 * a2 * 0.004;
          warpCol[i * 6 + 2] = 255 * a2 * 0.004;
        }
        posAttr.needsUpdate = true;
        colAttr.needsUpdate = true;
      } else {
        warp.visible = false;
      }

      // 节点呼吸 + 未来之雾
      for (const node of nodes) {
        const breathe = paused ? 1 : 1 + Math.sin(now * 1.6 + node.t * 12) * 0.05;
        node.mesh.scale.setScalar(breathe * (selectedId === node.ch.id ? 1.5 : 1));
      }
      nebula.rotation.y += dt * (paused ? 0 : 0.003);
      updateStarfield(stars, paused ? 0 : now);

      // 终点信标：越接近河的尽头越亮
      const destNear = 1 - pc;
      (dest.material as THREE.SpriteMaterial).opacity = 0.15 + (1 - Math.min(1, destNear * 3)) * 0.85;
      dest.scale.setScalar(10 + Math.sin(now * 1.4) * 1.2);

      // 最近章节上报 + 进度
      let nearId: number | null = null;
      let best = 1e9;
      for (const node of nodes) {
        const d = node.mesh.position.distanceTo(camera.position);
        if (d < best) {
          best = d;
          nearId = node.ch.id;
        }
      }
      if (nearId !== lastNearId) {
        lastNearId = nearId;
        hooks.onNear(nearId);
      }
      if (Math.abs(pc - lastProgress) > 0.002) {
        lastProgress = pc;
        hooks.onProgress(pc);
      }

      renderer.render(scene, camera);
    } catch (err) {
      if (!warned) {
        warned = true;
        console.error('[flight]', err);
      }
    }
  };
  raf = requestAnimationFrame(frame);

  return {
    dispose() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      root.removeEventListener('wheel', onWheel);
      root.removeEventListener('pointerdown', onPointerDown);
      root.removeEventListener('pointermove', onPointerMove);
      root.removeEventListener('pointerup', onPointerUp);
      scene.traverse((obj: THREE.Object3D) => {
        const mesh = obj as THREE.Mesh;
        mesh.geometry?.dispose?.();
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose?.();
      });
      renderer.dispose();
    },
    jump(np: number) {
      targetP = THREE.MathUtils.clamp(np, 0, 1);
    },
    nudge(dp: number) {
      targetP = THREE.MathUtils.clamp(targetP + dp, 0, 1);
    },
    setReduced(r: boolean) {
      reducedRef.value = r;
    },
  };
}
