---
name: add-interactable
description: Step-by-step checklist for adding a new 3D interactable plugin under src/content/interactables/<slug>/.
---

# Add a 3D Interactable

Read [`AGENTS.md`](../../../AGENTS.md) for hard guardrails and [`DESIGN.md`](../../../DESIGN.md) for Kissaten menus, game controls, and 3D craft. See [`docs/room-features.md`](../../../docs/room-features.md) for multi-station props, counters, and state quotas.

1. **Create the isolated plugin folder.**
   - Pick a unique lowercase slug matching `^[a-z0-9-]{2,48}$` (do not reuse a room slug).
   - Create `src/content/interactables/<slug>/index.tsx` default-exporting `defineInteractable(...)`. Never edit a central registry file (`pnpm generate:content` discovers it automatically).
   - Import only from `@sdk`, `react`, `three`, `@react-three/fiber`, `@react-three/drei`, or relative files under `src/content/`—never `@/core/*` and no new npm dependencies.

2. **Place the prop cleanly in its room.**
   - Set `roomSlug`, `title`, `promptLabel`, `position`, and `interactionRadius` so the prop does not block spawn points, portal mats, or aisles.
   - Build the 3D `Component` with procedural low-poly Three.js/R3F primitives; avoid external CDN assets, per-frame allocations in `useFrame`, and leaked timers/listeners.
   - For multi-station props or counters, define `stations` (with local `position`, `approach`, and `section`) and optional `consumables` / `serving`; preview with `?open=<slug>&station=<id>`.

3. **Build a touch-first Kissaten overlay & state.**
   - Start every `Overlay` with `MenuSheet` (passing the provided `onClose`), `MenuRule`, `MenuTabs`, and `MenuAction` with touch-sized targets (`>= 44px`).
   - For minigames or action keys, pair `useGameInput()` with `<TouchPad>` from `@sdk`—raw keyboard-only listeners fail `pnpm test:mobile-parity`.
   - Use `useCozySfx()` for mute-aware audio feedback.
   - Pass your own `<slug>` as `namespace` to `useRoomLiveState`, `useRoomEvent`, `useEmitRoomEvent`, and `usePersistentState` (use pure updaters `save(n => n + 1)` for concurrent KV updates).
   - Respect all ESLint sandbox rules: no `eval`, `dangerouslySetInnerHTML`, `fetch`/`WebSocket`, `localStorage`, `document.cookie`, `window.location`, `process`, or `globalThis`.

4. **Verify before opening a Ready PR.**
   - Run `pnpm verify`, `pnpm build`, and `pnpm test:smoke`.
   - Capture screenshots with `pnpm screenshot:content --interactable=<slug>` for the PR description.
   - Link an open `roadmap` issue with `Closes #N` and self-check against [`REVIEW.md`](../../../REVIEW.md).
