# Plan — Luno v0

Source: `docs/brief.md`, `docs/reference.md`.

## 1. Stack: real-time 3D vs pre-rendered loops

| | **A. Next.js + React Three Fiber + glTF** | **B. Pre-rendered loops (video/sprites)** |
|---|---|---|
| Reacting to each answer | Any state, blended smoothly, no seams | One clip per state; switching mid-clip needs crossfades or jumps |
| Follow cursor / tilt | Free | Not possible (fixed camera) |
| Download | ~150 KB gz three.js + R3F, GLB ≤ 400 KB | 6 states × 2 codecs (HEVC-alpha for Safari, VP9-alpha for Chrome) × 2 sizes → several MB |
| Look | Real-time lighting; less cinematic than Cycles | Full Blender render quality |
| Mobile 60 fps | Needs a budget (below), very doable for ~3 meshes | Video decode is cheap, but transparent video is flaky on some Android |
| Iteration | Change a state in code in minutes | Re-render in Blender for every tweak |

**Recommendation: A.** Luno is simple hard-surface geometry (sphere, visor, ring), so real-time costs little, and "react to every answer" is the core of the experience. We keep B's strength as a **poster**: one still from Blender is shown first (fast load, no layout shift), and the 3D canvas loads lazily and crossfades in. If the device is weak or WebGL fails, the poster plus the CSS face stays — the site still works.

Packages (common, nothing unusual): `next`, `react`, `three`, `@react-three/fiber`. Optional later: `@react-three/drei` (only if it saves real code). No UI kit, no animation library at first — CSS transitions + R3F `useFrame` are enough. **I will ask before adding anything else.**

## 2. Robot design (decided)
- Warm beige satin sphere, **dark rounded-rectangle glass visor**, two glowing **mint eyes**, a thin silver **orbit ring** with three small mint lights. **No antenna**, no limbs, no CRT.
- Final look comes from the owner's reference sheet (orthographic views + expression row), then modelled in Blender.
- Eyes are drawn on a canvas texture inside the visor, so they can change shape per state and follow the cursor/caret.
- Echo motif: thin **concentric ripples** spread from Luno while it "speaks" (typewriter running).
- Orbit motif: the ring orbits slowly, its lights chase; on "happy" Luno itself makes one small orbit loop.

## 2a. Visual style (decided)
Taken from the owner's admin UI (style only, not its layout):
- Background `#efeff0`, frosted translucent cards (`#e9e9ead9` + backdrop blur), hairlines `#00000014`, white top edge `#ffffffb3`.
- Text `#18181a`, muted `#65656a`; dark surfaces `#242426`.
- Accent mint `#93d9bb`, mint text `#1f6b4e` — same mint as Luno's eyes.
- System font stack (SF Pro on Apple); big display text weight 300; mono for small labels.
- Pill chips (radius 99px), selected chip dark `#242426` with white text; cards radius 18–22px.

## 3. Conversation flow (v0 draft)
One question per screen, Luno's line is typed out, answer via chips or one field.

English only. No budget/timeline steps in v0 — the focus is a flawless flow.

1. **Greeting** — "Hi, I'm Luno. Senya's busy, so I answer for him. Got a minute?" → chips: `Let's go` / `Who's Senya?`
2. **Name** — text field.
3. **What do you need?** — chips: `AI agent system` / `Automation` / `Content help` / `Just saying hi`
4. **Details** — textarea, optional.
5. **Contact** — email field (validated in the browser only; nothing stored or sent in v0).
6. **Summary** — all answers in a card, each editable ("Change"); `Send to Senya` button is a stub in v0 ("Sending comes soon").

Micro-reactions beyond the step states: eyes follow the text caret while typing; a chip under the pointer pulls the ring toward it; 20 s idle on a step → Luno leans in ("Still there?"); invalid email → ring lights flash warm red.

Implementation: a plain array of steps `{ id, line, input: 'chips' | 'text' | 'email' | 'textarea', options?, reaction(answer), mood }` and a `useReducer`. No form library. Copy lives in one file so a second language is easy later.

## 4. Robot states
| State | When | Motion |
|---|---|---|
| `idle` | waiting | slow hover bob (±4 px), ring orbits slowly, blinks every 3–6 s |
| `speaking` | typewriter running | echo ripples, eyes pulse lightly |
| `listening` | user focuses a field / hovers a chip | leans toward the input, eyes widen, ring tilts toward it |
| `thinking` | short pause after an answer (400–700 ms) | ring tilts and spins faster, eyes become loading dots |
| `happy` | valid answer | eyes turn to arcs, one small orbit loop, single ripple |
| `error` | invalid input | small horizontal shake, eyes "x x", brief warm-red tint |
| `sleep` | 60 s of no activity (easter egg, optional) | ring dims, eyes close, "Senya fell asleep… me too" |

All transitions are blended (damped springs), never snapped.

## 5. Performance budget
- **60 fps** on a mid phone (iPhone 12 / Pixel 6 class); no long tasks > 50 ms during the conversation.
- **CLS = 0**: robot area has a fixed size; the typewriter reserves the full line height up front (the full text is rendered invisible, letters are revealed on top).
- **LCP < 2 s** on a fast-4G phone: the poster image (WebP/AVIF, ≤ 60 KB) is the LCP element.
- **Initial JS ≤ 190 KB gz** without the 3D chunk (Next 16 + React 19 baseline is ~165 KB); 3D chunk ≤ 250 KB gz, loaded after first paint.
- Model: ≤ 30k triangles, ≤ 10 draw calls, GLB ≤ 400 KB, no textures above 512 px.
- Canvas: DPR capped at 1.75, rendering stops when the tab is hidden or the robot is off-screen.
- Measured with Lighthouse (mobile preset) and a Chrome performance trace; numbers go in each PR.

## 6. Reduced motion & accessibility
- `prefers-reduced-motion`: no hover bob, no orbit loop, no ripples, no shake; text appears instantly; states change by a quick crossfade of the face only.
- Screen readers: Luno's line is in an `aria-live="polite"` region with the full text at once (typing is visual only).
- Chips are real `<button>`s, fields have labels, focus moves to the new input after each step, Enter submits, Esc/click skips typing.
- Contrast AA, visible focus rings, works with keyboard only.

## 7. Sound
- Off by default; toggle in the corner, choice remembered in `localStorage` (with try/catch).
- Short blips made with the Web Audio API (no audio files): soft tick per few letters, "pop" on happy, low "bonk" on error.

## 8. Blender (decided: headless scripts, no MCP)
- Blender 5.3 runs headless: `/Applications/Blender.app/Contents/MacOS/Blender --background --python scripts/blender/luno.py`.
- The script builds the model, exports `public/luno.glb`, renders preview PNGs and `public/luno-poster.webp` from the exact site camera; previews are checked and the script is refined. Rebuild: `Blender --background --factory-startup --python scripts/blender/luno.py -- public/luno.glb <preview_dir>`. The model lives as code in the repo, so every change is reviewable in a PR.
- Until the reference sheet arrives, v0 uses a placeholder Luno from three.js primitives (sphere + visor + torus ring + canvas eyes) with the same states and API, so swapping in the GLB changes one component.

## 9. Skills
Project-local design/animation skills live in `.claude/skills/` (see `SOURCES.md`).

## 10. Decisions log
- 2026-12-02: no antenna; flat glass visor; admin-UI style; English only; no budget/timeline in v0; Blender via headless scripts; packages `next`, `react`, `three`, `@react-three/fiber` approved.
