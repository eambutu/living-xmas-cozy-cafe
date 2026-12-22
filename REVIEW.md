# REVIEW.md — Devin Review Context

This repository hosts **Living Xmas Cozy Cafe**, an open multiplayer 3D winter tavern where external contributors (often using AI coding agents) submit PRs adding 3D rooms and interactables under `src/content/`.

## Architecture Boundaries

This repository is a solo-owner AI software factory (`@eambutu` is the sole owner; there are no extra human maintainers). See [`APPROVAL_POLICY.md`](./APPROVAL_POLICY.md):

- **In-repo PRs** (all paths, including mixed `src/core/` + `src/content/` and infrastructure changes): `Devin Review` + CI Guardrails (`build-and-smoke`) are the complete merge gate. Flag real bugs, security/privacy/griefing risks, or weakened tests, but do **not** hold or block an in-repo PR merely because it mixes lanes or touches locked paths.
- **External fork PRs**: Community content PRs must stay inside `src/content/rooms/<slug>/` or `src/content/interactables/<slug>/`; external fork PRs require explicit maintainer approval from `@eambutu`.
- **Client changes**: Trace behavior across input, rendering, state, and cleanup. Verify tests cover the changed behavior rather than a proxy.
- **Test changes**: Identify which regression each old assertion caught and verify it would still fail. Flag skips, timing shortcuts, or reduced coverage.

## What CI Already Enforces
Do not waste review noise re-checking rules already verified by green `fast-checks` (`pnpm verify`) and `build-and-smoke`:
- Slug format, uniqueness, and folder-to-slug match (`pnpm test:content`)
- `< 3` dynamic `pointLight`s per room, valid `roomSlug` references, and spawn inside `bounds` (`pnpm test:content`)
- Static `@/core` import bans, symlink and non-TypeScript source rejection (`pnpm test:content`)
- Mobile & touch parity static guardrail rejecting keyboard-only listeners, `useGameInput()` without `<TouchPad>`, and keyboard-only non-form JSX handlers (`pnpm test:mobile-parity` / `pnpm test:content`)
- A first layer of blocked globals and APIs (`eslint`). Lint cannot catch every way to reach the network or browser globals, so still flag any code that sends data off-site, touches the global object or reads environment variables.
- TypeScript types (`tsc --noEmit`) and WebGL boot (`pnpm test:smoke`)

## High-Signal Review Checklist
Focus findings strictly on real bugs, security/griefing risks, or theme violations:
1. **Truthfulness**: Code matches the PR title/description with no hidden side effects.
2. **Namespace Isolation**: Calls to `useRoomLiveState`, `useRoomEvent`, `useEmitRoomEvent`, and `usePersistentState` use the module's own folder slug (even if constructed dynamically).
3. **Runtime Safety & Anti-Griefing**: No infinite loops, no per-frame object allocations inside `useFrame` (e.g., `new THREE.Vector3()` every tick), no leaked `setInterval`/`addEventListener` without cleanup, no trapping players out of bounds, no chat/event spam loops.
4. **Cozy Winter Tavern Spirit**: Warm, welcoming holiday vibe. Flag jump scares, strobing/flashing lights, unsolicited loud audio, NSFW content, ads, or crypto/promo spam.
5. **Mobile & Touch Parity**: Every new interactive feature (in `src/content/` or `src/core/`) must ship with a usable touch/mobile analog. Flag keyboard-only shortcuts, hover-only interactions without tap fallback, or interactive overlays/controls that are unreachable on narrow touch viewports.
6. **Test Maintenance & Selector Hygiene (Core / Feature PRs)**: For PRs touching `src/core/`, `party/`, `src/sdk/`, `src/app/`, or `tests/`, verify thoughtful Playwright/unit test updates cover new or changed behavior (including mobile/touch paths for interactive features). Flag weakened or deleted assertions meant only to silence CI, and flag brittle bare `getByText(...)` locators in `tests/` (prefer `getByRole`, `getByLabel`, or `data-testid`).
7. **Preserve Coexisting Features**: When a PR updates an existing feature, control, or workflow, verify that previously shipped capabilities continue to coexist with the new behavior rather than being silently dropped or overwritten. If both behaviors can be supported together, flag removals so the PR keeps both working.

## Do Not Flag (Avoid False Positives)
- Procedural low-poly artistic choices (colors, coordinates, mesh proportions, helper file splits inside `src/content/<kind>/<slug>/`).
- Portals pointing to unbuilt rooms when `comingSoonPrompt` is provided — these are intentional expansion hooks.
- Relative imports between sibling files inside `src/content/` (e.g., an interactable reusing geometry from `../../rooms/<room>/...`).
- Unauthenticated `usePersistentState` / `useRoomLiveState` writes within the module's own namespace — this is an open casual hangout by design.
- Style or refactor nits on otherwise safe, working community content PRs.

## Merge Gate Notes

- In-repo PRs auto-merge via `.github/workflows/merge-train.yml` once exact-head CI Guardrails (`build-and-smoke`) and `Devin Review` report `success` (no separate human reviewer is required).
- External fork PRs require explicit maintainer approval (`APPROVED` from `@eambutu`) in addition to passing CI and `Devin Review`.
