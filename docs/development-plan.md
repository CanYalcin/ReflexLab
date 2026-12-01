# Reflex Lab: Development Plan

- **Target:** a working MVP locally within ~2 weeks. Deployment follows, gated on cost approval.
- **Team:** one developer, assisted by Claude Code.
- **Scope:** only what is listed here. Anything else goes to the backlog at the end.

## Status

| Milestone | Days | Status |
|---|---|---|
| M0 Foundations (docs, repo hygiene, local Postgres) | 0 | ✅ Done (2026-12-01) |
| M1 Walking skeleton and integration spike | 1–2 | ✅ Done (Part A `c312bcb`, Part B `32c95d6`, CI green) |
| M2 Authentication | 3 | ✅ Done (`44b82bf`, merged to `main`) |
| M3 Unity game | 4–5 | ✅ Done (branch `m3/reaction-game`; manual gameplay review passed) |
| M4 Sessions end to end | 6–7 | — |
| M5 Statistics and history | 8 | — |
| M6 Hardening and polish | 9 | — |
| M7 Deployment | 10+ | Blocked on the cost decision |

Every milestone ends with:

- all tests passing;
- a short summary of the changes;
- review before the next milestone starts.

---

## M0: Foundations ✅

- Architecture, API contract and plan documented. `CLAUDE.md` populated.
- `.gitattributes`: LF normalisation. `.gitignore`: tooling caches; WebGL `Build/` stays ignored.
- `docker-compose.yml` with Postgres 17. An init script creates `reflexlab_test`.
- Unity MCP integration verified working.

## M1: Walking skeleton and integration spike (Days 1–2)

**Goal:** every tier runs locally and talks to its neighbour. No product features yet. The riskiest integration (Unity WebGL ↔ React) is proven early.

**Backend**

- uv project pinned to Python 3.13. Dependencies as listed in [architecture.md §8](architecture.md#8-backend-planned-structure).
- `app/config.py`, `app/db.py`, `GET /api/health` (with a database ping), origin-check middleware.
- Alembic initialised. Empty baseline migration, run against the dev database.
- pytest fixtures: a transaction per test on `reflexlab_test`.
- Tests: health endpoint; origin-check middleware (allowed, missing and mismatched origin).
- `ruff` configured.
- `Dockerfile` and an `api` service in `docker-compose.yml`.

**Frontend**

- Vite React TypeScript scaffold, strict mode, `react-router` with placeholder pages.
- Vite proxy `/api` → `localhost:8000`. The home page shows the result of the health check.
- Vitest with one smoke test. oxlint (D17).

**Unity spike** (throwaway scene, not the real game)

- Package dependency audit: list removal candidates with evidence. **No removals without approval.**
- `ReflexBridge.jslib`, `IGameEventSink` with WebGL and Editor implementations, `GameBridge` receiving `StartNewSession`.
- The spike scene emits `ready`, plus a fake `sessionCompleted` on click.
- A logging probe compares the Input System event timestamp with `realtimeSinceStartupAsDouble` on WebGL.
- Development Build copied into `frontend/public/unity/Build/` (git-ignored).
- React `UnityGame` component: loader injection, listener before instance creation, StrictMode-safe mount and unmount with `Quit()`. Received events are logged on screen.
- `captureAllKeyboardInput = false` verified: React inputs still work on the page.

**CI**

- GitHub Actions workflow with two jobs:
  - **backend:** ruff, then pytest against a Postgres service container;
  - **frontend:** oxlint, `tsc -b`, vitest, then `vite build`.

**Acceptance criteria**

1. `docker compose up -d` starts `db` and `api`. `curl localhost:8000/api/health` returns `{"status":"ok","database":"ok"}`.
2. `npm run dev`: the page at `http://localhost:5173` shows the health status through the proxy.
3. The `/play` page loads the Unity development build. `ready` and `sessionCompleted` arrive in React. "Play again" reaches Unity through `SendMessage`.
4. Navigating away from `/play` and back produces no console errors and no duplicate instances.
5. The spike report covers:
   - timestamp accuracy findings;
   - whether the dev build is served correctly given the current compression settings;
   - build size;
   - the package audit.
6. CI is green on a branch.

**Decisions this milestone may need from you**

- How to serve the dev build if it turns out to be Brotli-compressed.
- Which packages to remove, if any.

## M2: Authentication (Day 3)

- Alembic migration: `users`.
- `security.py`: Argon2id hashing, JWT encode and decode, cookie set and clear, `current_user` dependency.
- Endpoints: `register`, `login`, `logout`, `me`.
- **Tests:**
  - happy paths;
  - duplicate email, case-insensitive;
  - wrong password and unknown email return the same 401;
  - expired and tampered tokens;
  - cookie attributes (`Secure` toggled by config);
  - origin check on every auth `POST`.

## M3: Unity game (Days 4–5)

- `ReactionTest` state machine with an injected clock and random source. All rules from [architecture.md §5](architecture.md#5-game-rules-and-timing).
- `PauseGame`/`ResumeGame` and focus loss share one discard-and-restart routine (D19).
- EditMode tests:
  - 5 attempts;
  - delay bounds;
  - false start before the signal;
  - false start under 100 ms;
  - timeout at 2000 ms;
  - input ignored during feedback;
  - focus loss restarts the attempt;
  - `Completed` ignores input until `StartNewSession`;
  - serializer output, including `null`.
- `GameController` rendering: coloured area and TMP text for idle, waiting, signal and feedback states. Input: mouse, touch and Space.
- Real game scene replaces the spike scene. New development build.
- React (minimal, for verification only): validate the `sessionCompleted` payload against schema v1 and show the result with "Play again". The result state lives above the route (D19). Nothing is saved until M4.

## M4: Sessions end to end (Days 6–7)

- Alembic migration: `test_sessions`, `reaction_attempts`.
- `POST /api/sessions` (idempotent), `GET /api/sessions`, `GET /api/sessions/{id}`.
- **Backend tests:**
  - every validation rule;
  - idempotent replay returns 200 with the stored data;
  - another user's id returns 409;
  - ownership: a foreign session returns 404;
  - pagination.
- **Frontend:**
  - `AuthContext`, `RequireAuth`, login and register pages;
  - play page: bridge payload validation, pending submission with retry, saved result, "Play again".
- **Frontend tests:** bridge payload validation and mapping; auth redirect behaviour.
- Play-flow state (pending submission, last result) lives above the route, like the Unity instance (D19), so leaving and returning to `/play` keeps it.
- **🎯 Milestone: full local flow.** Register → play 5 attempts → session saved → visible in the database.

## M5: Statistics and history (Day 8)

- `GET /api/stats/me`: aggregates, median, recent sessions. Tests with known fixtures, including the empty user.
- Dashboard: stat tiles and an SVG trend line.
- History list with pagination; session detail with its attempts.

## M6: Hardening and polish (Day 9)

- Loading, empty and error states. 401 handling (redirect to login). Timing disclaimer on the play page.
- Unity visual polish within the shapes-and-text constraint.
- README: overview, architecture diagram, local setup, screenshots.
- Pass through the docs to match the implementation.

## M7: Deployment (Day 10+). Blocked until the cost decision

**Prerequisites, all needing your decision**

- AWS account eligibility: Free plan credits or legacy free tier.
- Acceptable monthly cost: RDS or Postgres in a container.
- DNS record for the subdomain.
- Approval to commit the production Unity build.

**Work**

- Production compose file, Caddyfile (TLS, static files, `/api` proxy, WebGL compression headers).
- Choose the production compression format.
- Image builds to GHCR. Deploy workflow using GitHub OIDC and SSM.
- Migrations as a one-off step. Smoke test.
- AWS Budgets alert at $1, created **before** any other resource.

## Backlog (explicitly out of the MVP)

- Token revocation (`token_version`)
- Login rate limiting
- Password reset
- Leaderboards
- Configurable attempt count
- GameCI Unity builds
- CloudFront / S3 hosting
- Account deletion UI
