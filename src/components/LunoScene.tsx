'use client';

// Luno from public/luno.glb (built by scripts/blender/luno.py). Node names are the contract:
// Luno_Body, Luno_ShellTop, Luno_Band, Luno_Eyes, Luno_SeamGlow, Luno_ThrusterGlow, Luno_Glow_0..1,
// Luno_Ring > Luno_RingSpin, Luno_Light_0..2.
import { Canvas, useFrame, useLoader, useThree, type ThreeEvent } from '@react-three/fiber';
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import * as THREE from 'three';
import { luno } from '@/lib/luno';
import { sfx } from '@/lib/sound';
import type { Mood } from '@/lib/flow';

const MINT = new THREE.Color('#93d9bb');
const WARN = new THREE.Color('#ff8a7a');
const { damp, clamp, smoothstep } = THREE.MathUtils;
const ease = (x: number) => 1 - Math.pow(1 - clamp(x, 0, 1), 3);
const easeInOut = (x: number) => smoothstep(x, 0, 1);
// Pose held while the canvas fades in over the poster (matches the .luno-canvas/.luno-poster CSS timings).
const HOLD = 0.4;
const SIDES = [-1, 1];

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
    room.background = new THREE.Color('#6f747b');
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

type Props = { onReady: () => void; active: boolean; floor: RefObject<HTMLDivElement | null> };

function Robot({ onReady, active, floor }: Props) {
  const root = useRef<THREE.Group>(null!);
  const tilt = useRef<THREE.Group>(null!);
  const ring = useRef<THREE.Group>(null!);
  const gltf = useLoader(GLTFLoader, '/luno.glb', (l) => l.setMeshoptDecoder(MeshoptDecoder));

  // Eyes are drawn on a small canvas; redrawn at most 30 times a second and only when something changed.
  const eyes = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 256;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.flipY = false; // glTF UV convention
    return { canvas, ctx: canvas.getContext('2d')!, tex, key: new Float32Array(N_SHAPES + 6), cur: new Float32Array(N_SHAPES + 6), at: -1 };
  }, []);

  const mats = useMemo(() => {
    const basic = () => new THREE.MeshBasicMaterial({ color: MINT.clone(), toneMapped: false });
    return {
      lights: [basic(), basic(), basic()],
      rail: basic(),
      seam: new THREE.MeshBasicMaterial({ color: MINT.clone(), toneMapped: false, transparent: true }),
      // Normal (not additive) blending: over a bright glass reflection an additive eye washed out to white.
      eyes: new THREE.MeshBasicMaterial({ map: eyes.tex, transparent: true, toneMapped: false, depthWrite: false }),
      halo: radialTexture([[0, 'rgba(255,255,255,1)'], [0.25, 'rgba(255,255,255,0.45)'], [1, 'rgba(255,255,255,0)']]),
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
    mats.halo.dispose();
    mats.sprites.forEach((sp) => sp.material.dispose());
  }, [eyes, mats]);

  const parts = useMemo(() => {
    gltf.scene.traverse((o) => {
      // Upgrade shell materials to physical once, so iridescence is available.
      if (o instanceof THREE.Mesh && /^Luno_Shell/.test(o.name) && !(o.material instanceof THREE.MeshPhysicalMaterial)) {
        const old = o.material as THREE.MeshStandardMaterial;
        o.material = new THREE.MeshPhysicalMaterial({ vertexColors: old.vertexColors });
        old.dispose();
      }
    });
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
      sp.scale.setScalar(size / o.scale.x); // meshopt quantization scales mesh nodes; keep the halo size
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
    // Pearl-white shell: clearcoat plus a faint thin-film shimmer that shifts with the viewing angle.
    for (const n of ['Luno_ShellTop', 'Luno_ShellBottom']) {
      const m = (node(n) as THREE.Mesh).material as THREE.MeshPhysicalMaterial;
      // Clearcoat 0.5 (not 1): at grazing angles a full coat mirrored the dark studio room as a speckled
      // dark outline along the crown.
      Object.assign(m, { roughness: 0.3, clearcoat: 0.5, clearcoatRoughness: 0.2, iridescence: 0.45, iridescenceIOR: 1.35 });
      m.iridescenceThicknessMinimum = 120;
      m.iridescenceThicknessMaximum = 420;
      m.color.set('#f4f3f0');
      m.needsUpdate = true;
    }
    // Softer reflections on the glass so the studio strips don't wash out an eye.
    const glass = (node('Luno_Glass') as THREE.Mesh).material as THREE.MeshStandardMaterial;
    glass.envMapIntensity = 0.45;
    // The visor behind the glass mirrored the warm key card as a bright strip right over the left eye.
    const visor = gltf.scene.getObjectByName('Luno_Visor') as THREE.Mesh | undefined;
    if (visor) (visor.material as THREE.MeshStandardMaterial).envMapIntensity = 0; // the glass in front keeps the gloss
    const cap = node('Luno_ShellTop');
    // The status pip is a sibling in the GLB (meshopt quantization); ride on the cap so it lifts and turns with it.
    const pip = gltf.scene.getObjectByName('Luno_Pip') as THREE.Mesh | undefined;
    if (pip) {
      if (pip.parent !== cap) cap.attach(pip);
      pip.material = mats.rail;
    }
    return { body: node('Luno_Body'), ring: node('Luno_Ring'), spin: node('Luno_RingSpin'), cap, capY: cap.position.y, band: node('Luno_Band') };
  }, [gltf, mats]);

  // Compile every shader off the main thread (KHR_parallel_shader_compile where available) while the
  // render loop is paused, then start rendering and fade the poster out. Avoids one long blocking frame.
  const { gl, scene, camera, setFrameloop, invalidate } = useThree();
  const live = useRef({ active, started: false });
  live.current.active = active;
  useEffect(() => {
    let alive = true;
    let id = 0, id2 = 0;
    const start = () => {
      if (!alive) return;
      alive = false;
      live.current.started = true;
      invalidate(); // first frame even if the loop below stays on demand (off-screen, reduced motion)
      // rAF never fires in a hidden tab, so a page loaded in the background reveals (and starts the
      // entrance) only once it is actually visible.
      id = requestAnimationFrame(() => {
        id2 = requestAnimationFrame(() => {
          luno.introAt = performance.now();
          onReady();
        });
      });
    };
    gl.compileAsync(scene, camera).catch(() => {}).then(start);
    const fallback = setTimeout(start, 1200); // never wait longer than this
    const cleanup = () => clearTimeout(fallback);
    return () => {
      alive = false;
      cleanup();
      cancelAnimationFrame(id);
      cancelAnimationFrame(id2);
    };
  }, [gl, scene, camera, setFrameloop, invalidate, onReady]);

  // Full loop only when Luno is on screen and moving. Off-screen: nothing renders. Reduced motion or
  // paused: render on demand, when something Luno reacts to changes (useFrame keeps it going while
  // that change settles). setFrameloop restarts R3F's clock, which is why time below is our own.
  useEffect(() => {
    let id = 0, mode = '';
    const seen = { mood: '', x: 0, y: 0, keys: 0, wink: 0, glance: 0, sleepy: false, intro: 0 };
    const tick = () => {
      id = requestAnimationFrame(tick);
      if (!live.current.started) return;
      const want = live.current.active && !luno.reducedMotion ? 'always' : 'demand';
      if (want !== mode) {
        mode = want;
        setFrameloop(want);
        invalidate();
      }
      if (want === 'always' || !live.current.active) return;
      if (seen.mood !== luno.mood || seen.x !== luno.look.x || seen.y !== luno.look.y || seen.keys !== luno.keystrokes ||
          seen.wink !== luno.winkAt || seen.glance !== luno.glanceAt || seen.sleepy !== luno.sleepy || seen.intro !== luno.introAt) {
        Object.assign(seen, { mood: luno.mood, x: luno.look.x, y: luno.look.y, keys: luno.keystrokes, wink: luno.winkAt, glance: luno.glanceAt, sleepy: luno.sleepy, intro: luno.introAt });
        invalidate();
      }
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [setFrameloop, invalidate]);

  const s = useRef({
    mood: 'idle' as Mood,
    since: 0,
    shape: shape(0),
    want: shape(0),
    winkSeen: 0,
    glanceSeen: 0,
    introSeen: 0,
    introT: -1e9,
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
    ringSpeed: luno.reducedMotion ? 0 : 0.35,
    amp: luno.reducedMotion ? 0 : 1,
    idle: false,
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
    floorK: 1,
    floorO: 0.75,
    base: 1,
    pos: new THREE.Vector3(),
  });

  function react(kind: React) {
    const st = s.current;
    st.react = kind;
    st.reactAt = st.now;
    invalidate();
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
      invalidate();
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

  useFrame((_, raw) => {
    const st = s.current;
    // Real time (so a slow device isn't slow motion), capped only so a resume can't leap ahead. After an
    // on-demand idle the gap isn't elapsed time: a tap's reaction must start from now, not lose the gap.
    const dt = st.idle ? 1 / 60 : Math.min(raw, 0.25);
    st.idle = false;
    const sdt = Math.min(dt, 1 / 20); // springs are explicit Euler: keep their step small
    // Our own clock: advances only while rendering, so a pause never jumps any wave or timer.
    const t = (st.now += dt);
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

    // Entrance, from the moment the 3D appears: eyes closed, a small dip, rise with overshoot while the
    // blades spin up, eyes open, a glance down and aside, then eye contact with the visitor, settle.
    // Intro time runs on frames, not wall time, so a pause (hidden tab, scrolled away) can't skip it.
    if (luno.introAt !== st.introSeen) {
      st.introSeen = luno.introAt;
      st.introT = -HOLD;
    }
    if (st.introT < 0 && st.introT + dt >= 0 && !rm) st.spinBoost = 7;
    const it = (st.introT += dt);
    const pre = !rm && it < 0; // still matching the poster: rest pose, no hover
    const intro = !rm && it >= 0 && it < 1.6;
    let introY = 0, introS = 1;
    if (intro) {
      if (it < 0.25) {
        introY = -0.12 * ease(it / 0.25);
        introS = 1 - 0.03 * ease(it / 0.25);
      } else if (it < 0.8) {
        const u = ease((it - 0.25) / 0.55);
        introY = -0.12 + 0.24 * u;
        introS = 0.97 + 0.03 * u;
      } else introY = 0.12 * (1 - easeInOut((it - 0.8) / 0.5));
      if (it > 0.75 && it < 1.25 && !st.react) react('glance');
    }
    const lookTX = intro ? (it < 0.75 ? -0.3 : 0) : luno.look.x;
    const lookTY = intro ? (it < 0.75 ? 0.2 : 0) : luno.look.y;

    st.lookX = damp(st.lookX, lookTX, intro ? 9 : 6, dt);
    st.lookY = damp(st.lookY, lookTY, intro ? 9 : 6, dt);
    if (luno.keystrokes !== st.keys) {
      st.keys = luno.keystrokes;
      st.flick = 1;
    }
    st.flick = damp(st.flick, 0, 10, dt);

    // Hover: a running phase so the sleepy slow-down never jumps the wave.
    if (!pre) st.phase += dt * (1.5 - st.sleep * 0.7);
    st.amp = damp(st.amp, rm ? 0 : 1, 4, dt); // pausing settles the hover instead of snapping it
    const bob = st.amp * (Math.sin(st.phase) * (0.07 - st.sleep * 0.03) - st.sleep * 0.06);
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
    st.hopV += (-60 * st.hopY - 8 * st.hopV) * sdt;
    st.hopY += st.hopV * sdt;
    st.sqV += (-300 * st.sq - 18 * st.sqV) * sdt;
    st.sq += st.sqV * sdt;
    const y = bob + Math.max(0, st.hopY) + introY;
    st.pos.set(damp(st.pos.x, ox, 14, dt), y, damp(st.pos.z, oz, 14, dt));
    root.current.position.copy(st.pos);
    st.base = damp(st.base, scale * introS, 12, dt);
    const sy = 1 + st.sq * 0.08, sx = 1 - st.sq * 0.05;
    root.current.scale.set(st.base * sx, st.base * sy, st.base * sx);

    // Floor shadow (CSS, outside the canvas) reacts to height: higher = smaller and fainter.
    const h = clamp(1 - y * 2, 0.4, 1.4);
    const fk = 1.2 - h * 0.2, fo = Math.min(1, 0.75 * h * (1 - st.sleep * 0.4));
    const fl = floor.current;
    // Thresholds: ~2 px of scale, 2% opacity — invisible steps, about 10 style writes a second.
    if (fl && (Math.abs(fk - st.floorK) > 0.006 || Math.abs(fo - st.floorO) > 0.02)) {
      st.floorK = fk;
      st.floorO = fo;
      fl.style.transform = `translate(-50%, -50%) scale(${fk.toFixed(3)})`;
      fl.style.opacity = fo.toFixed(3);
    }

    const lean = mood === 'listening' ? 1 : mood === 'thinking' ? -0.4 : 0;
    tilt.current.rotation.y = damp(tilt.current.rotation.y, rm ? 0 : st.lookX * 0.32, 5, dt);
    // The poster is untilted, so the forward tilt comes in with the entrance. Reduced motion keeps the
    // poster's pose (its crossfade is a pure dissolve); pausing mid-motion eases back to it.
    const tiltX = pre || rm ? 0 : -0.17 + st.lookY * 0.25 + lean * 0.06;
    tilt.current.rotation.x = damp(tilt.current.rotation.x, tiltX, 5, dt);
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
    st.ringSpeed = damp(st.ringSpeed, rm ? 0 : speed * (1 - st.sleep * 0.8), 3, dt);
    st.spinBoost = damp(st.spinBoost, 0, 1.6, dt); // flicked blades coast to a stop
    if (!pre) st.ringSpin += (st.ringSpeed + st.spinBoost) * dt;
    st.flash = damp(st.flash, 0, 4, dt);
    st.ringTilt = damp(st.ringTilt, rm ? 0 : 0.32 * st.think + (mood === 'listening' ? -st.lookX * 0.15 : 0), 4, dt);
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
    let blink = rm || b >= 1 ? 1 : Math.max(0.08, Math.abs(b * 2 - 1));
    // Entrance: eyes shut quickly, stay shut through the dip, open slowly on the rise.
    if (intro && it < 0.55) blink = it < 0.1 ? 1 - it * 9.2 : Math.max(0.08, (it - 0.4) / 0.15);
    drawEyes(st, t, rm, blink);

    // On-demand loop (reduced motion / paused): keep rendering only until what changed has settled.
    if (rm) {
      const e = 1e-3;
      const settling = st.react || st.ripples.length || mood === 'thinking' || st.flash > e || st.flick > e ||
        Math.abs(st.sleep - (luno.sleepy && !st.react ? 1 : 0)) > e || st.think > e ||
        Math.abs(st.warn - (mood === 'error' ? 1 : 0)) > e || Math.abs(st.lookX - lookTX) > e || Math.abs(st.lookY - lookTY) > e ||
        st.ringSpeed > e || st.bandSpeed > e || st.spinBoost > e || Math.abs(st.lift) > e || Math.abs(st.base - 1) > e ||
        st.amp > e || Math.abs(st.lag) > e || Math.abs(st.ringTilt) > e || Math.abs(st.pos.x) > e || Math.abs(st.pos.z) > e ||
        Math.abs(tilt.current.rotation.x) > e || Math.abs(tilt.current.rotation.y) > e || Math.abs(tilt.current.rotation.z) > e;
      if (settling) invalidate();
      else st.idle = true;
    }
  });

  function drawEyes(st: typeof s.current, t: number, rm: boolean, blink: number) {
    if (st.ripples.length && t - st.ripples[0].t0 >= 0.9) st.ripples = st.ripples.filter((r) => t - r.t0 < 0.9);
    if (!rm && t - eyes.at < 1 / 30 && blink === 1 && !st.ripples.length) return; // on demand, every frame counts
    const speaking = st.mood === 'speaking' && !rm ? 1 + Math.sin(t * 14) * 0.06 : 1;
    const lx = st.lookX * 34 + st.flick * 6;
    const ly = st.lookY * 22;
    const thinkPhase = Math.floor(t * 4) % 3;
    // Redraw only if something visible changed (compared at display precision, without allocating).
    const { key, cur } = eyes;
    for (let i = 0; i < N_SHAPES; i++) cur[i] = Math.round(st.shape[i] * 100);
    cur[N_SHAPES] = Math.round(blink * 100);
    cur[N_SHAPES + 1] = Math.round(speaking * 100);
    cur[N_SHAPES + 2] = Math.round(lx);
    cur[N_SHAPES + 3] = Math.round(ly);
    cur[N_SHAPES + 4] = thinkPhase;
    cur[N_SHAPES + 5] = Math.round(st.warn * 100);
    let same = !st.ripples.length;
    for (let i = 0; i < cur.length; i++) if (cur[i] !== key[i]) same = false;
    if (same) return;
    key.set(cur);
    eyes.at = t;

    const { ctx, canvas } = eyes;
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    // A touch brighter than the UI mint: with normal blending this is what reads as a lit pixel.
    const col = `rgb(${Math.round(176 + 79 * st.warn)},${Math.round(246 - 104 * st.warn)},${Math.round(214 - 88 * st.warn)})`;
    ctx.fillStyle = col;
    ctx.strokeStyle = col;
    ctx.shadowColor = col;
    ctx.shadowBlur = 30;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const [dot, wide, arc, x, loading, wink, sleepy] = st.shape;
    const cy = H / 2 + ly;
    for (const side of SIDES) {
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
        {/* Thruster: a soft beam downward (the CSS floor glow below sells the light). */}
        <mesh position={[0, -1.45, 0]} material={mats.beam} raycast={() => {}}>
          <cylinderGeometry args={[0.55, 0.15, 0.9, 32, 1, true]} />
        </mesh>
      </group>
    </>
  );
}

export default function LunoScene(props: Props) {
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
      <Suspense fallback={null}>
        <Robot {...props} />
      </Suspense>
    </Canvas>
  );
}
