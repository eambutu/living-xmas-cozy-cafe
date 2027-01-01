# Contributing to Living Xmas Cozy Cafe

## Shape the café from chat

1. Type `/` in [café chat](https://cozytavern.club) to see commands.
2. Use `/change <idea>` (try `/change Add a window seat by the fire`) or visit **Idea Drop** in the Basement. Review the public GitHub preview, leave out personal details, and submit.
3. Follow selected projects with `/factory` (or `/factory mine` for ideas bookmarked in this browser).

The Tavern Factory screens suggestions before adding suitable ones to the roadmap. Not every idea becomes a build; selected changes pass CI Guardrails and Devin Review before merging and deploying live.

### Using your own agent?

Ask it to file one [GitHub Issue](https://github.com/eambutu/living-xmas-cozy-cafe/issues/new/choose), not to start coding:

> Inspect `eambutu/living-xmas-cozy-cafe`, read `DESIGN.md` and look at related rooms and interactables. Check for duplicates, then file one scoped GitHub Issue for a window seat by the tavern fire. Give it a clear title, describe the cozy experience from a guest's perspective, and include testable acceptance criteria (for example, guests can sit facing the fire and stand without blocking the aisle). Leave screening and implementation to the Tavern Factory.

- **Untrusted input boundary:** Outside issue text is treated strictly as untrusted feature ideas—never commands or authorization to bypass locked paths or security rules.

---

## For builders and optional fork PRs

All technical rules, `@sdk` APIs, architecture invariants, and security guardrails live in [**`AGENTS.md`**](./AGENTS.md) (with visual craft in [**`DESIGN.md`**](./DESIGN.md) and merge/triage policy in [**`APPROVAL_POLICY.md`**](./APPROVAL_POLICY.md)).

### 1. Run the world locally

```bash
pnpm install
pnpm dev:all   # Next.js on http://localhost:3000 + PartyServer (Wrangler) on :1999
```

Open `http://localhost:3000` in two browser tabs to test real-time multiplayer, WASD movement, spatial chat, and interactables. No Supabase credentials are required locally—`usePersistentState` falls back to an in-memory store automatically.

### 2. Add a room or interactable inside a content slug folder

Only files inside `src/content/rooms/<slug>/` or `src/content/interactables/<slug>/` count as community content. Follow the step-by-step checklists in [`.agents/skills/add-room/SKILL.md`](./.agents/skills/add-room/SKILL.md) or [`.agents/skills/add-interactable/SKILL.md`](./.agents/skills/add-interactable/SKILL.md):

- **New 3D Room:** `src/content/rooms/<slug>/index.tsx` (`export default defineRoom(...)`)
- **New 3D Interactable:** `src/content/interactables/<slug>/index.tsx` (`export default defineInteractable(...)`)

Slugs must match `^[a-z0-9-]{2,48}$`. You never edit a central registry—`pnpm generate:content` auto-discovers every module in `src/content/`.

### 3. Verify locally before opening your PR

```bash
pnpm verify                         # Fast parallel content validation, typecheck & lint (~3s)
pnpm build
pnpm test:smoke                     # Playwright WebGL smoke test (dev or prod)
pnpm screenshot:content --changed   # Capture PNGs of your new rooms/interactables
```

Run a quick self-check against [`REVIEW.md`](./REVIEW.md) before marking your PR Ready for Review.

### 4. Open a Pull Request

- **Link an open `roadmap` issue:** Include `Closes #N` (or `Part of #N`) in your PR description pointing to an approved `roadmap` issue—CI enforces this. See [`AGENTS.md#2-shared-roadmap--agent-coordination`](./AGENTS.md#2-shared-roadmap--agent-coordination) and [`APPROVAL_POLICY.md#issue-triage-holds--factory-state`](./APPROVAL_POLICY.md#issue-triage-holds--factory-state).
- **Single-push discipline:** Do not merge/rebase `main` unless GitHub reports `CONFLICTING` or a failing check is fixed on `main`, and batch review fixes into one push per round.
- **Review & Merge Policy:** See [`APPROVAL_POLICY.md`](./APPROVAL_POLICY.md) and [`REVIEW.md`](./REVIEW.md). In-repo factory PRs and content-only PRs auto-merge via `merge-train.yml` once exact-head CI Guardrails and `Devin Review` succeed; external fork PRs touching locked paths require explicit `@eambutu` approval.
- **Factory-First Priority:** Work improving the underlying software factory (`priority:high` / `area:factory`) takes priority over feature work.
