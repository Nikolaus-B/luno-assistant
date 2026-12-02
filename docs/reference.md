# Reference — Luno

Copied once from the owner's notes (Nov 2026). This file is now the source of truth; the notes are not read again.
Personal details and internal links are left out on purpose (public repo).

## Origin of the idea
- Inspiration: Locomotive's L.I.S.A. — a 3D character with a screen for a face runs a project brief as a conversation.
- What makes it charming: a 3D object + a screen-face + playful lines + the face reacting to every answer.
- We take only the principle ("an object with a face runs the conversation"). No copying of their character, branding, layout or copy.

## How L.I.S.A.'s flow works (pattern only)
A form disguised as a chat: greeting → name → company → project type (chips) → budget (chips) → timeline (chips) → description + files → send.
Every step has its own face state (eyes, squint, glitch, themed picture), with screen noise between steps.

## Our character (original concept from the notes)
- A small hovering helper drone/robot: a **sphere** with a **screen-face** and a **ring around it, like Saturn**. Beige retro plastic, a small antenna.
- Lore: the helper Senya built so he doesn't have to answer everything himself. Senya sleeps or drinks coffee; the robot meets the visitors.
- Emotion language: the face (eyes, glitch, text) + the ring:
  - ring tilts → thinking
  - ring spins faster → nervous
  - ring dims → "Senya fell asleep"
- Name added later: **Luno** — circles Senya like a moon, answers for him like an echo. Orbit and echo motifs in animation.
- Rejected ideas: Senya inside a monitor, a hoodie with a monitor, a drip-stand, a mug-drone.

> Note: the notes describe the face as a curved retro CRT screen. A CRT head is L.I.S.A.'s signature, so `plan.md` proposes a different face (see "Robot design") to stay clearly original.

## What the site is for
- A conversational brief for ordering an AI agent system from Senya, plus Senya's portfolio.
- Luno greets visitors and clients, collects what they need step by step, and answers on Senya's behalf.

## How it is built (from the notes)
- 3D: Blender, driven by Claude Code through the blender-mcp addon. Hard-surface only (sphere, face, ring) — no organic body modelling.
- v1: renders/loops, face as a separate layer (CSS/canvas: eyes, glitch, text).
- v2: GLB in Three.js, robot turns toward the cursor.
- Front end: Next.js; the conversation is a finite state machine of steps (question, answer type, face state, reaction line).

## Known risks (from the notes)
- Scope creep next to other projects — keep v0 small.
- 3D quality through an MCP is untested in practice.

## Not yet defined in the notes
- Luno's exact tone and sample lines, the site language(s), the final budget/timeline chip values. Drafts are in `plan.md`; the owner confirms.
