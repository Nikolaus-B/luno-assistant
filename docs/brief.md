# Brief — Luno, Senya's robot assistant site

Everything in this repo is in English (code, docs, commits, PRs).

## Goal
A highly polished, modern website where a robot assistant named **Luno** — Senya's helper — answers visitors' and clients' messages on Senya's behalf and runs the site.
Interaction inspiration only: a conversational brief instead of a form (typewriter text, quick-reply chips, one field per step, the character reacting to each answer, a sound toggle), as on Locomotive's L.I.S.A. Do not copy their character, branding or layout.
Our character: **Luno**, a small robot made in Blender (via a Blender MCP). The name is the idea: it circles Senya like a moon (luna) and answers for him like an echo — orbit and echo motifs suit its animations. Quality bar: smooth, no jank or layout shift, 60 fps, great on mobile, tasteful animation everywhere.

## Steps
1. Reference: the assistant is described in the owner's Notion. Read that page once and save everything useful to `docs/reference.md` (persona, tone, what it answers, flows). Never read Notion again — the repo file is the source.
2. `docs/plan.md`: stack (e.g. Next.js + React Three Fiber with a glTF robot from Blender, or pre-rendered loops — compare, recommend), conversation flow, robot states (idle hover, listening, thinking, happy, error), performance budget, reduced-motion support.
3. Blender: check that a Blender MCP is connected; if not, say exactly what to connect. Until then use a placeholder robot so the site is not blocked.
4. v0: conversation page with the robot, typewriter text, chips, step fields, final summary (no real sending yet), sound toggle, reduced motion. Verify in a browser (desktop + mobile), measure performance.
5. Improvements are bounded: `docs/backlog.md`; after the owner reviews v0, small PRs, each with a checklist (performance, accessibility, mobile, animation smoothness).

## Rules
No secrets in the repo (it is public, keep personal data out). Branch + PR into `main`; the owner merges. No purchases or sign-ups on the owner's behalf. Report to the owner in Ukrainian, short and simple.
