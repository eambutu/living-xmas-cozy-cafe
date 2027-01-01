# Deployment & Infrastructure Reference

Reference for how Living Xmas Cozy Cafe deploys to production (`https://cozytavern.club`) and how environment variables are configured. See [`.env.example`](../.env.example) for the complete annotated variable list.

## Synchronized Production Release Train

Production deployments are coordinated by [`.github/workflows/release-train.yml`](../.github/workflows/release-train.yml):

- On a 15-minute schedule (`*/15 * * * *`), the Release Train pins the latest `main` SHA against `production`, verifies the candidate with the full 16-shard Playwright suite, and fast-forwards `production` to that verified SHA.
- Promoting `production` updates the shared release target for Vercel and PartyServer; each service independently gates its deploy on changed paths (`scripts/vercel-ignore-build.mjs` for Vercel and `scripts/check-partykit-deploy-needed.mjs` / `deploy-partykit.yml` for PartyServer), failing open to deploy when no previous deployment SHA is available or resolvable locally.
- **`GITHUB_TOKEN` merge-train rule:** Merges performed by `merge-train.yml` using `GITHUB_TOKEN` do not trigger downstream `push` workflows. Any post-merge workflow reacting to merges on `main` must trigger on `workflow_run: workflows: ["Merge Train"]` (or run on a schedule like `release-train.yml`), not `on: push`.

## Frontend & API (Vercel)

- **Stack:** Next.js 15 + React Three Fiber + Three.js + Tailwind CSS.
- **Build configuration ([`vercel.json`](../vercel.json)):**
  - `buildCommand`: `pnpm run build:ci` (regenerates the content registry, validates content, and runs `next build --no-lint` with `CI_SKIP_NEXT_CHECKS=1` because CI Guardrails already ran typecheck and lint).
  - `ignoreCommand`: `node scripts/vercel-ignore-build.mjs` (skips PR/preview builds and skips production commits that only touch non-bundle files like docs, tests, or workflow files; shared `party/protocol*` and `party/*.ts` modules imported by `src/` remain in `VERCEL_BUILD_PATHS` so protocol changes always rebuild the frontend).
- **Key environment variables:**
  - `NEXT_PUBLIC_PARTYKIT_HOST` — deployed Cloudflare Worker host (e.g. `living-xmas-cozy-cafe.<subdomain>.workers.dev`; defaults to `<hostname>:1999` locally).
  - `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` — durable state, audit events, and kill-switch backing store.
  - `DISABLED_CONTENT_SLUGS` — optional comma-separated slugs to disable without redeploying (applied on new/reloaded sessions and active-tab polls).
  - `NEXT_PUBLIC_MUSIC_CDN_URL` — optional Cloudflare R2 / CDN origin for ambient music (see [`ambient-music-r2.md`](./ambient-music-r2.md)).
  - `GITHUB_APP_ID`, `GITHUB_APP_INSTALLATION_ID`, `GITHUB_APP_PRIVATE_KEY` (or fallback `GITHUB_TOKEN`) — server-only credentials for anonymous guest idea intake (`POST /api/github/intake`); without them, the intake API returns `mode: "prefill"` and the in-world Idea Drop UI shows an error asking the guest to copy their draft or try again later.
  - `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `SESSION_SECRET`, `MODERATION_SECRET`, `INTAKE_PULSE_SECRET`, `INTAKE_AUDIT_IP_SALT` — optional OAuth sign-in, moderation token signing, pulse receipts, and IP hashing.

## Multiplayer (PartyServer / Cloudflare Workers)

- `party/` and [`wrangler.toml`](../wrangler.toml) run room presence, spatial chat, moderation, and namespaced live state/events on Cloudflare Workers & Durable Objects.
- [`.github/workflows/deploy-partykit.yml`](../.github/workflows/deploy-partykit.yml) deploys on pushes to `production` touching `party/`, `wrangler.toml`, avatar catalogs, or `src/content/` (gated by `scripts/check-partykit-deploy-needed.mjs`).
- Requires `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in GitHub Actions secrets.

## Persistence & Kill-Switch (Supabase)

- **KV state:** Run [`supabase/schema.sql`](../supabase/schema.sql) (re-run after updates to install the per-namespace quota trigger) to back `/api/state/[namespace]/[key]` with durable JSON storage.
- **Runtime kill-switch:** Every community module is wrapped in a 3D error boundary and can be disabled for new/reloaded sessions via the Supabase `disabled_modules` table (served by `/api/kill-switch` and read by `party/kill-switch.ts`) or `DISABLED_CONTENT_SLUGS` without redeploying.
- **Idea Drop screenshots (optional):** Create a dedicated public Storage bucket named `intake-screenshots` (or set `SUPABASE_INTAKE_BUCKET`), limited to `2 MiB` and `image/webp`, with service-role-only writes. No extra credentials are required. Uploads land under `pending/` (public from Send) and move to the bucket root only when the intake route creates an issue that references them; the next upload deletes pending images older than an hour. Uploads pause while **64 pending** images are fresh, and once the bucket root holds **128 issue screenshots** until unwanted objects are removed.

## Automated Review (Devin Review)

Devin Review reads [`REVIEW.md`](../REVIEW.md), [`APPROVAL_POLICY.md`](../APPROVAL_POLICY.md), and [`CODEOWNERS`](../CODEOWNERS) directly from the repo to run `Cozy Vibe & Safety` checks and automated approvals on qualifying PRs.
