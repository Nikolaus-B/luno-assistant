# Backlog

Bounded list. After the owner reviews v0, items go in small PRs, each with the checklist below.

## Next
- [ ] New expressions from the reference sheet: wink (`>` + dot) and sleepy (two lines), e.g. wink on "Just saying hi", sleepy on the idle nudge.
- [ ] Model polish once the final reference arrives: brushed-metal look on the blades, softer facet bevels, slight curve on the band fins. Rebuild = edit `P` in `scripts/blender/luno.py` and rerun.
- [ ] Draw calls: 11 meshes now (budget 10); merge shell + band meshes per material in the script if mobile fps needs it.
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
