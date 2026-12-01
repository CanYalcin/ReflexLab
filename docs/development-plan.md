# Reflex Lab: Development Plan

- **Target:** a working MVP locally within ~2 weeks. Deployment follows, gated on cost approval.
- **Team:** one developer, assisted by Claude Code.
- **Scope:** only what is listed here. Anything else goes to the backlog at the end.

## Status

| Milestone | Days | Status |
|---|---|---|
| M0 Foundations (docs, repo hygiene, local Postgres) | 0 | ✅ Done (2026-12-01) |
| M1 Walking skeleton and integration spike | 1–2 | ✅ Done (Part A `c312bcb`, Part B `32c95d6`; merged in PR #1) |
| M2 Authentication | 3 | ✅ Done (`44b82bf`; merged in PR #2) |
| M3 Unity game | 4–5 | ✅ Done (`174b347`; manual gameplay review passed; merged into `main` in PR #3 as merge commit `f39cb91`) |
| M4 Sessions end to end | 6–7 | ⏭ Next: not started, awaiting approval ([handoff](#m4-sessions-end-to-end-next)) |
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

- uv project pinned to Python 3.13. Dependencies as listed in [architecture.md §8](architecture.md#8-backend).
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

**Delivered (M3)**

- `ReflexLab.Core` (no UnityEngine references): `ReactionTest`, `AttemptResult`, `IClock`, `IRandomSource`/`SystemRandomSource`, `SessionResultSerializer`.
- `ReflexLab.Runtime`: `GameController`, `GameView` (UI built in code), `GameBridge`, `UnityClock`, event sinks. Scene `Assets/_Project/Scenes/Game.unity` (the only build scene).
- Found during browser testing and fixed: input is ignored, and `ready` is delayed, until Unity's splash screen finishes.
- TextMeshPro Essential Resources imported (vendor files, `.gitattributes` exception).
- React: `game/sessionResult.ts` (v1 parser, summary), `game/playSession.ts` (play state above the route), `pages/PlayPage.tsx` (result table, "Play again").
- Tests: Unity EditMode 37, frontend 58 (backend unchanged at 87). Manual gameplay review passed: Ready screen, false starts, valid times, timeouts, 5 attempts, summary, Play again, persistent instance across navigation, mouse and Space.
- Not verified in a browser: touch input. It uses the same `<Pointer>/press` binding as the mouse.

## M4: Sessions end to end (next)

**Status:** not started. Work begins only after explicit approval, on a new branch from an up-to-date `main` (suggested name: `m4/end-to-end-sessions`). The open questions below are agreed first.

**Goal:** register or log in, play 5 attempts, and see the session saved in PostgreSQL, through the real browser flow.

### Confirmed requirements

From the user's M4 scope and the approved architecture and contract:

- React **login and registration pages**, integrated with the existing M2 endpoints (`POST /api/auth/register`, `/login`, `/logout`, `GET /api/auth/me`; cookie-based, same origin).
- **Send completed Unity results to the backend**: the validated SessionResult v1 from `sessionCompleted`, posted as `POST /api/sessions` with a client-generated UUID `id` ([contract §4](api-contract.md#post-apisessions), [§6.3](api-contract.md#63-react-responsibilities-on-sessioncompleted)).
- **Persist sessions in PostgreSQL**: Alembic migration for `test_sessions` and `reaction_attempts` exactly as in [architecture §7](architecture.md#7-data-model) (client UUID as idempotency key, D7; `text` + CHECK outcome, D8; structural constraints in the DB, rule ranges in the API, D9).
- `POST /api/sessions` semantics from the contract:
  - schema v1 validation (exactly 5 attempts, indexes 1–5, `reactionMs` rules, delay range);
  - 201 for new, 200 for an idempotent replay by the same user, 409 for another user's id;
  - authentication required; Origin check applies.
- **Connect the flows**: authentication → gameplay → session persistence, end to end locally.
- **Play-flow state above the route (D19):** the session result and the pending submission live above route level (in `game/playSession.ts`, like the Unity instance), so they survive in-app navigation away from and back to `/play`. Whether a pending submission must also survive a full page reload is open question 4.
- **Constraints that still apply:** Unity stays a pure game client (no auth or API in Unity); the persistent Unity instance (D19) and the bridge contract are unchanged; no new dependencies without justification; zero cost.

### Already in place (do not rebuild)

- Backend auth: `app/security.py` (`current_user`, cookie helpers, Origin middleware), `app/routers/auth.py`, migration `0002_users`.
- Frontend: `api/client.ts` (fetch wrapper, `ApiError`), `game/sessionResult.ts` (the same v1 rules React must check before submitting), `game/playSession.ts` (play state above the route; the natural place for a pending submission), `game/unityHost.ts` (persistent instance; unchanged).
- Placeholder routes: `/login`, `/register`, `/`, `/history`, `/history/:id` (`pages/placeholders.tsx`).

### Open questions (to agree before implementation)

1. **Access to `/play` when logged out:** require login before playing (redirect to `/login`), or allow anonymous play and ask to log in before saving?
2. **A result completed while logged out, or with an expired session (401 on submit):** keep the pending result, ask to log in, then submit with the same id? Or discard it?
3. **Retry policy for `POST /api/sessions`:** automatic retries (how many, backoff) versus a manual "Retry" button. The contract only fixes "retry with the same id on network error or 5xx".
4. **Survival across reloads:** does a pending submission survive a full page reload (for example in `sessionStorage`), or only client-side navigation, as today?
5. **Auth UI details:**
   - redirect target after login and registration;
   - header showing the logged-in email and a logout button;
   - client-side form validation mirroring the API (email format, password 8–128);
   - how 409 and 422 errors are displayed.
6. **Endpoint scope:** do `GET /api/sessions` (list, paginated) and `GET /api/sessions/{id}` ship in M4 (as originally planned, with backend tests) or move to M5 together with the history UI?
7. **Auth state source:** a React context populated from `GET /api/auth/me` on load (planned `AuthContext` / `RequireAuth`). Confirm, and confirm that no token is ever readable from JS (the HttpOnly cookie stays the only credential).
8. **Saved-result display:** keep the M3 result table and add a saved/failed status, or redesign the post-session view (statistics belong to M5)?

### Planned tests (refine once the questions are settled)

- **Backend:**
  - every v1 validation rule;
  - 201, idempotent 200 and foreign-id 409;
  - 401 without a cookie and 403 without Origin;
  - DB constraints and the migration round trip;
  - list and detail ownership (404 for foreign sessions) and pagination, if those endpoints are in scope.
- **Frontend:** auth context and route-guard behaviour; login and register forms and error states; submission with the same id on retry; pending state across navigation.
- **Unity:** no changes expected; the existing 37 EditMode tests must keep passing.
- **End to end (real browser):** register → play 5 attempts → session saved (row in `test_sessions` with 5 `reaction_attempts`) → logout and login → still present. Persistent Unity instance behaviour unchanged.

### Immediate next steps (after approval)

1. Agree the scope and resolve the eight open questions above (one short design proposal). No implementation branch exists before this is agreed.
2. `git switch main && git pull --ff-only`, verify a clean tree, create the M4 branch.
3. Backend first (migration, models, schemas, `POST` sessions, and `GET` endpoints only if open question 6 confirms they belong in M4, tests), then frontend (auth pages and context, submission flow), then the browser end-to-end check.
4. Stop for review before committing.

**🎯 Milestone: full local flow.** Register → play 5 attempts → session saved → visible in the database.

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
