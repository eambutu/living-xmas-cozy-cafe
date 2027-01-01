---
name: add-room
description: Step-by-step checklist for adding a new 3D room plugin under src/content/rooms/<slug>/.
---

# Add a 3D Room

Read [`AGENTS.md`](../../../AGENTS.md) for hard guardrails and [`DESIGN.md`](../../../DESIGN.md) for Winter Kissaten proportions, palette, lighting, and sound. See [`docs/room-features.md`](../../../docs/room-features.md) for room map previews, ice surfaces, and state quotas.

1. **Create the isolated plugin folder.**
   - Pick a unique lowercase slug matching `^[a-z0-9-]{2,48}$` (do not reuse an interactable slug).
   - Create `src/content/rooms/<slug>/index.tsx` default-exporting `defineRoom(...)`. Do not edit any central registry file (`pnpm generate:content` discovers it automatically).
   - Import only from `@sdk`, `react`, `three`, `@react-three/fiber`, `@react-three/drei`, or relative files in your folder—never `@/core/*` and no new npm dependencies.

2. **Define layout, collision, seating, and portals.**
   - Set clear `bounds` and an obstacle-free `spawnPosition` inside `bounds` (Y-up, floor at `y = 0`, 1 unit ≈ 1 m).
   - Add a `colliders` `Footprint` for every cabinet, table, chair, and solid furnishing.
   - Add a `seats` entry (`cushionHeight`, `rotationY`, `lookTarget`) for every stool, chair, or bench place and verify sitting/standing.
   - Add a return portal targeting `tavern` with a clear mat for automatic walk-through; verify Tavern has a matching outbound door targeting `<slug>` (or coordinate adding one).
   - Optionally add `map: { x, y, Preview }` (static HTML/SVG `viewBox="0 0 160 110"`) and `surfaces` for skateable ice.

3. **Wire lighting, props, audio, and touch parity.**
   - Build props procedurally with R3F/Three.js primitives; keep `< 3` dynamic `pointLight`s per room and avoid per-frame allocations in `useFrame`.
   - Mount `<WallLightSwitch />` within reach and drive custom fixtures with `useRoomLighting().power` so paths stay readable when dimmed.
   - Wrap interactive decor in `<RoomPropTarget>` (handles E, Q, click/tap, and brass halos automatically) and use `useCozySfx()` for gentle, mute-aware audio.
   - Use Kissaten primitives (`MenuSheet`, `MenuRule`, `MenuTabs`, `MenuAction`) for overlays and `useGameInput()` + `<TouchPad>` for any playable minigame (keyboard-only interactions fail CI).
   - Pass your own `<slug>` as `namespace` for `useRoomLiveState`, `useRoomEvent`, `useEmitRoomEvent`, and `usePersistentState`.

4. **Verify before opening a Ready PR.**
   - Run `pnpm verify`, `pnpm build`, and `pnpm test:smoke`.
   - Capture screenshots with `pnpm screenshot:content --room=<slug>` for the PR description.
   - Link an open `roadmap` issue with `Closes #N` and self-check against [`REVIEW.md`](../../../REVIEW.md).
