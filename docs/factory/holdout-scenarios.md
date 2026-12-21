# Holdout Scenario Runner Interface (Anti-Goodhart Verification)

This document defines the public, read-only test-hook, boot, and CI dispatch contract between `eambutu/living-xmas-cozy-cafe` and an external **private** holdout scenario repository.

Keeping holdout E2E scenarios in a separate private repository prevents coding agents from overfitting to visible in-repo Playwright assertions while preserving a stable interface for booting and observing the application.

---

## 1. Read-Only Public Boot Contract

An external holdout runner checks out the target commit (`head_sha`) of this repository and boots the built application locally inside its own private CI runner.

### 1.1 Production Web Server

```bash
pnpm install --frozen-lockfile
pnpm build:ci        # or `pnpm build`
pnpm exec next start -p 3000 -H 127.0.0.1
```

* Default URL: `http://127.0.0.1:3000` (configurable via port or `SMOKE_BASE_URL` / `BASE_URL`).
* Health / readiness endpoints:
  * `GET /api/version` — build version metadata.
  * `GET /api/kill-switch` — active kill-switch slug list.

### 1.2 Isolated Multiplayer Server (PartyServer)

For multiplayer, presence, spatial chat, and reconnect journeys, start an isolated local PartyServer worker:

```bash
pnpm exec wrangler dev --port 1999
```

* WebSocket paths served by PartyServer:
  * Room socket: `/parties/cozy-room-server/<roomSlug>` (emits initial `{ "type": "welcome", ... }` JSON frame on connect, before the client sends `join`).
  * Directory socket: `/parties/world-server/lobby`.
* To route the client to an isolated port without rebuilding, intercept `/parties/**` WebSocket URLs in Playwright `addInitScript` (matching `tests/world.ts`) or build with `NEXT_PUBLIC_PARTYKIT_HOST=127.0.0.1:<port>`.

### 1.3 Persistence API

* `GET /api/state/<namespace>/<key>` returns `{ version, value }`.
* `PUT /api/state/<namespace>/<key>` accepts `{ version, value }` with optimistic concurrency.
* When Supabase environment variables are absent, the app automatically uses its process-local in-memory fallback store so holdout runs do not require production database credentials.

### 1.4 Headless WebGL Chromium Flags

Holdout Playwright suites running on CPU-only Linux runners should launch Chromium with software WebGL enabled:

```text
--use-gl=angle
--use-angle=swiftshader
--enable-unsafe-swiftshader
--enable-webgl
--ignore-gpu-blocklist
--disable-dev-shm-usage
--mute-audio
```

---

## 2. Read-Only Public Test-Hook Contract

All public test hooks are **strictly read-only** (or standard user-facing URL/storage inputs). Holdout suites must not depend on private React internals or mutate application state directly.

### 2.1 URL Query Parameters & Guest Profile Seeding

| Input | Purpose |
| --- | --- |
| `?room=<slug>` | Boot directly into a registered room (e.g., `tavern`, `arcade`, `basement`, `beach`, `town-square`). |
| `?open=<slug>` or `?interactable=<slug>` | Open a registered interactable overlay on boot (with optional `&station=<id>`). |
| `?name=<guest>` | One-time guest introduction (automatically stripped from the URL after room ready). |
| `?style=0\|1\|2` | Deterministic lighting theme (`0` = `evening`, `1` = `morning`, `2` = `holiday`). |
| `?time=<decimal-hour>` | Deterministic world clock override in decimal hours `0`–`24` (e.g., `14.5`). |
| `localStorage["cozy-cafe:guest-profile:v1"]` | JSON `{ name, avatarId?, outfit?, color?, hatColor?, preferredActivity? }` to test returning guests or persistence across reloads. |

### 2.2 Stable Read-Only DOM & ARIA Selectors

| Selector / Attribute | Meaning |
| --- | --- |
| `main[data-cafe-style]` | Active ambience theme (`evening`, `morning`, `holiday`). |
| `[data-testid="world-canvas"]` | Wrapper around the WebGL `<canvas>` (`inert` until the guest has entered a name). |
| `[data-testid="world-canvas"][data-room-slug]` | Current active room slug (read-only). |
| `[data-testid="world-canvas"][data-party-connected]` | `"true"` when connected to PartyServer, `"false"` otherwise (read-only). |
| `[data-testid="world-gate"]` | `role="status"` loading / gate indicator. |
| `[data-testid="room-veil"]` | Room transition veil shown during portal passage. |
| `[data-testid="guest-count"]` | Total active guests across all rooms while the world directory is online (falls back to current-room players when offline). |
| `[data-testid="guest-card"]` | Guest presence / profile card. |
| `[data-testid="following-pill"]` | Active follow-guest HUD indicator. |
| `getByRole("textbox", { name: "Spatial chat" })` | Spatial chat input. |
| `getByRole("log", { name: "Nearby spatial chat" })` | Spatial chat transcript. |
| `getByTitle("Connected to PartyKit")` | PartyKit connection status indicator. |

### 2.3 Read-Only 3D Scene Observation

Before page load, a runner may attach an `EventTarget` to `window.__THREE_DEVTOOLS__` and listen for `observe` events carrying the `THREE.Scene` instance (see `tests/world.ts`). This allows read-only projection of 3D world coordinates (`local-player`, `halo:<id>`) to canvas screen coordinates without modifying scene state.

### 2.4 Covered End-to-End Journey Categories

Holdout suites organize unseen user journeys into five high-level categories:

| Category | Example User Journey |
| --- | --- |
| `join` | First-visit welcome flow, guest profile creation, canvas activation. |
| `navigation` | Keyboard/pointer walking, collision respect, seating, interactable discovery. |
| `multi-room` | Walking through portals between rooms and returning cleanly. |
| `multiplayer` | Multi-client presence sync, spatial chat, emotes, or multiplayer room activities. |
| `persistence` | Page reload, PartyServer reconnect, profile and `/api/state` persistence. |

---

## 3. CI Dispatch Interface

The optional workflow `.github/workflows/holdout-scenarios.yml` invokes `scripts/holdout-scenarios.mjs` on non-draft, in-repo `pull_request` events and `workflow_dispatch`.

### 3.1 Configuration Secrets & Variables

| Name | Type | Required | Description |
| --- | --- | --- | --- |
| `HOLDOUT_REPO` | Repository / Org Secret | Optional (enables dispatch) | Target private holdout repository in `owner/repo` format. Must not equal `GITHUB_REPOSITORY`. |
| `HOLDOUT_APP_TOKEN` | Repository / Org Secret | Required when `HOLDOUT_REPO` is set | Fine-grained PAT with `contents: write` on `HOLDOUT_REPO` to send `repository_dispatch`. Do not store a static 1-hour GitHub App installation token here; for GitHub App auth, mint a fresh installation token per workflow run. |
| `HOLDOUT_EVENT_TYPE` | Repository / Org Variable | Optional | Custom `repository_dispatch` event type (default: `holdout-scenarios`, matches `^[a-z0-9][a-z0-9._-]{0,63}$`). |

### 3.2 Fail-Open / Graceful Skip Behavior

When `HOLDOUT_REPO` or `HOLDOUT_APP_TOKEN` is not provisioned:

1. `scripts/holdout-scenarios.mjs` emits a GitHub Actions `::notice::` explaining which secret is unconfigured.
2. It writes a high-level `SKIPPED` summary to `$GITHUB_STEP_SUMMARY`.
3. It exits with status `0` so standard PR checks and Merge Train stay unblocked.

Malformed values (for example, a URL instead of `owner/repo`, an invalid `HOLDOUT_EVENT_TYPE`, or pointing `HOLDOUT_REPO` at the public source repo) fail validation with exit code `1`.

### 3.3 `repository_dispatch` Payload Schema (`contract_version: "1"`)

When configured, the workflow sends `POST /repos/{owner}/{repo}/dispatches` with:

```json
{
  "event_type": "holdout-scenarios",
  "client_payload": {
    "contract_version": "1",
    "source_repo": "eambutu/living-xmas-cozy-cafe",
    "head_sha": "0123456789abcdef0123456789abcdef01234567",
    "head_ref": "devin/example-branch",
    "base_ref": "main",
    "pr_number": 246,
    "event_name": "pull_request",
    "trigger": {
      "run_id": "123456789",
      "run_url": "https://github.com/eambutu/living-xmas-cozy-cafe/actions/runs/123456789"
    },
    "callback": {
      "check_name": "Holdout Scenarios",
      "pr_comment_marker": "<!-- holdout-scenarios-summary -->"
    }
  }
}
```

`client_payload` intentionally stays within GitHub's 10 top-level property limit (9 keys) and 65,535-byte payload limit.

---

## 4. High-Level Feedback Contract (Anti-Leakage)

When the private holdout runner finishes executing against `head_sha`, it reports **only** high-level pass/satisfaction feedback back to the public PR (via commit status / check run `Holdout Scenarios` and/or an idempotent PR comment marked with `<!-- holdout-scenarios-summary -->`).

### Allowed Feedback Fields

* `status`: `"pass" | "fail" | "degraded" | "skipped"`
* `head_sha`: 40-char commit SHA evaluated
* `satisfaction_score`: integer `0..100` (optional)
* `scenarios_passed` / `scenarios_total`: aggregate counts (optional)
* `categories`: array of `{ category, status }` using only the 5 high-level journey categories (`join`, `navigation`, `multi-room`, `multiplayer`, `persistence`) and status `"pass" | "fail" | "skipped"`

### Prohibited Feedback Content

To avoid leaking holdout tests to coding agents, public PR feedback must **never** include:

* Free-text notes, scenario titles, step descriptions, or test file names
* Playwright assertions (`expect(...)`), selectors (`getBy...`, `locator(...)`, `data-testid`), or DOM snapshots
* Stack traces, code blocks, or private runner artifact/log links

`sanitizeHoldoutFeedback` and `formatHoldoutFeedbackMarkdown` in `scripts/holdout-scenarios.mjs` enforce this schema.

---

## 5. Security Boundaries

* **Fork isolation**: `.github/workflows/holdout-scenarios.yml` only runs on in-repo PRs (`head.repo.full_name == github.repository`) and `workflow_dispatch`; external forks never receive holdout secrets.
* **Least privilege & trusted script**: The public dispatcher workflow requests only `contents: read` and checks out `scripts/holdout-scenarios.mjs` exclusively from `refs/heads/main`, never from the PR head.
* **Token hygiene**: `HOLDOUT_APP_TOKEN` is never logged, written to summaries, or included in error messages.
