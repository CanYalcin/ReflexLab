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
| M4 Sessions end to end | 6–7 | 🔍 Implemented on `m4/end-to-end-sessions` (design `320bf68`); awaiting review ([plan](#m4-sessions-end-to-end-days-67)) |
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

## M4: Sessions end to end (Days 6–7)

**Status:** design agreed with the user and committed (`320bf68`, 2026-12-01); implemented on branch `m4/end-to-end-sessions`, awaiting review. See **Delivered (M4)** at the end of this section.

**Goal:** play as a guest or logged in, save the completed session permanently in PostgreSQL under the player's account, and see whether it was saved, through the real browser flow.

### Agreed decisions

Recorded as D22 (play flow, pending submission and storage) and D23 (client auth state) in [architecture §12](architecture.md#12-decision-log). The exact client behaviour is in [contract §6.3](api-contract.md#63-react-responsibilities-on-sessioncompleted).

**Scope**

- React **login and registration pages** on `/login` and `/register`, using the existing M2 endpoints.
- `POST /api/sessions` with the Alembic migration for `test_sessions` and `reaction_attempts`, exactly as in [architecture §7](architecture.md#7-data-model) (D7, D8, D9).
- **Out of scope, moved to M5:** `GET /api/sessions` (list) and `GET /api/sessions/{id}` (detail), the history UI, and `RequireAuth` for the `/history` routes.
- Unity is unchanged: no C#, scene, package or build changes. The bridge contract and D19 stay as they are.

**Where play data lives**

| Storage | Responsibility |
|---|---|
| PostgreSQL | Permanent storage of successfully saved sessions and their reaction attempts, each owned by a user account. The only source of truth for saved results |
| `sessionStorage` | Temporary storage of one pending (unconfirmed) submission: its UUID, result payload, owner user id and minimal submission state (`pending`, `failed`, or `rejected` with its HTTP status code). Removed as soon as the server confirms the save |
| React in-memory play state (`game/playSession.ts`) | The current result summary and UI state (submission status) during the application's lifetime, above the route like the Unity instance (D19) |

- A successful submission removes the pending **browser** record, never the PostgreSQL record.
- A saved result is never kept in `sessionStorage` as a substitute for the database. After a full page reload M4 does not show it again; it stays in PostgreSQL and becomes visible through the M5 history endpoints.
- `sessionStorage` never holds a token, cookie value or other credential.

**Play flow (D22)**

- **Authenticated player:** results are saved automatically, without a manual save. On a valid `sessionCompleted`:
  1. generate a client UUID;
  2. write the pending submission (UUID, payload, owner user id = the current user, state `pending`) to `sessionStorage`, before any request;
  3. send `POST /api/sessions` automatically;
  4. the backend stores the session and its 5 reaction attempts in PostgreSQL, owned by the user identified by the auth cookie;
  5. `201` (created) or `200` (already saved, returned idempotently) both mean the result is saved;
  6. remove the pending submission from `sessionStorage`. The summary stays in the in-memory play state, marked *Saved*, while the user navigates within the app.
- **Guest:** `/play` needs no login. The completed result is kept as a pending submission without an owner, in `sessionStorage` and in memory. Nothing is sent while the user is unauthenticated. The play page offers *Log in or register to save it*. After login or registration, the pending submission is bound to that user (owner id set) **before** its first request, then submitted through the normal flow with the same UUID and payload.
- **Auth state not resolved yet.** Nothing is submitted while the auth state is `unknown` or `unavailable`; guest play stays available. The result is kept as a pending submission without an owner until the state is known:
  - `authenticated`: bound to that user before its first request, then submitted automatically;
  - `anonymous`: kept pending until the user logs in or registers;
  - `unavailable`: the play page says the server can't be reached and offers a **Retry** that runs `/api/auth/me` again. `unavailable` is never treated as `anonymous`: it does not show the guest "log in to save" prompt.
- **One pending submission at a time, never silently replaced.** A new game starts only through an explicit action that resolves the current result:
  - **"Play again"** once it is saved;
  - **"Discard and play again"** while it is unsaved.

  Within one page load Unity already enforces this: after `Completed` it ignores input until React sends `StartNewSession`, which only these two buttons send. After a reload a fresh Unity instance would start in `Idle` and accept input, so if an unconfirmed pending submission is restored, the play page **does not mount the game** until the user saves or discards it. Without a pending submission, the game is shown as usual. No Unity change is needed.
- **Persistence state on the play page.** The existing M3 result summary stays, with a status line: *Saving…*, *Saved*, *Not saved: log in or register to save it*, *Could not save* (Retry), or a terminal message (Discard). Statistics and history stay in M5.

**Submission and retries**

- **Request:** `POST /api/sessions` with `{ id, ...result }`, built from the stored pending submission, so every attempt sends the same UUID and payload. One request in flight per tab.
- **Ownership on the server** comes only from the authenticated HttpOnly cookie. The request body has no user field (unknown fields are rejected). The stored owner id is local metadata that only prevents a pending submission from being sent under a different account.
- **Failures keep the pending submission** in `sessionStorage`, with the same UUID, payload and owner id, until it is saved or discarded.
- **Automatic retries:** on a network error, a 10-second request timeout, or any `5xx`, up to 3 retries after 1, 2 and 4 seconds. After that, the state `failed` is stored and the page shows *Could not save* with a manual **Retry**, which runs the same schedule again with the same UUID.
- **No automatic retry:**
  - `401`: the user is now anonymous; the pending submission waits until its owner logs in again, then is resubmitted automatically with the same UUID;
  - `409` or `422`: terminal; the state `rejected` and the status code are stored, and the pending submission is kept with a short explanation until the user discards it;
  - `403`, or **any other unexpected status** (for example `400`, `404`, `413`, or a `2xx` other than `200`/`201`): not treated like a `5xx` and not retried automatically; the state `rejected` and the status code are stored, and the page shows an explanation (a generic one for unexpected statuses) with a manual **Retry** and **Discard**.
  - A new UUID is never generated, and only the status code is stored, never the response body.
- **Stored submission state.** Next to the UUID, payload and owner id, the pending submission keeps only enough state to restore the right screen after a reload without unnecessary requests. No server response body, error text or other sensitive data is stored.

  | Stored state | Meaning | After a page reload |
  |---|---|---|
  | `pending` | Not sent yet, waiting for login, or a request was in flight or waiting between retries, so its outcome is unknown | Sent automatically (one new round) once its owner is authenticated; without an owner, bound to the authenticated user first. Safe even if an earlier request was committed: the same UUID returns `200` |
  | `failed` | Automatic retries exhausted (network error, timeout or `5xx`) | *Could not save* with **Retry** and **Discard**. No request until the user presses Retry |
  | `rejected` + status | Any HTTP status other than `200`/`201`, `401` or `5xx` | The matching explanation; no automatic request. `409` (the id belongs to another account) and `422` (the server rejected the result as invalid): **Discard** only, because the same request would be rejected again. `403` (origin check, a server configuration problem) and unexpected statuses (generic message with the status code): **Retry** and **Discard** |
- **Lost responses:** if the server saved the session but the client timed out, the retry gets `200` with the stored session, which counts as saved (D7). The backend handles two concurrent requests with the same id: the primary-key conflict is caught and the row re-read, returning `200` for the same user and `409` for another.

**Logout, discard and account changes**

- No confirmation dialog on logout.
- **Logout never deletes saved data.** It only calls `POST /api/auth/logout`, which clears the auth cookie. No session or reaction attempt is deleted, no `DELETE` request is sent, and nothing in PostgreSQL changes. Saved sessions stay with their original account and are available again after the next login (history in M5). The MVP has no endpoint that deletes sessions or users.
- **On logout, the client:**
  - clears the summary of an already saved result from the in-memory play state, so another person using the same tab does not see it. This is a UI and privacy decision only: nothing is deleted and no request other than the logout is sent; the session stays in PostgreSQL under its account;
  - keeps a pending submission in `sessionStorage` exactly as it was (UUID, payload, owner, state), bound to its owner if it has one. Unity is **not** reset: it stays in its completed state, which ignores input until `StartNewSession`, so no new result can replace the pending one until it is saved or discarded.
- **`StartNewSession` never starts a game by itself.** It resets Unity to `Idle`, and only the player's own click, tap or Space starts the next session.
- **On the next login:**
  - same account: the pending submission is resubmitted automatically with the same UUID;
  - different account: it is **never** submitted or claimed. The play page says it belongs to another account; the user can log out and back in as that account, or discard it;
  - a guest's pending submission (no owner yet) is bound to whoever logs in, then submitted.
- **Discard** removes only the local pending data (`sessionStorage` and the in-memory state). It never sends a request and never deletes anything in the database. If the server had already committed an earlier request before a timeout, that session stays in PostgreSQL under its owner.
- **Why bind before the first request:** before any request leaves the browser the result cannot exist on the server, so a guest's result can safely go to whoever logs in. After a request has been sent it may already be stored under that account (for example after a timeout), so submitting it under another account could duplicate it or produce a `409`.

**Auth UI**

- Separate `/login` and `/register` pages. The header shows the user's email and **Log out** when authenticated, **Log in** and **Register** when anonymous, and nothing while the state is unknown.
- Client-side validation mirrors the API (valid email; password 8–128 characters). API errors are shown clearly: `401` on login as the form error ("Invalid email or password"), `409` on registration as an email error, `422` mapped to the field in `loc`, network failures as a general error.
- **Redirect back** after login or registration to the previous in-app location, passed in router location state (never a URL parameter, so it cannot become an open redirect; it must start with `/`). Without one, the default is `/play`. An authenticated user visiting `/login` or `/register` is redirected to `/play`.

**Client auth state (D23)**

- A module-level auth store with a `useAuth()` hook built on `useSyncExternalStore`, the same pattern as `unityHost` and `playSession`. No Context provider, no auth library, no client-side token store.
- **States:** `unknown`, `anonymous`, `authenticated` (with the `User`), `unavailable`.
- **Startup:** `GET /api/auth/me` runs once when the app starts (not in an effect, so StrictMode cannot double it), with a 10-second timeout:
  - `200` → `authenticated`;
  - `401` → `anonymous`;
  - a network error, timeout or `5xx` → `unavailable`.
- **`unavailable`:** the header shows "Can't reach the server" with a **Retry** button that runs `/me` again. A pending submission shows the same message and Retry, and is not submitted. `unavailable` is never treated as `anonymous`. There is no automatic retry loop. The login and register pages stay usable, and a successful login or registration sets `authenticated` directly. Guest play still works.
- **Changes:** login and registration set `authenticated` from the response body (no extra `/me`). Logout sets `anonymous` after the `204`; if the request fails, the state is kept and an error is shown. A `401` from `POST /api/sessions` sets `anonymous`. There are no expiry timers or polling: JavaScript cannot see the cookie's expiry, so expiry is detected by the next `401`.
- **The token never reaches JavaScript.** The HttpOnly cookie is the only credential. The client never reads `document.cookie`, never sends an `Authorization` header, and stores nothing auth-related. SameSite=Strict, `Path=/api` and the single origin need no client changes (no CORS, no `credentials: 'include'`).

**Backend rules (contract §4)**

- `POST /api/sessions`: authentication and the Origin check required; the session is owned by the authenticated user; `201` new, `200` idempotent replay returning the stored session unchanged, `409` for another user's id.
- **Strict validation:** numbers must be JSON integers (strings, floats such as `241.0` and booleans are rejected), `schemaVersion` is the literal `1`, and unknown fields (including any user id) are rejected, all with `422`.
- **Summary values** in `SessionDetail` are computed from the stored attempts, never stored (architecture §7). `averageMs` is rounded **half up** to 1 decimal, as in the frontend, by one reusable helper that M5's statistics reuse. Python's `round()` is not used (it rounds half to even: `244.25` → `244.2`).
- **No deletion endpoint.** M4 adds no `DELETE` route; saved sessions are permanent in the MVP.

### Already in place (do not rebuild)

- Backend auth: `app/security.py` (`current_user`, cookie helpers, Origin middleware), `app/routers/auth.py`, migration `0002_users`.
- Frontend: `api/client.ts` (fetch wrapper, `ApiError`), `game/sessionResult.ts` (the v1 rules and the summary with half-up rounding), `game/playSession.ts` (play state above the route), `game/unityHost.ts` (persistent instance; unchanged).
- Placeholder routes: `/login`, `/register`, `/`, `/history`, `/history/:id` (`pages/placeholders.tsx`). Login and Register become real pages in M4; the others stay placeholders until M5.

### Planned tests

- **Backend:**
  - every v1 validation rule, including the strict cases (string, float and boolean numbers, unknown fields such as a `userId`, `schemaVersion` 2);
  - `201` with the session and 5 attempts written under the cookie's user; idempotent `200` returning the stored session and ignoring the new body; `409` for another user's id;
  - the concurrent-insert path (an existing row: `200` for the same user, `409` for another);
  - `401` without a cookie, `403` without Origin;
  - logout leaves saved sessions untouched: save, log out, log in again, the rows are still there and a replay returns `200`;
  - database constraints (`ck_reaction_attempts_outcome`, `ck_reaction_attempts_reaction_ms_presence`, `uq_reaction_attempts_session_id_attempt_index`, cascade from session to attempts) and the migration upgrade and downgrade;
  - the rounding helper at `.25` and `.75`.
- **Frontend:**
  - auth store: `/me` returning `200`, `401`, `5xx` and a network error; one `/me` call under StrictMode; Retry from `unavailable`; `unavailable` is not `anonymous`; login, registration and logout transitions; a `401` on submit sets `anonymous`;
  - login and register pages: validation, `401`/`409`/`422`/network error display, redirect back with and without a previous location, default `/play`;
  - submission (fake timers): automatic submission for an authenticated player; the retry schedule; the same UUID and body on every attempt; one request in flight; a timeout followed by `200` counts as saved; `409`/`422` are terminal; `403` and unexpected statuses are not retried automatically but can be retried manually; `401` waits for the owner and resubmits;
  - pending submission: written to `sessionStorage` with its owner id and state before the first request; **removed after `201` or `200`**; kept after failures and timeouts; restored after a reload only while unconfirmed; corrupt data dropped; the game is not mounted while a restored pending submission is unresolved; "Play again" and "Discard and play again"; no credentials or server response bodies in storage;
  - restored state: `pending` is resubmitted with the same UUID; `failed` shows Retry and sends nothing until pressed; `rejected` shows its explanation and sends nothing (`409`/`422` Discard only, `403` and unexpected statuses Retry and Discard);
  - unresolved auth: nothing is submitted while `unknown` or `unavailable`; once `authenticated`, the unbound submission is bound, then sent; `anonymous` keeps it pending;
  - owner binding: a guest's pending submission is bound before its first request; logout keeps a pending submission, clears a saved summary from memory and sends no request other than `POST /api/auth/logout`; the same account resubmits; another account never submits; discard sends no request.
- **Unity:** no changes; the existing 37 EditMode tests must still pass.
- **End to end (real local browser):**
  - guest plays 5 attempts → "Log in to save" → registers → redirected to `/play` → saved;
  - logged-in player → saved automatically, and `sessionStorage` holds no pending submission afterwards;
  - reload while unsaved → the pending submission is restored and the game stays hidden until it is saved or discarded; after exhausted retries (API stopped), a reload shows Retry without sending a request;
  - the API restarted without `JWT_SECRET` (expired session) → `401` → login → saved with the same UUID;
  - logout → login again → the saved sessions are still in the database;
  - each save confirmed in the database (one `test_sessions` row, 5 `reaction_attempts`, the right `user_id`);
  - the persistent Unity instance behaves as before.

### Implementation sequence

1. **Documentation** (this change): the agreed design in this plan, the contract and the architecture (D22, D23). Review before any code.
2. **Backend:**
   1. migration `0003_sessions`, models `TestSession` and `ReactionAttempt`;
   2. strict request schemas and the `SessionDetail` response, with the half-up summary helper;
   3. `routers/sessions.py` with `POST /api/sessions` (create, replay, conflict, concurrent insert);
   4. backend tests; ruff and pytest green.
3. **Frontend auth:** `api/auth.ts`, the auth store and `useAuth()`, the header, the login and register pages with validation, error display and redirect back; their tests.
4. **Frontend submission:** `api/sessions.ts`; the pending submission, retries, `sessionStorage` and owner binding in `game/playSession.ts`; the status line, buttons and game gating in `PlayPage`; their tests.
5. **Validation:** every suite in the `CLAUDE.md` validation table, then the real-browser end-to-end check above.
6. **Review gate:** a report, then stop. Nothing is committed or pushed without the user's approval.

**Delivered (M4)**

- Backend: migration `0003_sessions`; models `TestSession` and `ReactionAttempt` (constraint names follow the project's naming convention, as in architecture §7); strict `SessionCreate` and `SessionDetail` schemas; `app/stats.py` (half-up rounding, per-session summary); `POST /api/sessions` in `app/routers/sessions.py`. Replays and concurrent duplicates share one code path: the insert is always attempted and a primary-key conflict re-reads the stored row (`200` same owner, `409` otherwise).
- Frontend: `api/auth.ts`, `api/sessions.ts` (10-second timeout in `api/client.ts`); `auth/authStore.ts` (`useAuth`, four states), `auth/credentials.ts`, `auth/redirect.ts`; `pages/AuthPages.tsx` (login, register), `components/AuthNav.tsx` (header); `game/pendingSubmission.ts` (the `sessionStorage` record); `game/playSession.ts` (pending submission, retries, owner binding, restore); `pages/PlayPage.tsx` (status line, buttons, game gating). No new dependencies; Unity unchanged.
- Tests: backend 143 (87 before), frontend 186 in 13 files (58 before), Unity EditMode 37 (unchanged).
- Refined during review: unexpected HTTP statuses (anything other than `200`/`201`, `401`, `403`, `409`, `422` and `5xx`) are no longer retried automatically like a `5xx`; they are stored as `rejected` with their status code and offer a manual Retry and Discard. Logout with an unresolved pending submission keeps it untouched and does not reset Unity (tests added for both).
- Verified locally:
  - live API: 8 concurrent `POST`s with one UUID gave one `201` and seven `200`s; another user got `409` each time; one session row with 5 attempts;
  - real browser (headless Chromium, the M3 Development Build): all six end-to-end scenarios above, each confirmed in PostgreSQL. A guest's result was saved with the same UUID after registration; a logged-in result was saved automatically with no record left in `sessionStorage`; logout cleared the summary, sent only `POST /api/auth/logout` and left the rows untouched; after a reload the game stayed unmounted until the restored result was saved; an expired session (API restart) got `401` and the same UUID was saved after login; with the API stopped, 4 attempts then `failed`, a reload sent no request, another account never submitted the result, and its owner saved it with the same UUID.

**🎯 Milestone: full local flow.** Register → play 5 attempts → session saved → visible in the database.

## M5: Statistics and history (Day 8)

- `GET /api/sessions` (paginated list) and `GET /api/sessions/{id}` (detail), moved from M4. Tests: ownership (a foreign session returns `404`), pagination, ordering.
- `GET /api/stats/me`: aggregates, median, recent sessions, reusing M4's half-up rounding helper. Tests with known fixtures, including the empty user.
- Dashboard: stat tiles and an SVG trend line.
- History list with pagination; session detail with its attempts.
- `RequireAuth` for `/history` and `/history/:id`, redirecting to `/login` and back (moved from M4).

## M6: Hardening and polish (Day 9)

- Loading, empty and error states. A pass over 401 handling on every page (M4 covers the play flow, M5 the history routes). Timing disclaimer on the play page.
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
