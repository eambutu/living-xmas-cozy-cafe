# REVIEW.md — Devin Review Context

This repository hosts **Living Xmas Cozy Cafe**, an open multiplayer 3D winter tavern where external contributors (often using AI coding agents) submit PRs adding 3D rooms and interactables under `src/content/`.

## Architecture Boundaries

Review every author independently, including the owner. Findings and CI
are not approvals. The target branch's [approval policy](./APPROVAL_POLICY.md)
defines the four eligible lanes: community content, client behavior with
focused tests, test-only maintenance, and new architecture notes. Check the
whole diff for protected behavior even in eligible files.

- Client changes: trace the behavior across input, rendering, state and
  cleanup. Verify tests cover the changed behavior rather than a proxy.
- Test changes: identify which regression each old assertion caught and
  verify it would still fail. Check for skips, timing shortcuts, altered
  fixtures and reduced coverage.
- Review automation, server, SDK, data and other protected changes for
  defects too, but never treat a clean review as authorization to approve.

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

## Operating independent approval

**One-time rollout.** A different authorized maintainer must review the
policy change under the existing rules. After it lands on main, validate
the target-branch policy in [Devin Review](https://app.devin.ai/settings/review)
Shadow mode. Use repo-scoped automatic review on ready and every push, plus
Autoapprover's rubric (not Always approve), targeting main and excluding
the reviewing bot, policy, automation and other protected paths. Check
for overriding instructions. Confirm current-head checks, approval and
any required owner or train gates are enforced before authorizing live
approvals. A policy edit neither enrolls PRs nor activates live settings.

**Routine PRs.** Open under the actual contributor's linked GitHub identity,
not the reviewing integration. A separate Devin Review evaluation judges
the diff and can submit an approval on that commit without a second person.
Fix findings and push for another evaluation. Shadow comments, passing
review checks, and stale approvals do not count. Never relay a verdict as
an approval from a different account.

**Limits.** [Autoapprover](https://docs.devin.ai/work-with-devin/devin-review#autoapprover-beta)
can skip unverifiable instructions such as CI state. Use independent merge
gates, not prompt text, for enforcement. Content-only workflow notices
describe the content auto-merge path, not eligibility for independent
review. No other lane acquires automatic merge rights here. Bot-authored
PRs require a different authorized reviewer; a new session with the same
identity is not independent. For protected changes or unresolved risk,
get the required human review, not a standing request to the owner.
