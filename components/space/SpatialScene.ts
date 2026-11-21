import * as THREE from 'three';

export type SpatialLayer = 'galaxy' | 'orbit' | 'cabin' | 'station';

export interface SpatialCameraPreset {
  z: number;
  x: number;
  y: number;
  rotX: number;
  rotY: number;
  ringScale: number;
  ringOpacity: number;
  particleSpeed: number;
  tint: string;
}

const PRESETS: Record<SpatialLayer, SpatialCameraPreset> = {
  galaxy: {
    z: 36,
    x: 0,
    y: 1.5,
    rotX: 0.18,
    rotY: 0,
    ringScale: 1.18,
    ringOpacity: 0.24,
    particleSpeed: 1,
    tint: '#7c9cff',
  },
  orbit: {
    z: 24,
    x: 2.2,
    y: 0.8,
    rotX: 0.34,
    rotY: -0.22,
    ringScale: 0.92,
    ringOpacity: 0.32,
    particleSpeed: 0.72,
    tint: '#f0a35e',
  },
  cabin: {
    z: 18,
    x: 0,
    y: 0,
    rotX: 0.08,
    rotY: 0.1,
    ringScale: 1.45,
    ringOpacity: 0.1,
    particleSpeed: 0.18,
    tint: '#dfe7ff',
  },
  station: {
    z: 30,
    x: -1.6,
    y: 0.9,
    rotX: 0.24,
    rotY: 0.18,
    ringScale: 1.05,
    ringOpacity: 0.2,
    particleSpeed: 0.6,
    tint: '#6fbfa0',
  },
};

export interface SpatialSceneController {
  setLayer: (layer: SpatialLayer) => void;
  setHover: (active: boolean) => void;
  pulse: (kind?: 'ai' | 'warn' | 'ok') => void;
  setPaused: (paused: boolean) => void;
  dispose: () => void;
}

export function createSpatialScene(canvas: HTMLCanvasElement): SpatialSceneController | null {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
  } catch {
    return null;
  }

  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  renderer.setPixelRatio(dpr);
  renderer.setSize(window.innerWidth, window.innerHeight, false);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.1, 180);
  camera.position.set(0, 1.5, 36);

  const world = new THREE.Group();
  scene.add(world);

  // 三层景深星海：近景微尘、中景恒星、远景星云
  const starCount = 900;
  const positions = new Float32Array(starCount * 3);
  const colors = new Float32Array(starCount * 3);
  const palette = [
    new THREE.Color('#ffffff'),
    new THREE.Color('#dfe7ff'),
    new THREE.Color('#7c9cff'),
    new THREE.Color('#f0a35e'),
  ];
  for (let i = 0; i < starCount; i++) {
    const radius = 10 + Math.random() * 68;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    positions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = radius * Math.sin(phi) * Math.sin(theta) * 0.62;
    positions[i * 3 + 2] = radius * Math.cos(phi) - 12;

    const c = palette[i % palette.length];
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }

  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  starGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const starMat = new THREE.PointsMaterial({
    size: 0.24,
    vertexColors: true,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const starPoints = new THREE.Points(starGeo, starMat);
  world.add(starPoints);

  // 宏观轨道环组（内外双环 + 倾斜赤道环）
  const orbitalGroup = new THREE.Group();
  world.add(orbitalGroup);

  const outerRingGeo = new THREE.TorusGeometry(11.5, 0.035, 12, 128);
  const outerRingMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#7c9cff'),
    transparent: true,
    opacity: 0.24,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const outerRing = new THREE.Mesh(outerRingGeo, outerRingMat);
  outerRing.rotation.x = Math.PI * 0.42;
  orbitalGroup.add(outerRing);

  const innerRingGeo = new THREE.TorusGeometry(7.2, 0.025, 12, 96);
  const innerRingMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#f0a35e'),
    transparent: true,
    opacity: 0.18,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const innerRing = new THREE.Mesh(innerRingGeo, innerRingMat);
  innerRing.rotation.x = Math.PI * 0.56;
  innerRing.rotation.y = 0.35;
  orbitalGroup.add(innerRing);

  // 脉冲冲击环：AI 生成或悬停交互时触发
  const pulseGeo = new THREE.TorusGeometry(6.5, 0.05, 12, 96);
  const pulseMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#7c9cff'),
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const pulseRing = new THREE.Mesh(pulseGeo, pulseMat);
  pulseRing.rotation.x = Math.PI * 0.48;
  orbitalGroup.add(pulseRing);

  let target = { ...PRESETS.galaxy };
  const targetColor = new THREE.Color(PRESETS.galaxy.tint);
  const currentColor = new THREE.Color(PRESETS.galaxy.tint);
  let hoverActive = false;
  let pulseLife = 0;
  let pointerX = 0;
  let pointerY = 0;
  let paused = false;
  let disposed = false;
  let raf = 0;
  let lastTime = performance.now();

  const onPointerMove = (e: PointerEvent) => {
    pointerX = (e.clientX / window.innerWidth - 0.5) * 2;
    pointerY = (e.clientY / window.innerHeight - 0.5) * 2;
  };

  const onResize = () => {
    if (disposed) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  };

  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('resize', onResize);

  const tick = (now: number) => {
    if (disposed || paused) {
      raf = 0;
      return;
    }
    raf = requestAnimationFrame(tick);
    const dt = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;

    const hoverZoom = hoverActive ? -2.2 : 0;
    const desiredZ = target.z + hoverZoom;
    const desiredX = target.x + pointerX * 1.1;
    const desiredY = target.y - pointerY * 0.75;

    const lerp = 1 - Math.exp(-3.4 * dt);
    camera.position.x += (desiredX - camera.position.x) * lerp;
    camera.position.y += (desiredY - camera.position.y) * lerp;
    camera.position.z += (desiredZ - camera.position.z) * lerp;
    camera.lookAt(0, 0, -4);

    world.rotation.x += (target.rotX + pointerY * 0.04 - world.rotation.x) * lerp;
    world.rotation.y += (target.rotY + pointerX * 0.06 - world.rotation.y) * lerp;

    starPoints.rotation.y += dt * 0.018 * target.particleSpeed;
    outerRing.rotation.z += dt * 0.06 * target.particleSpeed;
    innerRing.rotation.z -= dt * 0.09 * target.particleSpeed;

    const scale = orbitalGroup.scale.x + (target.ringScale - orbitalGroup.scale.x) * lerp;
    orbitalGroup.scale.setScalar(scale);

    currentColor.lerp(targetColor, lerp);
    outerRingMat.color.copy(currentColor);
    outerRingMat.opacity += (target.ringOpacity * (hoverActive ? 1.35 : 1) - outerRingMat.opacity) * lerp;
    innerRingMat.opacity += (target.ringOpacity * 0.72 - innerRingMat.opacity) * lerp;

    if (pulseLife > 0) {
      pulseLife = Math.max(0, pulseLife - dt * 1.25);
      const progress = 1 - pulseLife;
      pulseRing.scale.setScalar(0.8 + progress * 1.7);
      pulseMat.opacity = Math.sin(pulseLife * Math.PI) * 0.42;
    } else {
      pulseMat.opacity = 0;
    }

    renderer.render(scene, camera);
  };

  raf = requestAnimationFrame(tick);

  return {
    setLayer(layer: SpatialLayer) {
      target = { ...PRESETS[layer] };
      targetColor.set(target.tint);
    },
    setHover(active: boolean) {
      hoverActive = active;
    },
    pulse(kind = 'ai') {
      pulseLife = 1;
      pulseMat.color.set(kind === 'warn' ? '#e2c07f' : kind === 'ok' ? '#6fbfa0' : '#7c9cff');
    },
    setPaused(next: boolean) {
      paused = next;
      if (!paused && !raf && !disposed) {
        lastTime = performance.now();
        raf = requestAnimationFrame(tick);
      }
    },
    dispose() {
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('resize', onResize);
      starGeo.dispose();
      starMat.dispose();
      outerRingGeo.dispose();
      outerRingMat.dispose();
      innerRingGeo.dispose();
      innerRingMat.dispose();
      pulseGeo.dispose();
      pulseMat.dispose();
      renderer.dispose();
    },
  };
}
