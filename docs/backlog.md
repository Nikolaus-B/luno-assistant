# Backlog

Bounded list. Work goes in one PR per round (owner's call, 2026-12-03), with the checklist below.

## Round 2 (from the 7-agent review, 2026-12-03)

### P0 — bugs
- [x] Sound "On" restored from storage is silent; first click turns it Off. Set the audio flag on load, unlock the AudioContext on the first gesture.
- [x] Grey/flat model on first load: env map built on idle after the poster fades. Build env before reveal, fade canvas in, then poster out; dispose RoomEnvironment.
- [x] Luno "sticks" to the cursor over the glass: raw-UV gaze override + feedback loop. Remove it; keep page-wide gaze, glass only for ripples.
- [x] No reaction when returning: add `visibilitychange` (glance after 2 min, wake + wink after 30 min, cooldown); nudge timer must not fire while hidden and must restart after a wake.
- [x] Summary focuses "Change Name" instead of "Send".
- [x] After a validation error, a correct answer re-types the old question during "thinking".
- [x] Error line replaces the question and the input's label; show errors separately with `aria-invalid` + `aria-describedby`; repeat errors re-announce.
- [x] Reduced motion: mood stays "speaking" after each answer.
- [x] Sleepy fade-in jumps the bob phase (frequency change at large t); use a running phase.
- [x] Error boundary around the 3D canvas so a GLB/WebGL failure keeps the poster and the conversation.

### P1 — look (model + lighting)
- [x] Studio environment from emissive softbox planes (PMREM) instead of RoomEnvironment; key + rim light.
- [x] Shell: owner wants white, slightly iridescent, irregular panels (not beige, not uniform) — pearl `#f4f3f0` + thin-film, convex-hull facets mirrored left/right; dielectric dark band; glossier glass; brighter trims; back-face culling.
- [x] Poster rendered with Khronos PBR Neutral to match three.js Neutral tone mapping.
- [x] Camera slightly above (3/4 view) so facets and the thruster read; match poster camera.
- [x] Thruster: mint light cone, soft ground shadow + mint glow (point light dropped: it cost shader compile time on phones).
- [ ] Bloom (approved): not done yet. The canvas is transparent over the CSS page, and post-processing would need an opaque canvas; halo sprites stay for now.
- [x] Baked AO in vertex colours (Cycles bake in the script, +6 KB gzipped).
- [x] Crisper bevels (0.015).
- [ ] Screws on the thruster plate, a status pip, visor inset seam; blade UVs + anisotropic brushed metal.

### P1 — motion
- [x] Entrance runs in 3D the moment the model appears (the CSS version finished before the 3D was visible): eyes closed → dip → rise with overshoot, blades spin up → eyes open → glance aside → eye contact → settle.
- [x] Background network: crisp SVG hairlines + dots (the WebGL 1px lines looked blurry), draw-in from Luno, breathing, travelling signals.
- [x] Blink through mood changes instead of cross-fading eye shapes; route thinking effects through one damped weight; smoothstep the happy orbit; spring-based boop.
- [x] Eye canvas redraw capped at 30 Hz, no per-frame allocations; `React.memo(Luno)`; dpr cap 1.5.
- [x] Reduced motion: dizzy spin, chase and seam pulse also respect it.

### P2 — conversation & copy
- [x] Greeting says what Senya does; need chips by problem (Automate a workflow / Build an AI agent / Not sure yet / Just saying hi); concrete details prompt.
- [x] In-character error lines; warmer edit-from-summary lines; "Skipped" instead of "—"; honest done screen.
- [x] Faster typing (14–22 ms/char), discoverable skip ("tap to skip" on the first line).
- [x] Idle at 20 s: "Take your time. I'm just orbiting."; sleep easter egg at 60 s.
- [x] Returning visitor: "Welcome back, {name}! Pick up where we left off?" (stored only in the visitor's browser).

### P2 — accessibility & screens
- [ ] Focus to the line container between steps; scroll focused input into view; stronger field focus ring; `--faint` darkened to ≥4.5:1; `<h1>`; progress as `role="img"`; forced-colors support.
- [ ] Pause-animation toggle (WCAG 2.2.2); today motion stops only with the OS reduced-motion setting.
- [x] Phone landscape / short screens side by side; small phones keep chips above the fold; summary rows stack under 420 px; orbit clipping (`contain: layout`); header width capped; textarea `max-height: 30dvh`.


### Open questions for the owner
- Portfolio path: none yet (owner, 2026-12-03).
- Real sending: not needed while testing locally (owner, 2026-12-03).
- Meshopt compression: done (owner OK 2026-12-03) with pinned devDependencies, `npm run model` builds and compresses (453 KB → 164 KB).

## Earlier

- [ ] Model polish once the final reference arrives: brushed-metal look on the blades, softer facet bevels, slight curve on the band fins. Rebuild = edit `P` in `scripts/blender/luno.py` and rerun.
- [ ] Draw calls: 21 meshes + 4 halo sprites (budget 10). Merge static meshes per material in the script (shells, trims, blade parts) once the shape is final; keep Luno_ShellTop, Luno_Band, Luno_Eyes, lights and glows separate because they animate.
- [ ] GLB is ~400 KB (180 KB gzipped). If it grows, drop UVs from meshes that don't need them or try Draco/meshopt.
- [ ] Mobile TBT: first shader compile is one ~0.7 s task under Lighthouse's 4x CPU throttle + software WebGL. Try `gl.compileAsync` / warm-up behind the poster.
- [ ] Real-device check: 60 fps on a mid phone (iPhone 12 / Pixel 6 class) with the performance overlay.
- [ ] Eyes follow the exact caret position (now estimated from text length).
- [ ] Sleep easter egg after 60 s idle (ring dims, eyes close).
- [ ] Real sending (needs a backend decision; no third-party sign-ups without the owner).

## Touch ideas (later)
- [ ] Drag to spin Luno with inertia; springs back to face the visitor.
- [ ] Long-press on the glass: Luno "scans" the finger (a mint line sweeps the visor).
- [ ] Touch reactions for keyboard users (e.g. a hidden "poke" shortcut) if they prove popular.

## PR checklist
- Performance: Lighthouse mobile + desktop numbers, no new long tasks.
- Accessibility: keyboard-only pass, screen-reader labels, contrast.
- Mobile: 375 px screenshot, no horizontal scroll, keyboard does not cover the field.
- Animation smoothness: transform/opacity only, reduced-motion respected.
