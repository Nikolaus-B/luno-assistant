'use client';

// Luno from public/luno.glb (built by scripts/blender/luno.py). Node names are the contract:
// Luno_Body, Luno_Eyes, Luno_Ring > Luno_RingSpin, Luno_Light_0..2.
import { Canvas, useFrame, useLoader, useThree } from '@react-three/fiber';
import { Suspense, useEffect, useMemo, useRef } from 'react';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { luno } from '@/lib/luno';
import type { Mood } from '@/lib/flow';

const MINT = new THREE.Color('#93d9bb');
const WARN = new THREE.Color('#ff8a7a');
const { damp } = THREE.MathUtils;

// Eye shape weights per mood: [dot, wide, arc, x, loading]
const SHAPES: Record<Mood, number[]> = {
  idle: [1, 0, 0, 0, 0],
  speaking: [1, 0, 0, 0, 0],
  listening: [0, 1, 0, 0, 0],
  thinking: [0, 0, 0, 0, 1],
  happy: [0, 0, 1, 0, 0],
  error: [0, 0, 0, 1, 0],
};

function Environment() {
  const { gl, scene } = useThree();
  useEffect(() => {
    // Built when the browser is idle, so it never blocks the first frames.
    let env: THREE.Texture | undefined;
    const pm = new THREE.PMREMGenerator(gl);
    const build = () => {
      env = pm.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = env;
      scene.environmentIntensity = 0.55;
    };
    const id = 'requestIdleCallback' in window ? requestIdleCallback(build, { timeout: 1500 }) : setTimeout(build, 300);
    return () => {
      if ('cancelIdleCallback' in window) cancelIdleCallback(id as number); else clearTimeout(id as unknown as number);
      env?.dispose();
      pm.dispose();
    };
  }, [gl, scene]);
  return null;
}

function Robot({ onReady }: { onReady: () => void }) {
  const root = useRef<THREE.Group>(null!);
  const tilt = useRef<THREE.Group>(null!);
  const ring = useRef<THREE.Group>(null!);
  const gltf = useLoader(GLTFLoader, '/luno.glb');

  // Eyes are drawn on a small canvas and only re-uploaded when they change.
  const eyes = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 256;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.flipY = false; // glTF UV convention
    return { canvas, ctx: canvas.getContext('2d')!, tex, last: '' };
  }, []);
  useEffect(() => () => eyes.tex.dispose(), [eyes]);

  const lightMats = useMemo(
    () => [0, 1, 2].map(() => new THREE.MeshBasicMaterial({ color: MINT.clone(), toneMapped: false })),
    [],
  );

  const parts = useMemo(() => {
    const node = (n: string) => {
      const o = gltf.scene.getObjectByName(n);
      if (!o) throw new Error(`luno.glb is missing node ${n}`);
      return o;
    };
    (node('Luno_Eyes') as THREE.Mesh).material = new THREE.MeshBasicMaterial({
      map: eyes.tex, transparent: true, toneMapped: false, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    lightMats.forEach((m, i) => ((node(`Luno_Light_${i}`) as THREE.Mesh).material = m));
    return { body: node('Luno_Body'), ring: node('Luno_Ring'), spin: node('Luno_RingSpin') };
  }, [gltf, eyes, lightMats]);

  // Model is loaded and mounted: let the first frame draw, then fade the poster out.
  useEffect(() => {
    const id = requestAnimationFrame(() => requestAnimationFrame(onReady));
    return () => cancelAnimationFrame(id);
  }, [onReady]);

  const s = useRef({
    mood: 'idle' as Mood,
    since: 0,
    shape: [1, 0, 0, 0, 0],
    nextBlink: 2.5,
    blinkStart: -1,
    lookX: 0,
    lookY: 0,
    ringSpin: 0,
    ringSpeed: 0.35,
    ringTilt: 0,
    warn: 0,
    keys: 0,
    flick: 0,
  });

  useFrame((state, dt) => {
    dt = Math.min(dt, 1 / 20); // avoid jumps after a tab switch
    const t = state.clock.elapsedTime;
    const st = s.current;
    const rm = luno.reducedMotion;
    if (luno.mood !== st.mood) {
      st.mood = luno.mood;
      st.since = t;
    }
    const age = t - st.since;
    const mood = st.mood;

    // Look: pointer / input direction, eased.
    st.lookX = damp(st.lookX, luno.look.x, 6, dt);
    st.lookY = damp(st.lookY, luno.look.y, 6, dt);
    if (luno.keystrokes !== st.keys) {
      st.keys = luno.keystrokes;
      st.flick = 1;
    }
    st.flick = damp(st.flick, 0, 10, dt);

    // Body motion.
    const bob = rm ? 0 : Math.sin(t * 1.5) * 0.07;
    let ox = 0, oz = 0, scale = 1;
    if (!rm && mood === 'happy' && age < 0.9) {
      // One small orbit loop: a circle in the x/z plane.
      const a = (age / 0.9) * Math.PI * 2;
      ox = Math.sin(a) * 0.22;
      oz = (1 - Math.cos(a)) * 0.18;
      scale = 1 + Math.sin((age / 0.9) * Math.PI) * 0.05;
    }
    if (!rm && mood === 'error' && age < 0.5) ox = Math.sin(age * 55) * 0.05 * (1 - age / 0.5);
    root.current.position.set(ox, bob, oz);
    root.current.scale.setScalar(damp(root.current.scale.x, scale, 12, dt));

    const lean = mood === 'listening' ? 1 : mood === 'thinking' ? -0.4 : 0;
    tilt.current.rotation.y = damp(tilt.current.rotation.y, st.lookX * 0.32, 5, dt);
    tilt.current.rotation.x = damp(tilt.current.rotation.x, st.lookY * 0.25 + lean * 0.06, 5, dt);
    tilt.current.rotation.z = damp(tilt.current.rotation.z, rm ? 0 : Math.sin(t * 0.7) * 0.03 - st.lookX * 0.05, 4, dt);

    // Ring: spins faster and tilts when thinking, nervous on error.
    const speed = mood === 'thinking' ? 2.4 : mood === 'error' ? 3.2 : mood === 'happy' ? 1.4 : 0.35;
    st.ringSpeed = damp(st.ringSpeed, rm ? 0.15 : speed, 3, dt);
    st.ringSpin += st.ringSpeed * dt;
    st.ringTilt = damp(st.ringTilt, mood === 'thinking' ? 0.32 : mood === 'listening' ? -st.lookX * 0.15 : 0, 4, dt);
    ring.current.rotation.z = st.ringTilt;
    parts.spin.rotation.y = st.ringSpin;
    st.warn = damp(st.warn, mood === 'error' ? 1 : 0, 8, dt);
    lightMats.forEach((m, i) => {
      m.color.copy(MINT).lerp(WARN, st.warn);
      const chase = mood === 'thinking' ? 0.5 + 0.5 * Math.sin(t * 8 - i * 2.1) : 1;
      m.color.multiplyScalar(0.55 + 0.45 * chase);
    });

    // Eyes.
    const target = SHAPES[mood];
    st.shape = st.shape.map((w, i) => damp(w, target[i], 12, dt));
    if (t > st.nextBlink) {
      st.blinkStart = t;
      st.nextBlink = t + 3 + Math.random() * 3;
    }
    const b = (t - st.blinkStart) / 0.16; // 0..1 over one blink
    const blink = rm || b >= 1 ? 1 : Math.max(0.08, Math.abs(b * 2 - 1));
    drawEyes(st, t, rm, blink);
  });

  function drawEyes(st: typeof s.current, t: number, rm: boolean, blink: number) {
    const speaking = st.mood === 'speaking' && !rm ? 1 + Math.sin(t * 14) * 0.06 : 1;
    const lx = st.lookX * 34 + st.flick * 6;
    const ly = st.lookY * 22;
    const thinkPhase = Math.floor(t * 4) % 3;
    const key = [st.shape.map((w) => w.toFixed(2)).join(), blink.toFixed(2), speaking.toFixed(3), lx.toFixed(1), ly.toFixed(1), thinkPhase, st.warn.toFixed(2)].join('|');
    if (key === eyes.last) return;
    eyes.last = key;

    const { ctx, canvas } = eyes;
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    const col = `rgb(${Math.round(147 + (255 - 147) * st.warn)},${Math.round(217 + (138 - 217) * st.warn)},${Math.round(187 + (122 - 187) * st.warn)})`;
    ctx.fillStyle = col;
    ctx.strokeStyle = col;
    ctx.shadowColor = col;
    ctx.shadowBlur = 28;
    ctx.lineCap = 'round';
    const [dot, wide, arc, x, loading] = st.shape;
    const cy = H / 2 + ly;
    for (const side of [-1, 1]) {
      const cx = W / 2 + side * 78 + lx;
      if (dot + wide > 0.01) {
        ctx.globalAlpha = Math.min(1, dot + wide);
        const r = (30 + wide * 9) * speaking;
        ctx.beginPath();
        ctx.ellipse(cx, cy, r, r * blink, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      if (arc > 0.01) {
        ctx.globalAlpha = arc;
        ctx.lineWidth = 14;
        ctx.beginPath();
        ctx.arc(cx, cy + 14, 30, Math.PI * 1.15, Math.PI * 1.85);
        ctx.stroke();
      }
      if (x > 0.01) {
        ctx.globalAlpha = x;
        ctx.lineWidth = 13;
        ctx.beginPath();
        ctx.moveTo(cx - 20, cy - 20); ctx.lineTo(cx + 20, cy + 20);
        ctx.moveTo(cx + 20, cy - 20); ctx.lineTo(cx - 20, cy + 20);
        ctx.stroke();
      }
    }
    if (loading > 0.01) {
      for (let i = 0; i < 3; i++) {
        ctx.globalAlpha = loading * (i === thinkPhase ? 1 : 0.35);
        ctx.beginPath();
        ctx.arc(W / 2 + (i - 1) * 56 + lx * 0.5, cy, 15, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    eyes.tex.needsUpdate = true;
  }

  return (
    <group ref={root}>
      <group ref={tilt}>
        <primitive object={parts.body} />
      </group>
      <group ref={ring}>
        <primitive object={parts.ring} />
      </group>
    </group>
  );
}

export default function LunoScene({ onReady }: { onReady: () => void }) {
  return (
    <Canvas
      dpr={[1, 1.75]}
      camera={{ position: [0, 0, 6.8], fov: 30 }}
      gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
      onCreated={({ gl }) => {
        gl.toneMapping = THREE.NeutralToneMapping;
      }}
    >
      <Environment />
      <directionalLight position={[3, 4, 5]} intensity={0.9} />
      <directionalLight position={[-4, -1, -3]} intensity={0.5} color="#cfe9dd" />
      <Suspense fallback={null}>
        <Robot onReady={onReady} />
      </Suspense>
    </Canvas>
  );
}
