'use client';

// Luno from public/luno.glb (built by scripts/blender/luno.py). Node names are the contract:
// Luno_Body, Luno_ShellTop, Luno_Band, Luno_Eyes, Luno_SeamGlow, Luno_ThrusterGlow, Luno_Glow_0..1,
// Luno_Ring > Luno_RingSpin, Luno_Light_0..2.
import { Canvas, useFrame, useLoader, useThree, type ThreeEvent } from '@react-three/fiber';
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as THREE from 'three';
import { luno } from '@/lib/luno';
import { sfx } from '@/lib/sound';
import type { Mood } from '@/lib/flow';

const MINT = new THREE.Color('#93d9bb');
const WARN = new THREE.Color('#ff8a7a');
const LINE = new THREE.Color('#3f9a78'); // darker mint: 1px lines must survive a light background
const { damp, clamp, smoothstep } = THREE.MathUtils;

// Eye shapes: [dot, wide, arc, x, loading, wink, sleepy]
const N_SHAPES = 7;
const shape = (i: number): number[] => Array.from({ length: N_SHAPES }, (_, j) => (j === i ? 1 : 0));
const SHAPES: Record<Mood, number[]> = {
  idle: shape(0),
  speaking: shape(0),
  listening: shape(1),
  thinking: shape(4),
  happy: shape(2),
  error: shape(3),
};
const SLEEPY = shape(6);

// Short reactions that override the mood's eyes.
type React = 'tickle' | 'boop' | 'dizzy' | 'wink' | 'glance';
const REACT_SHAPES: Record<React, number[]> = { tickle: shape(2), boop: shape(1), dizzy: shape(3), wink: shape(5), glance: shape(1) };
const REACT_TIME: Record<React, number> = { tickle: 0.8, boop: 0.6, dizzy: 1.4, wink: 0.9, glance: 0.7 };

function partOf(name: string): 'glass' | 'blade' | 'body' {
  if (/^Luno_(Eyes|Glass|Visor)/.test(name)) return 'glass';
  if (/^Luno_(Blade|Light|Glow_)/.test(name)) return 'blade';
  return 'body';
}

function radialTexture(stops: [number, string][]) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  stops.forEach(([o, col]) => grad.addColorStop(o, col));
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Studio lighting for reflections: bright softbox strips around a dark room (product-shot style). */
function Environment() {
  const { gl, scene } = useThree();
  // Built synchronously, before the model shows, so the first visible frame already has reflections.
  const env = useMemo(() => {
    const room = new THREE.Scene();
    room.background = new THREE.Color('#1e2024');
    const box = (w: number, h: number, pos: [number, number, number], color: string, k: number) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k), side: THREE.DoubleSide }),
      );
      m.position.set(...pos);
      m.lookAt(0, 0, 0);
      room.add(m);
    };
    box(6, 6, [0, 6, 0], '#ffffff', 3); // top
    box(1, 8, [-5, 0.5, 1], '#ffffff', 6); // left strip
    box(1, 8, [5, 0.5, 1], '#ffffff', 6); // right strip
    box(3, 3, [-3, 1.5, 5], '#ffe9d2', 4); // warm key card
    box(10, 2, [0, -4, 0], '#ffffff', 0.6); // floor bounce
    const pm = new THREE.PMREMGenerator(gl);
    const tex = pm.fromScene(room, 0.02, 0.1, 100, { size: 128 }).texture; // small: it only feeds soft reflections
    pm.dispose();
    room.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
    return tex;
  }, [gl]);
  useLayoutEffect(() => {
    scene.environment = env;
    scene.environmentIntensity = 1;
    return () => {
      scene.environment = null;
      env.dispose();
    };
  }, [scene, env]);
  return null;
}

/** Faint connected-dot network behind Luno: draws in from the centre, breathes, and carries pulses. */
function Constellation() {
  const { geo, mat, points } = useMemo(() => {
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const bands = [1.25, 1.75, 2.25];
    const nodes: { p: THREE.Vector3; band: number }[] = [];
    bands.forEach((r, b) => {
      const n = 10 + b * 3;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + rand() * 0.4;
        const rr = r * (0.9 + rand() * 0.2);
        nodes.push({ p: new THREE.Vector3(Math.cos(a) * rr * 1.25, Math.sin(a) * rr * 0.85, -1.4 - rand() * 0.3), band: b });
      }
    });
    const key = new Set<string>();
    const edges: [number, number][] = [];
    const add = (i: number, j: number) => {
      const k = i < j ? `${i}-${j}` : `${j}-${i}`;
      if (i !== j && !key.has(k)) {
        key.add(k);
        edges.push([i, j]);
      }
    };
    nodes.forEach((n, i) => {
      const near = nodes
        .map((m, j) => ({ j, d: n.p.distanceTo(m.p), same: m.band === n.band }))
        .filter((x) => x.j !== i)
        .sort((a, b) => a.d - b.d);
      near.filter((x) => x.same).slice(0, 2).forEach((x) => add(i, x.j));
      const other = near.find((x) => !x.same);
      if (other && rand() < 0.6) add(i, other.j);
    });
    const maxR = 2.6;
    const pos: number[] = [], along: number[] = [], start: number[] = [], phase: number[] = [];
    for (const [i, j] of edges) {
      let [a, b] = [nodes[i].p, nodes[j].p];
      if (a.length() > b.length()) [a, b] = [b, a]; // lines grow outward, like an echo
      const s = (a.length() / maxR) * 0.8;
      pos.push(a.x, a.y, a.z, b.x, b.y, b.z);
      along.push(0, 1);
      start.push(s, s);
      phase.push(a.length() / maxR, b.length() / maxR);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('aAlong', new THREE.Float32BufferAttribute(along, 1));
    geo.setAttribute('aStart', new THREE.Float32BufferAttribute(start, 1));
    geo.setAttribute('aPhase', new THREE.Float32BufferAttribute(phase, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uDraw: { value: 0 }, uTime: { value: 0 }, uWave: { value: -1 }, uColor: { value: LINE } },
      vertexShader: `
        attribute float aAlong; attribute float aStart; attribute float aPhase;
        varying float vAlong; varying float vStart; varying float vPhase; varying float vR;
        void main() {
          vAlong = aAlong; vStart = aStart; vPhase = aPhase; vR = length(position.xy);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform float uDraw; uniform float uTime; uniform float uWave; uniform vec3 uColor;
        varying float vAlong; varying float vStart; varying float vPhase; varying float vR;
        void main() {
          float grow = clamp((uDraw - vStart) / 0.2, 0.0, 1.0);
          if (vAlong > grow) discard;
          float a = 0.16 * (0.85 + 0.15 * sin(uTime * 1.5));
          a += 0.35 * exp(-pow((vPhase - fract(uTime * 0.08)) * 14.0, 2.0));
          if (uWave >= 0.0) a += 0.55 * exp(-pow((vPhase - uWave) * 10.0, 2.0));
          a *= smoothstep(3.0, 2.0, vR);
          gl_FragColor = vec4(uColor, a);
        }`,
    });
    const pgeo = new THREE.BufferGeometry().setFromPoints(nodes.map((n) => n.p));
    const points = new THREE.Points(pgeo, new THREE.PointsMaterial({ color: LINE, size: 3, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false }));
    return { geo, mat, points };
  }, []);
  useEffect(() => () => {
    geo.dispose();
    mat.dispose();
    points.geometry.dispose();
    (points.material as THREE.Material).dispose();
  }, [geo, mat, points]);

  const lines = useRef<THREE.LineSegments>(null!);
  const waveSeen = useRef(0);
  const waveAt = useRef(-10);
  useFrame((state, dt) => {
    const t = state.clock.elapsedTime;
    const it = luno.introAt ? (performance.now() - luno.introAt) / 1000 : 0;
    const draw = luno.reducedMotion ? 1 : clamp((it - 0.3) / 1.2, 0, 1);
    mat.uniforms.uDraw.value = 1 - Math.pow(1 - draw, 3); // ease-out
    mat.uniforms.uTime.value = luno.reducedMotion ? 0 : t;
    if (luno.waveAt !== waveSeen.current) {
      waveSeen.current = luno.waveAt;
      waveAt.current = t;
    }
    const w = (t - waveAt.current) / 1.4;
    mat.uniforms.uWave.value = !luno.reducedMotion && w < 1.2 ? w : -1;
    (points.material as THREE.PointsMaterial).opacity = 0.35 * mat.uniforms.uDraw.value;
    // A hint of parallax with the gaze.
    lines.current.parent!.rotation.y = damp(lines.current.parent!.rotation.y, luno.look.x * 0.04, 3, dt);
  });
  return (
    <group rotation={[-0.19, 0, 0]}>
      <lineSegments ref={lines} geometry={geo} material={mat} />
      <primitive object={points} />
    </group>
  );
}

function Robot({ onReady }: { onReady: () => void }) {
  const root = useRef<THREE.Group>(null!);
  const tilt = useRef<THREE.Group>(null!);
  const ring = useRef<THREE.Group>(null!);
  const shadow = useRef<THREE.Mesh>(null!);
  const pool = useRef<THREE.Mesh>(null!);
  const gltf = useLoader(GLTFLoader, '/luno.glb');

  // Eyes are drawn on a small canvas; redrawn at most 30 times a second and only when something changed.
  const eyes = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 256;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.flipY = false; // glTF UV convention
    return { canvas, ctx: canvas.getContext('2d')!, tex, last: '', at: -1 };
  }, []);

  const mats = useMemo(() => {
    const basic = () => new THREE.MeshBasicMaterial({ color: MINT.clone(), toneMapped: false });
    return {
      lights: [basic(), basic(), basic()],
      rail: basic(),
      seam: new THREE.MeshBasicMaterial({ color: MINT.clone(), toneMapped: false, transparent: true }),
      eyes: new THREE.MeshBasicMaterial({ map: eyes.tex, transparent: true, toneMapped: false, blending: THREE.AdditiveBlending, depthWrite: false }),
      halo: radialTexture([[0, 'rgba(255,255,255,1)'], [0.25, 'rgba(255,255,255,0.45)'], [1, 'rgba(255,255,255,0)']]),
      shadowTex: radialTexture([[0, 'rgba(0,0,0,0.55)'], [0.5, 'rgba(0,0,0,0.18)'], [1, 'rgba(0,0,0,0)']]),
      poolTex: radialTexture([[0, 'rgba(147,217,187,0.9)'], [0.45, 'rgba(147,217,187,0.25)'], [1, 'rgba(147,217,187,0)']]),
      // Downward thruster beam: brightest at the nozzle, fading with distance and at grazing angles.
      beam: new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: { uColor: { value: MINT.clone() }, uPower: { value: 1 } },
        vertexShader: `
          varying float vY; varying float vFacing;
          void main() {
            vY = uv.y;
            vec3 n = normalize(normalMatrix * normal);
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vFacing = abs(dot(n, normalize(-mv.xyz)));
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: `
          uniform vec3 uColor; uniform float uPower;
          varying float vY; varying float vFacing;
          void main() { gl_FragColor = vec4(uColor * 1.4, pow(vY, 2.2) * pow(vFacing, 1.5) * 0.32 * uPower); }`,
      }),
      sprites: [] as THREE.Sprite[],
    };
  }, [eyes]);
  useEffect(() => () => {
    eyes.tex.dispose();
    [...mats.lights, mats.rail, mats.seam, mats.eyes, mats.beam].forEach((m) => m.dispose());
    [mats.halo, mats.shadowTex, mats.poolTex].forEach((t) => t.dispose());
    mats.sprites.forEach((sp) => sp.material.dispose());
  }, [eyes, mats]);

  const parts = useMemo(() => {
    const node = (n: string) => {
      const o = gltf.scene.getObjectByName(n);
      if (!o) throw new Error(`luno.glb is missing node ${n}`);
      return o;
    };
    (node('Luno_Eyes') as THREE.Mesh).material = mats.eyes;
    // Old halos (from a previous mount of the cached GLB scene) point at disposed materials: replace them.
    gltf.scene.traverse((o) => o instanceof THREE.Sprite && o.removeFromParent());
    const addHalo = (o: THREE.Object3D, size: number) => {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: mats.halo, color: MINT.clone(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.6, toneMapped: false,
      }));
      const mesh = o as THREE.Mesh;
      mesh.geometry.computeBoundingBox();
      mesh.geometry.boundingBox!.getCenter(sp.position);
      sp.scale.setScalar(size);
      sp.raycast = () => {}; // halos must not swallow taps
      o.add(sp);
      mats.sprites.push(sp);
    };
    mats.lights.forEach((m, i) => {
      const l = node(`Luno_Light_${i}`) as THREE.Mesh;
      l.material = m;
      addHalo(l, 0.32);
    });
    for (const n of ['Luno_Glow_0', 'Luno_Glow_1', 'Luno_ThrusterGlow']) (node(n) as THREE.Mesh).material = mats.rail;
    addHalo(node('Luno_ThrusterGlow'), 0.7);
    (node('Luno_SeamGlow') as THREE.Mesh).material = mats.seam;
    const cap = node('Luno_ShellTop');
    return { body: node('Luno_Body'), ring: node('Luno_Ring'), spin: node('Luno_RingSpin'), cap, capY: cap.position.y, band: node('Luno_Band') };
  }, [gltf, mats]);

  // Compile every shader off the main thread (KHR_parallel_shader_compile where available) while the
  // render loop is paused, then start rendering and fade the poster out. Avoids one long blocking frame.
  const { gl, scene, camera, setFrameloop } = useThree();
  useEffect(() => {
    let alive = true;
    let id = 0;
    gl.compileAsync(scene, camera)
      .catch(() => {})
      .then(() => {
        if (!alive) return;
        setFrameloop('always');
        id = requestAnimationFrame(() => requestAnimationFrame(onReady));
      });
    return () => {
      alive = false;
      cancelAnimationFrame(id);
    };
  }, [gl, scene, camera, setFrameloop, onReady]);

  const s = useRef({
    mood: 'idle' as Mood,
    since: 0,
    shape: shape(0),
    want: shape(0),
    winkSeen: 0,
    glanceSeen: 0,
    introSeen: 0,
    lift: 0,
    sleep: 0,
    think: 0,
    phase: 0,
    prevY: 0,
    lag: 0,
    nextBlink: 2.5,
    blinkStart: -1,
    swapped: true,
    lookX: 0,
    lookY: 0,
    ringSpin: 0,
    ringSpeed: 0.35,
    ringTilt: 0,
    bandSpeed: 0,
    warn: 0,
    keys: 0,
    flick: 0,
    react: null as React | null,
    reactAt: -10,
    hopY: 0, hopV: 0, sq: 0, sqV: 0,
    spinBoost: 0,
    flash: 0,
    ripples: [] as { u: number; v: number; t0: number }[],
    pokes: [] as number[],
    now: 0,
    base: 1,
    pos: new THREE.Vector3(),
  });

  function react(kind: React) {
    const st = s.current;
    st.react = kind;
    st.reactAt = st.now;
  }

  // Five pokes within three seconds: Luno gets dizzy and says so.
  function poke() {
    const st = s.current;
    st.pokes = st.pokes.filter((p) => st.now - p < 3);
    st.pokes.push(st.now);
    if (st.pokes.length < 5) return false;
    st.pokes.length = 0;
    react('dizzy');
    if (!luno.reducedMotion) st.spinBoost = 12;
    luno.onTickled?.();
    return true;
  }

  function onDown(e: ThreeEvent<PointerEvent>) {
    e.stopPropagation();
    const st = s.current;
    const rm = luno.reducedMotion;
    if (poke()) return sfx.bonk();
    const part = partOf(e.object.name);
    if (part === 'glass') {
      if (e.uv && e.object.name === 'Luno_Eyes') st.ripples.push({ u: e.uv.x, v: e.uv.y, t0: st.now }); // echo ripple
      react('tickle');
      sfx.tink();
    } else if (part === 'blade') {
      if (!rm) st.spinBoost = 9;
      st.flash = 1;
      sfx.whoosh();
    } else {
      if (!rm) {
        st.hopV += 1.3; // spring impulses: re-taps add up instead of restarting
        st.sqV -= 2.6;
      }
      react('boop');
      sfx.boop();
    }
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
    if (luno.glanceAt !== st.glanceSeen) {
      st.glanceSeen = luno.glanceAt;
      react('glance');
    }
    st.sleep = damp(st.sleep, luno.sleepy && !st.react ? 1 : 0, 2.5, dt);
    if (luno.mood !== st.mood) {
      st.mood = luno.mood;
      st.since = t;
    }
    const age = t - st.since;
    const mood = st.mood;
    st.think = damp(st.think, mood === 'thinking' ? 1 : 0, 5, dt);

    // Entrance (timed from the CSS rise): a wake-up blink, then eye contact with the visitor.
    const it = luno.introAt ? (performance.now() - luno.introAt) / 1000 : -1;
    if (luno.introAt !== st.introSeen && it > 0.15) {
      st.introSeen = luno.introAt;
      st.blinkStart = t;
      st.swapped = true;
    }
    const intro = !rm && it >= 0 && it < 1.5;
    const lookTX = intro ? (it < 0.45 ? -0.35 : 0) : luno.look.x;
    const lookTY = intro ? (it < 0.45 ? 0.3 : 0) : luno.look.y;
    if (intro && it > 0.45 && it < 1.0 && !st.react) react('glance');

    st.lookX = damp(st.lookX, lookTX, intro ? 9 : 6, dt);
    st.lookY = damp(st.lookY, lookTY, intro ? 9 : 6, dt);
    if (luno.keystrokes !== st.keys) {
      st.keys = luno.keystrokes;
      st.flick = 1;
    }
    st.flick = damp(st.flick, 0, 10, dt);

    // Hover: a running phase so the sleepy slow-down never jumps the wave.
    st.phase += dt * (1.5 - st.sleep * 0.7);
    const bob = rm ? 0 : Math.sin(st.phase) * (0.07 - st.sleep * 0.03) - st.sleep * 0.06;
    let ox = 0, oz = 0, scale = 1;
    if (!rm && mood === 'happy' && age < 0.9) {
      // One small orbit loop, eased in and out.
      const u = smoothstep(age / 0.9, 0, 1);
      const a = u * Math.PI * 2;
      ox = Math.sin(a) * 0.22;
      oz = (1 - Math.cos(a)) * 0.18;
      scale = 1 + Math.sin(u * Math.PI) * 0.05;
    }
    if (!rm && mood === 'error' && age < 0.5) ox = Math.sin(age * 55) * 0.05 * (1 - age / 0.5);
    // Boop springs: hop and squash.
    st.hopV += (-60 * st.hopY - 8 * st.hopV) * dt;
    st.hopY += st.hopV * dt;
    st.sqV += (-300 * st.sq - 18 * st.sqV) * dt;
    st.sq += st.sqV * dt;
    const y = bob + Math.max(0, st.hopY);
    st.pos.set(damp(st.pos.x, ox, 14, dt), y, damp(st.pos.z, oz, 14, dt));
    root.current.position.copy(st.pos);
    st.base = damp(st.base, scale, 12, dt);
    const sy = 1 + st.sq * 0.08, sx = 1 - st.sq * 0.05;
    root.current.scale.set(st.base * sx, st.base * sy, st.base * sx);

    // Shadow and thruster pool on the "floor" react to height.
    const h = clamp(1 - y * 2, 0.4, 1.4);
    (shadow.current.material as THREE.MeshBasicMaterial).opacity = 0.45 * h * (1 - st.sleep * 0.3);
    shadow.current.scale.setScalar(2.4 * (1.2 - h * 0.2));
    (pool.current.material as THREE.MeshBasicMaterial).opacity = 0.35 * h * (1 - st.sleep * 0.6);

    const lean = mood === 'listening' ? 1 : mood === 'thinking' ? -0.4 : 0;
    tilt.current.rotation.y = damp(tilt.current.rotation.y, st.lookX * 0.32, 5, dt);
    tilt.current.rotation.x = damp(tilt.current.rotation.x, st.lookY * 0.25 + lean * 0.06, 5, dt);
    const shiver = !rm && st.react === 'tickle' ? Math.sin(t * 60) * 0.03 * (1 - (t - st.reactAt) / REACT_TIME.tickle) : 0;
    tilt.current.rotation.z = damp(tilt.current.rotation.z, rm ? 0 : Math.sin(t * 0.7) * 0.03 - st.lookX * 0.05, 4, dt);
    parts.body.rotation.y = shiver * 0.3; // applied on the child so it doesn't feed back into the damping

    // "Skull": lifts to show a glowing seam while thinking, breathes, bounces when happy, trails head turns.
    const liftTarget = 0.05 * st.think + (mood === 'happy' && age < 0.5 ? 0.035 : 0) + (mood === 'listening' ? 0.012 : 0);
    st.lift = damp(st.lift, rm ? 0 : liftTarget * (1 - st.sleep), mood === 'happy' ? 14 : 6, dt);
    const breathe = rm ? 0 : Math.sin(t * 2.1) * 0.004 * (1 - st.sleep);
    parts.cap.position.y = parts.capY + st.lift + breathe;
    parts.cap.rotation.y = damp(parts.cap.rotation.y, rm ? 0 : -st.lookX * 0.05, 3, dt);
    parts.cap.rotation.z = damp(parts.cap.rotation.z, rm ? 0 : st.lookX * 0.025, 3, dt);
    const pulse = rm ? 1 : 1 - st.think * (0.35 - 0.35 * Math.sin(t * 6));
    mats.seam.opacity = Math.min(1, st.lift / 0.03) * pulse;
    // Band fins turn like a turbine while thinking, and coast down after.
    st.bandSpeed = damp(st.bandSpeed, rm ? 0 : 1.6 * st.think, 3, dt);
    parts.band.rotation.y += st.bandSpeed * dt;

    // Ring trails the vertical motion (held by the orbit, not glued on).
    const vel = (y - st.prevY) / Math.max(dt, 1e-3);
    st.prevY = y;
    st.lag = damp(st.lag, rm ? 0 : -vel * 0.35, 4, dt);
    ring.current.rotation.x = st.lag;

    const speed = 0.35 + 2.05 * st.think + (mood === 'error' ? 2.85 : mood === 'happy' ? 1.05 : 0);
    st.ringSpeed = damp(st.ringSpeed, rm ? 0.15 : speed * (1 - st.sleep * 0.8), 3, dt);
    st.spinBoost = damp(st.spinBoost, 0, 1.6, dt); // flicked blades coast to a stop
    st.ringSpin += (st.ringSpeed + st.spinBoost) * dt;
    st.flash = damp(st.flash, 0, 4, dt);
    st.ringTilt = damp(st.ringTilt, 0.32 * st.think + (mood === 'listening' ? -st.lookX * 0.15 : 0), 4, dt);
    ring.current.rotation.z = st.ringTilt;
    parts.spin.rotation.y = st.ringSpin;

    // Lights: mint, warm red on error, a chase while thinking, dim when sleepy.
    st.warn = damp(st.warn, mood === 'error' ? 1 : 0, 8, dt);
    const dim = 1 - st.sleep * 0.6;
    for (let i = 0; i < 3; i++) {
      const chase = rm ? 1 : 1 - st.think * (0.5 - 0.5 * Math.sin(t * 8 - i * 2.1));
      mats.lights[i].color.copy(MINT).lerp(WARN, st.warn).multiplyScalar((0.55 + 0.45 * chase + st.flash * 1.5) * dim);
    }
    mats.rail.color.copy(MINT).lerp(WARN, st.warn).multiplyScalar((rm ? 0.9 : 0.75 + 0.25 * Math.sin(t * 2)) * dim + st.flash);
    mats.seam.color.copy(mats.rail.color);
    for (let i = 0; i < mats.sprites.length; i++) {
      const sp = mats.sprites[i];
      sp.material.color.copy(i < 3 ? mats.lights[i].color : mats.rail.color);
      sp.material.opacity = 0.35 + st.flash * 0.5;
    }
    mats.beam.uniforms.uPower.value = dim * (1 + st.flash * 0.6);

    // Eyes: a change of expression happens behind a blink instead of a cross-fade.
    const want = st.react ? REACT_SHAPES[st.react] : SHAPES[mood];
    for (let i = 0; i < N_SHAPES; i++) st.want[i] = want[i] * (1 - st.sleep) + SLEEPY[i] * st.sleep;
    let changed = false;
    for (let i = 0; i < N_SHAPES; i++) if (Math.abs(st.want[i] - st.shape[i]) > 0.02) changed = true;
    const sinceBlink = (t - st.blinkStart) / 0.16;
    if (changed && sinceBlink >= 1) {
      if (rm || st.sleep > 0.02) for (let i = 0; i < N_SHAPES; i++) st.shape[i] = st.want[i]; // sleepy fades smoothly
      else {
        st.blinkStart = t;
        st.swapped = false;
      }
    }
    const b = (t - st.blinkStart) / 0.16;
    if (!st.swapped && b >= 0.5) {
      for (let i = 0; i < N_SHAPES; i++) st.shape[i] = st.want[i];
      st.swapped = true;
    }
    if (t > st.nextBlink) {
      if (b >= 1) st.blinkStart = t;
      st.nextBlink = t + 3 + Math.random() * 3;
    }
    const blink = rm || b >= 1 ? 1 : Math.max(0.08, Math.abs(b * 2 - 1));
    drawEyes(st, t, rm, blink);
  });

  function drawEyes(st: typeof s.current, t: number, rm: boolean, blink: number) {
    if (st.ripples.length && t - st.ripples[0].t0 >= 0.9) st.ripples = st.ripples.filter((r) => t - r.t0 < 0.9);
    if (t - eyes.at < 1 / 30 && blink === 1 && !st.ripples.length) return;
    const speaking = st.mood === 'speaking' && !rm ? 1 + Math.sin(t * 14) * 0.06 : 1;
    const lx = st.lookX * 34 + st.flick * 6;
    const ly = st.lookY * 22;
    const thinkPhase = Math.floor(t * 4) % 3;
    const key = `${st.ripples.length ? t.toFixed(2) : ''}|${st.shape.join()}|${blink.toFixed(2)}|${speaking.toFixed(2)}|${lx.toFixed(0)}|${ly.toFixed(0)}|${thinkPhase}|${st.warn.toFixed(2)}`;
    if (key === eyes.last) return;
    eyes.last = key;
    eyes.at = t;

    const { ctx, canvas } = eyes;
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    const col = `rgb(${Math.round(147 + 108 * st.warn)},${Math.round(217 - 79 * st.warn)},${Math.round(187 - 65 * st.warn)})`;
    ctx.fillStyle = col;
    ctx.strokeStyle = col;
    ctx.shadowColor = col;
    ctx.shadowBlur = 24;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const [dot, wide, arc, x, loading, wink, sleepy] = st.shape;
    const cy = H / 2 + ly;
    for (const side of [-1, 1]) {
      const cx = W / 2 + side * 78 + lx;
      const winkDot = side === 1 ? wink : 0; // wink: left eye is a chevron, right eye stays a dot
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
        ctx.moveTo(cx - 16, cy - 20);
        ctx.lineTo(cx + 16, cy);
        ctx.lineTo(cx - 16, cy + 20);
        ctx.stroke();
      }
      if (sleepy > 0.01) {
        ctx.globalAlpha = sleepy;
        ctx.lineWidth = 12;
        ctx.beginPath();
        ctx.moveTo(cx - 28, cy + 6);
        ctx.lineTo(cx + 28, cy + 6);
        ctx.stroke();
      }
      if (x > 0.01) {
        ctx.globalAlpha = x;
        ctx.lineWidth = 13;
        ctx.beginPath();
        ctx.moveTo(cx - 20, cy - 20);
        ctx.lineTo(cx + 20, cy + 20);
        ctx.moveTo(cx + 20, cy - 20);
        ctx.lineTo(cx - 20, cy + 20);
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
    <>
      <group
        ref={root}
        onPointerDown={onDown}
        onPointerOver={(e) => {
          e.stopPropagation();
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => (document.body.style.cursor = '')}
      >
        <group ref={tilt}>
          <primitive object={parts.body} />
        </group>
        <group ref={ring}>
          <primitive object={parts.ring} />
        </group>
        {/* Thruster: a soft beam downward (the floor pool below sells the light). */}
        <mesh position={[0, -1.45, 0]} material={mats.beam} raycast={() => {}}>
          <cylinderGeometry args={[0.55, 0.15, 0.9, 32, 1, true]} />
        </mesh>
      </group>
      <mesh ref={shadow} position={[0, -1.9, 0]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => {}}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial map={mats.shadowTex} transparent depthWrite={false} />
      </mesh>
      <mesh ref={pool} position={[0, -1.89, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={1.6} raycast={() => {}}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial map={mats.poolTex} transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </mesh>
    </>
  );
}

export default function LunoScene({ onReady }: { onReady: () => void }) {
  return (
    <Canvas
      frameloop="never"
      dpr={[1, 1.5]}
      camera={{ position: [0, 1.1, 6.7], fov: 30 }}
      gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
      onCreated={({ gl, camera }) => {
        gl.toneMapping = THREE.NeutralToneMapping;
        camera.lookAt(0, -0.2, 0);
      }}
    >
      <Environment />
      <directionalLight position={[2.5, 4, 3.5]} intensity={1.4} color="#fff4e8" />
      <directionalLight position={[-3, 2, -4]} intensity={1.6} />
      <Constellation />
      <Suspense fallback={null}>
        <Robot onReady={onReady} />
      </Suspense>
    </Canvas>
  );
}
