'use client';

// Luno from public/luno.glb (built by scripts/blender/luno.py). Node names are the contract:
// Luno_Body, Luno_Eyes, Luno_Ring > Luno_RingSpin, Luno_Light_0..2.
import { Canvas, useFrame, useLoader, useThree, type ThreeEvent } from '@react-three/fiber';
import { Suspense, useEffect, useMemo, useRef } from 'react';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { luno } from '@/lib/luno';
import { sfx } from '@/lib/sound';
import type { Mood } from '@/lib/flow';

const MINT = new THREE.Color('#93d9bb');
const WARN = new THREE.Color('#ff8a7a');
const { damp } = THREE.MathUtils;

// Touch reactions. Each one briefly overrides the mood's eye shape.
type React = 'tickle' | 'boop' | 'dizzy' | 'wink';
const REACT_SHAPES: Record<React, number[]> = {
  tickle: [0, 0, 1, 0, 0, 0, 0],
  boop: [0, 1, 0, 0, 0, 0, 0],
  dizzy: [0, 0, 0, 1, 0, 0, 0],
  wink: [0, 0, 0, 0, 0, 1, 0],
};
const REACT_TIME: Record<React, number> = { tickle: 0.8, boop: 0.6, dizzy: 1.4, wink: 0.9 };

// Soft round glow used as a cheap bloom halo on the lights.
function haloTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function partOf(name: string): 'glass' | 'blade' | 'body' {
  if (/^Luno_(Eyes|Glass|Visor)/.test(name)) return 'glass';
  if (/^Luno_(Blade|Light)/.test(name)) return 'blade';
  return 'body';
}

// Eye shape weights per mood: [dot, wide, arc, x, loading, wink, sleepy]
const SHAPES: Record<Mood, number[]> = {
  idle: [1, 0, 0, 0, 0, 0, 0],
  speaking: [1, 0, 0, 0, 0, 0, 0],
  listening: [0, 1, 0, 0, 0, 0, 0],
  thinking: [0, 0, 0, 0, 1, 0, 0],
  happy: [0, 0, 1, 0, 0, 0, 0],
  error: [0, 0, 0, 1, 0, 0, 0],
};
const SLEEPY = [0, 0, 0, 0, 0, 0, 1];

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

  const glow = useMemo(() => {
    const halo = haloTexture();
    return {
      halo,
      rail: new THREE.MeshBasicMaterial({ color: MINT.clone(), toneMapped: false }),
      seam: new THREE.MeshBasicMaterial({ color: MINT.clone(), toneMapped: false, transparent: true }),
      sprites: [] as THREE.Sprite[],
    };
  }, []);
  useEffect(() => () => {
    glow.halo.dispose();
    glow.rail.dispose();
    glow.seam.dispose();
    glow.sprites.forEach((sp) => sp.material.dispose());
  }, [glow]);

  const parts = useMemo(() => {
    const node = (n: string) => {
      const o = gltf.scene.getObjectByName(n);
      if (!o) throw new Error(`luno.glb is missing node ${n}`);
      return o;
    };
    (node('Luno_Eyes') as THREE.Mesh).material = new THREE.MeshBasicMaterial({
      map: eyes.tex, transparent: true, toneMapped: false, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const addHalo = (o: THREE.Object3D, size: number) => {
      if (o.children.some((c) => c instanceof THREE.Sprite)) return; // the GLB scene is cached; add once
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glow.halo, color: MINT.clone(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.6, toneMapped: false,
      }));
      // Halo sits at the light's centre; the light meshes are positioned by their vertices, so use the bbox centre.
      const mesh = o as THREE.Mesh;
      mesh.geometry.computeBoundingBox();
      mesh.geometry.boundingBox!.getCenter(sp.position);
      sp.scale.setScalar(size);
      sp.raycast = () => {}; // halos must not swallow taps
      o.add(sp);
      glow.sprites.push(sp);
    };
    lightMats.forEach((m, i) => {
      const l = node(`Luno_Light_${i}`) as THREE.Mesh;
      l.material = m;
      addHalo(l, 0.32);
    });
    for (const n of ['Luno_Glow_0', 'Luno_Glow_1', 'Luno_ThrusterGlow']) (node(n) as THREE.Mesh).material = glow.rail;
    addHalo(node('Luno_ThrusterGlow'), 0.7);
    (node('Luno_SeamGlow') as THREE.Mesh).material = glow.seam;
    const cap = node('Luno_ShellTop');
    return {
      body: node('Luno_Body'), ring: node('Luno_Ring'), spin: node('Luno_RingSpin'),
      cap, capY: cap.position.y, band: node('Luno_Band'),
    };
  }, [gltf, eyes, lightMats, glow]);

  // Model is loaded and mounted: let the first frame draw, then fade the poster out.
  useEffect(() => {
    const id = requestAnimationFrame(() => requestAnimationFrame(onReady));
    return () => cancelAnimationFrame(id);
  }, [onReady]);

  const s = useRef({
    mood: 'idle' as Mood,
    since: 0,
    shape: [1, 0, 0, 0, 0, 0, 0],
    winkSeen: 0,
    lift: 0,
    sleep: 0,
    prevBob: 0,
    lag: 0,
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
    react: null as React | null,
    reactAt: -10,
    boopAt: -10,
    spinBoost: 0,
    flash: 0,
    glass: null as { u: number; v: number } | null,
    ripples: [] as { u: number; v: number; t0: number }[],
    pokes: [] as number[],
    now: 0,
    base: 1,
  });

  function react(kind: React) {
    const st = s.current;
    st.react = kind;
    st.reactAt = st.now;
  }

  // Five pokes within three seconds: Luno gets dizzy and says so.
  function poke() {
    const st = s.current;
    st.pokes = [...st.pokes.filter((p) => st.now - p < 3), st.now];
    if (st.pokes.length >= 5) {
      st.pokes = [];
      react('dizzy');
      st.spinBoost = 12;
      luno.onTickled?.();
      return true;
    }
    return false;
  }

  function onDown(e: ThreeEvent<PointerEvent>) {
    e.stopPropagation();
    const st = s.current;
    const part = partOf(e.object.name);
    if (poke()) return sfx.bonk();
    if (part === 'glass') {
      // Echo ripple on the glass where it was touched.
      if (e.uv) st.ripples.push({ u: e.uv.x, v: e.uv.y, t0: st.now });
      react('tickle');
      sfx.tink();
    } else if (part === 'blade') {
      st.spinBoost = luno.reducedMotion ? 0 : 9;
      st.flash = 1;
      sfx.whoosh();
    } else {
      st.boopAt = st.now;
      react('boop');
      sfx.boop();
    }
  }

  function onMove(e: ThreeEvent<PointerEvent>) {
    s.current.glass = partOf(e.object.name) === 'glass' && e.uv ? { u: e.uv.x, v: e.uv.y } : null;
  }

  function onOver(e: ThreeEvent<PointerEvent>) {
    e.stopPropagation();
    document.body.style.cursor = 'pointer';
  }

  function onOut() {
    s.current.glass = null;
    document.body.style.cursor = '';
  }

  useEffect(() => () => void (document.body.style.cursor = ''), []);

  useFrame((state, dt) => {
    dt = Math.min(dt, 1 / 20); // avoid jumps after a tab switch
    const t = state.clock.elapsedTime;
    const st = s.current;
    st.now = t;
    const rm = luno.reducedMotion;
    if (st.react && t - st.reactAt > REACT_TIME[st.react]) st.react = null;
    if (luno.winkAt !== st.winkSeen) {
      st.winkSeen = luno.winkAt;
      react('wink');
    }
    st.sleep = damp(st.sleep, luno.sleepy && !st.react ? 1 : 0, 2.5, dt);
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
    // Sleepy: slower, lower hover.
    const bob = rm ? 0 : Math.sin(t * (1.5 - st.sleep * 0.7)) * (0.07 - st.sleep * 0.03) - st.sleep * 0.06;
    let ox = 0, oz = 0, scale = 1;
    if (!rm && mood === 'happy' && age < 0.9) {
      // One small orbit loop: a circle in the x/z plane.
      const a = (age / 0.9) * Math.PI * 2;
      ox = Math.sin(a) * 0.22;
      oz = (1 - Math.cos(a)) * 0.18;
      scale = 1 + Math.sin((age / 0.9) * Math.PI) * 0.05;
    }
    if (!rm && mood === 'error' && age < 0.5) ox = Math.sin(age * 55) * 0.05 * (1 - age / 0.5);
    // Boop: a quick squash-and-hop, like a tapped balloon.
    const bt = t - st.boopAt;
    let hop = 0, sx = 1, sy = 1;
    if (!rm && bt < 0.6) {
      const k = Math.exp(-bt * 7) * Math.sin(bt * 26);
      sy = 1 - k * 0.08;
      sx = 1 + k * 0.05;
      hop = Math.sin(Math.min(bt / 0.45, 1) * Math.PI) * 0.12;
    }
    root.current.position.set(ox, bob + hop, oz);
    st.base = damp(st.base, scale, 12, dt);
    root.current.scale.set(st.base * sx, st.base * sy, st.base * sx);

    const lean = mood === 'listening' ? 1 : mood === 'thinking' ? -0.4 : 0;
    // Hovering the glass: Luno looks at the finger instead of the page.
    const gx = st.glass ? (st.glass.u - 0.5) * 2 : st.lookX;
    const gy = st.glass ? (st.glass.v - 0.5) * 2 : st.lookY;
    const shiver = !rm && st.react === 'tickle' ? Math.sin(t * 60) * 0.03 * (1 - (t - st.reactAt) / REACT_TIME.tickle) : 0;
    tilt.current.rotation.y = damp(tilt.current.rotation.y, gx * 0.32, 5, dt) + shiver * 0.3;
    tilt.current.rotation.x = damp(tilt.current.rotation.x, gy * 0.25 + lean * 0.06, 5, dt);
    tilt.current.rotation.z = damp(tilt.current.rotation.z, rm ? 0 : Math.sin(t * 0.7) * 0.03 - st.lookX * 0.05, 4, dt);

    // "Skull": the top shell lifts to show a glowing seam while thinking, breathes when idle,
    // bounces when happy, sinks when sleepy; it trails the head turn a little (secondary motion).
    const liftTarget = mood === 'thinking' ? 0.05 : mood === 'happy' && age < 0.5 ? 0.035 : mood === 'listening' ? 0.012 : 0;
    st.lift = damp(st.lift, rm ? 0 : liftTarget * (1 - st.sleep), mood === 'happy' ? 14 : 6, dt);
    const breathe = rm ? 0 : Math.sin(t * 2.1) * 0.004 * (1 - st.sleep);
    parts.cap.position.y = parts.capY + st.lift + breathe;
    parts.cap.rotation.y = damp(parts.cap.rotation.y, rm ? 0 : -gx * 0.05, 3, dt);
    parts.cap.rotation.z = damp(parts.cap.rotation.z, rm ? 0 : gx * 0.025, 3, dt);
    glow.seam.opacity = Math.min(1, st.lift / 0.03) * (mood === 'thinking' ? 0.65 + 0.35 * Math.sin(t * 6) : 1);
    // Band fins turn like a turbine while thinking.
    parts.band.rotation.y += (mood === 'thinking' && !rm ? 1.6 : 0) * dt;

    // Ring trails the body's vertical motion (it is "held" by the orbit, not glued on).
    const vel = (bob - st.prevBob) / Math.max(dt, 1e-3);
    st.prevBob = bob;
    st.lag = damp(st.lag, rm ? 0 : -vel * 0.35, 4, dt);
    ring.current.rotation.x = st.lag;

    // Ring: spins faster and tilts when thinking, nervous on error.
    const speed = mood === 'thinking' ? 2.4 : mood === 'error' ? 3.2 : mood === 'happy' ? 1.4 : 0.35;
    st.ringSpeed = damp(st.ringSpeed, rm ? 0.15 : speed * (1 - st.sleep * 0.8), 3, dt);
    st.spinBoost = damp(st.spinBoost, 0, 1.6, dt); // flicked blades coast to a stop
    st.ringSpin += (st.ringSpeed + st.spinBoost) * dt;
    st.flash = damp(st.flash, 0, 4, dt);
    st.ringTilt = damp(st.ringTilt, mood === 'thinking' ? 0.32 : mood === 'listening' ? -st.lookX * 0.15 : 0, 4, dt);
    ring.current.rotation.z = st.ringTilt;
    parts.spin.rotation.y = st.ringSpin;
    st.warn = damp(st.warn, mood === 'error' ? 1 : 0, 8, dt);
    lightMats.forEach((m, i) => {
      m.color.copy(MINT).lerp(WARN, st.warn);
      const chase = mood === 'thinking' ? 0.5 + 0.5 * Math.sin(t * 8 - i * 2.1) : 1;
      m.color.multiplyScalar((0.55 + 0.45 * chase + st.flash * 1.5) * (1 - st.sleep * 0.6));
    });
    glow.rail.color.copy(MINT).lerp(WARN, st.warn).multiplyScalar((0.75 + 0.25 * Math.sin(t * 2)) * (1 - st.sleep * 0.6) + st.flash);
    glow.seam.color.copy(glow.rail.color);
    glow.sprites.forEach((sp, i) => {
      sp.material.color.copy(i < 3 ? lightMats[i].color : glow.rail.color);
      sp.material.opacity = 0.35 + st.flash * 0.5;
    });

    // Eyes.
    const base = st.react ? REACT_SHAPES[st.react] : SHAPES[mood];
    const target = base.map((w, i) => w * (1 - st.sleep) + SLEEPY[i] * st.sleep);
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
    const gx = st.glass ? (st.glass.u - 0.5) * 2 : st.lookX;
    const gy = st.glass ? (st.glass.v - 0.5) * 2 : st.lookY;
    const lx = gx * 34 + st.flick * 6;
    const ly = gy * 22;
    const thinkPhase = Math.floor(t * 4) % 3;
    st.ripples = st.ripples.filter((r) => t - r.t0 < 0.9);
    const key = [st.ripples.length ? t.toFixed(3) : '', st.shape.map((w) => w.toFixed(2)).join(), blink.toFixed(2), speaking.toFixed(3), lx.toFixed(1), ly.toFixed(1), thinkPhase, st.warn.toFixed(2)].join('|');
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
    const [dot, wide, arc, x, loading, wink, sleepy] = st.shape;
    const cy = H / 2 + ly;
    for (const side of [-1, 1]) {
      const cx = W / 2 + side * 78 + lx;
      // Wink: left eye becomes a chevron, right eye stays a dot.
      const winkDot = side === 1 ? wink : 0;
      if (dot + wide + winkDot > 0.01) {
        ctx.globalAlpha = Math.min(1, dot + wide + winkDot);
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
      if (side === -1 && wink > 0.01) {
        ctx.globalAlpha = wink;
        ctx.lineWidth = 13;
        ctx.beginPath();
        ctx.moveTo(cx - 16, cy - 20); ctx.lineTo(cx + 16, cy); ctx.lineTo(cx - 16, cy + 20);
        ctx.stroke();
      }
      if (sleepy > 0.01) {
        ctx.globalAlpha = sleepy;
        ctx.lineWidth = 12;
        ctx.beginPath();
        ctx.moveTo(cx - 28, cy + 6); ctx.lineTo(cx + 28, cy + 6);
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
    for (const r of st.ripples) {
      const p = (t - r.t0) / 0.9;
      ctx.globalAlpha = (1 - p) * 0.85;
      ctx.lineWidth = 6 * (1 - p) + 1;
      ctx.beginPath();
      ctx.arc(r.u * W, r.v * H, rm ? 36 : 14 + p * 150, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    eyes.tex.needsUpdate = true;
  }

  return (
    <group ref={root} onPointerDown={onDown} onPointerMove={onMove} onPointerOver={onOver} onPointerOut={onOut}>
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
