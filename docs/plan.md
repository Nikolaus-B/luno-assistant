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

**Recommendation: A.** Luno is simple hard-surface geometry (sphere, face, ring, antenna), so real-time costs little, and "react to every answer" is the core of the experience. We keep B's strength as a **poster**: one still from Blender is shown first (fast load, no layout shift), and the 3D canvas loads lazily and crossfades in. If the device is weak or WebGL fails, the poster plus the CSS face stays — the site still works.

Packages (common, nothing unusual): `next`, `react`, `three`, `@react-three/fiber`. Optional later: `@react-three/drei` (only if it saves real code). No UI kit, no animation library at first — CSS transitions + R3F `useFrame` are enough. **I will ask before adding anything else.**

## 2. Robot design (proposal, owner confirms)
- Keep from the notes: sphere body, Saturn-like **orbit ring**, antenna, warm beige plastic.
- Change: instead of a curved CRT screen (too close to L.I.S.A.), a **flat dark glass face** with soft light-dot eyes, drawn on a canvas texture so the eyes can change shape per state.
- Echo motif: thin **concentric ripples** spread from Luno while it "speaks" (typewriter running) — like a voice echo.
- Orbit motif: the ring orbits slowly; on "happy" Luno itself makes one small orbit loop.

## 3. Conversation flow (v0 draft)
One question per screen, Luno's line is typed out, answer via chips or one field.

1. **Greeting** — "Hi, I'm Luno. Senya's busy, so I answer for him. Got a minute?" → chips: `Let's go` / `Who's Senya?`
2. **Name** — text field.
3. **What do you need?** — chips: `AI agent system` / `Automation` / `Content help` / `Just saying hi`
4. **Budget** — chips (values TBD by owner).
5. **Timeline** — chips: `ASAP` / `This month` / `No rush`
6. **Details** — textarea, optional.
7. **Contact** — email field (validated in the browser only; nothing stored or sent in v0).
8. **Summary** — all answers in a card, each editable ("Change"); `Send to Senya` button is a stub in v0 ("Sending comes soon").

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
- **Initial JS ≤ 120 KB gz** without the 3D chunk; 3D chunk ≤ 250 KB gz, loaded after first paint.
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

## 8. Blender
- Blender 5.3 is installed. **blender-mcp is not connected** to Claude Code yet.
- Until it is, v0 uses a placeholder Luno built from three.js primitives (sphere + torus ring + antenna + canvas face) — same states, same API, so swapping in the GLB later changes one component.

## 9. Open questions for the owner
1. Robot face: flat glass face with light eyes (proposed) or keep the CRT look?
2. Site language: English, Ukrainian, or both?
3. Budget chip values.
4. OK to install `next`, `react`, `three`, `@react-three/fiber`?
