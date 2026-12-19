# APPROVAL_POLICY.md — Devin Review Autoapprover Policy

## Safe to Auto-Approve
Approve automatically when **all** of the following hold:
1. **Content-only diff**: Every added or modified file is under `src/content/rooms/**` or `src/content/interactables/**`.
2. **No locked files touched**: Zero changes to `package.json`, `pnpm-lock.yaml`, `.github/**`, `src/core/**`, `src/sdk/**`, `src/app/**`, `party/**`, `scripts/**`, `supabase/**`, `tests/**`, or root config files.
3. **CI guardrails pass**: `fast-checks` (`pnpm verify`: content contract, typecheck, lint) and `build-and-smoke` (production build + Playwright WebGL smoke test) are green.
4. **Allowed imports & isolated namespace**: Uses only `@sdk`, `react`, `react-dom`, `three`, `@react-three/fiber`, `@react-three/drei`, or relative files inside `src/content/`, and writes state/events only to its own slug namespace.
5. **Safe & on-theme**: Truthful to the PR description, no security/griefing/memory-leak bugs (e.g., per-frame `useFrame` allocations, leaked timers, chat spam), and fits the cozy winter tavern spirit.

## Do Not Block Approval For
- Subjective 3D aesthetics, coordinates, color palettes, or code style preferences in safe `src/content/**` modules.
- Portals targeting unbuilt rooms that include a `comingSoonPrompt`.
- Multiple helper `.ts`/`.tsx` files inside the contributor's own `src/content/<kind>/<slug>/` folder.

## Require Human Maintainer Review
Do **not** auto-approve if:
- Any file outside `src/content/rooms/**` or `src/content/interactables/**` is modified.
- There is a concrete security, performance, griefing, or content-appropriateness concern (XSS, external network calls, unbounded loops/allocations, jump scares, strobing, NSFW, spam, or ads).
- The PR modifies or deletes an existing contributor's room or interactable without a clear bugfix rationale.
