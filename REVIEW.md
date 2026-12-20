# REVIEW.md — Devin Review Context

This repository hosts **Living Xmas Cozy Cafe**, an open multiplayer 3D winter tavern where external contributors (often using AI coding agents) submit PRs adding 3D rooms and interactables under `src/content/`.

## Architecture Boundaries
- **Open plugin zone (auto-approvable)**: `src/content/rooms/<slug>/**` and `src/content/interactables/<slug>/**`.
- **Locked infrastructure (human maintainer required)**: `party/`, `src/core/`, `src/sdk/`, `src/app/`, `scripts/`, `.github/`, `supabase/`, `tests/`, `package.json`, `pnpm-lock.yaml`, and root config files.

## What CI Already Enforces
Do not waste review noise re-checking rules already verified by green `fast-checks` (`pnpm verify`) and `build-and-smoke`:
- Slug format, uniqueness, and folder-to-slug match (`pnpm test:content`)
- `< 3` dynamic `pointLight`s per room, valid `roomSlug` references, and spawn inside `bounds` (`pnpm test:content`)
- Static `@/core` import bans, symlink and non-TypeScript source rejection (`pnpm test:content`)
- A first layer of blocked globals and APIs (`eslint`). Lint cannot catch every way to reach the network or browser globals, so still flag any code that sends data off-site, touches the global object or reads environment variables.
- TypeScript types (`tsc --noEmit`) and WebGL boot (`pnpm test:smoke`)

## High-Signal Review Checklist
Focus findings strictly on real bugs, security/griefing risks, or theme violations:
1. **Truthfulness**: Code matches the PR title/description with no hidden side effects.
2. **Namespace Isolation**: Calls to `useRoomLiveState`, `useRoomEvent`, `useEmitRoomEvent`, and `usePersistentState` use the module's own folder slug (even if constructed dynamically).
3. **Runtime Safety & Anti-Griefing**: No infinite loops, no per-frame object allocations inside `useFrame` (e.g., `new THREE.Vector3()` every tick), no leaked `setInterval`/`addEventListener` without cleanup, no trapping players out of bounds, no chat/event spam loops.
4. **Cozy Winter Tavern Spirit**: Warm, welcoming holiday vibe. Flag jump scares, strobing/flashing lights, unsolicited loud audio, NSFW content, ads, or crypto/promo spam.
5. **Test Maintenance & Selector Hygiene (Core / Feature PRs)**: For PRs touching `src/core/`, `party/`, `src/sdk/`, `src/app/`, or `tests/`, verify thoughtful Playwright/unit test updates cover new or changed behavior. Flag weakened or deleted assertions meant only to silence CI, and flag brittle bare `getByText(...)` locators in `tests/` (prefer `getByRole`, `getByLabel`, or `data-testid`).

## Do Not Flag (Avoid False Positives)
- Procedural low-poly artistic choices (colors, coordinates, mesh proportions, helper file splits inside `src/content/<kind>/<slug>/`).
- Portals pointing to unbuilt rooms when `comingSoonPrompt` is provided — these are intentional expansion hooks.
- Relative imports between sibling files inside `src/content/` (e.g., an interactable reusing geometry from `../../rooms/<room>/...`).
- Unauthenticated `usePersistentState` / `useRoomLiveState` writes within the module's own namespace — this is an open casual hangout by design.
- Style or refactor nits on otherwise safe, working community content PRs.
