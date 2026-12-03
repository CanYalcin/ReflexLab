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
| M4 Sessions end to end | 6–7 | ✅ Done (design `320bf68`, merged in PR #5; code `8fd05eb`, merged into `main` in PR #6 as merge commit `5b3fb76`; manual acceptance tests passed) |
| M5 Statistics and history | 8 | ✅ Done (design `dcc234b`, merged in PR #7; code `4b4caaa`, merged into `main` in PR #8 as merge commit `ff275a3`) |
| M6 Visual polish, UX and error handling | 9 | ✅ Done (design `e01ffe0`, merged in PR #9; code `f10bc85`, merged into `main` in PR #10 as merge commit `9029770`) |
| M7 Deployment | 10+ | 📝 Stages 1–4 merged (PR #11, #12, #13, #14); preview deployed, M7.5 acceptance passed (stage 6); stage 7 in progress: production backend Live, database at `0003`, production Worker not deployed yet, production deployment disabled pending launch approval ([plan](#m7-deployment-day-10)) |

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

**Status:** ✅ done. Design `320bf68` (merged in PR #5) and implementation `8fd05eb` (merged in PR #6, 2026-12-01); the user's manual acceptance tests passed. See **Delivered (M4)** at the end of this section.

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

**Status:** ✅ done. Design `dcc234b` (merged in PR #7) and implementation `4b4caaa` (merged in PR #8 as merge commit `ff275a3`, 2026-12-02). See **Delivered (M5)** at the end of this section.

**Goal:** a logged-in user sees their statistics and trend on the dashboard, browses their saved sessions page by page, and opens any session to see its attempts. Guests keep playing freely and never see private data.

### Agreed decisions

Recorded as D24 in [architecture §12](architecture.md#12-decision-log). The API is defined in [contract §4](api-contract.md#4-endpoints) and stays the source of truth.

**Scope**

- Backend: `GET /api/sessions` (paginated list), `GET /api/sessions/{id}` (detail) and `GET /api/stats/me`, exactly as in the contract.
- Frontend: the real dashboard (`/`), the history page (`/history`), the session detail page (`/history/:id`), `RequireAuth`, and a small "View session" link after a save on the play page.
- Database: the existing `test_sessions` and `reaction_attempts` tables and the existing index `ix_test_sessions_user_id_created_at`. **No migration and no schema change.** Existing data is neither altered nor deleted.
- Unity is unchanged. No new dependencies.

**API rules (contract §4)**

- All three endpoints require authentication and return **only the caller's data**. As `GET` requests they have no Origin check.
- **Ordering** of the history is deterministic: `created_at DESC, id DESC`, so pages stay stable even when two sessions share a timestamp.
- **Pagination:** `limit` 1–100 (default 20) and `offset` ≥ 0 (default 0); values outside these ranges return `422`. An offset past the end returns `items: []` with the real `total`.
- **Ownership:** a session that belongs to another user and a session that does not exist return the **same** `404` (status and body). An id that is not a UUID returns `422`.
- **No stored aggregates** (architecture §7): every summary and statistic is computed from the stored attempts when it is read.

**Metric definitions**

- `reaction_ms` is set exactly when the outcome is `valid` (database constraint), and SQL aggregates ignore `NULL`, so every reaction statistic covers valid attempts only.
- **Best:** the minimum reaction time over all valid attempts.
- **Average:** the mean of **all valid attempts across all sessions**, weighted by attempt. Never an average of session averages.
- **Median:** the median (`percentile_cont(0.5)`) of all valid attempts.
- **Outcome counts** (`validCount`, `falseStartCount`, `timeoutCount`) and `attemptCount` cover all attempts.
- **Valid rate** (dashboard only): `validCount / attemptCount`, shown as a whole percentage; `0%` when there are no attempts (no division by zero).
- **Rounding:** averages and medians are rounded half up to 1 decimal by M4's `round_half_up`. SQL returns the exact values (`avg` as `numeric`); Python rounds them. Per-session summaries reuse M4's `summarize` and `to_detail`, so the same session shows the same average in the list, the detail and `recentSessions`.

**Dashboard (`/`, public)**

- **Guests** see a short introduction, a **Play** button and links to log in or register. They never request or see statistics.
- **Authenticated users** see their statistics from `GET /api/stats/me`:
  - tiles: sessions played, best, average, median, valid rate, and the outcome counts (valid, too early, too slow); `—` where a value is `null`;
  - the **trend chart** of their 20 most recent sessions;
  - a link to the history.
- While the login state is `unknown` the dashboard shows "Checking your login…"; when it is `unavailable`, "Can't reach the server" with a Retry. Neither is treated as a guest.
- The "API: ok · Database: ok" health line is **removed** from the UI. `GET /api/health` stays unchanged for readiness checks, development and CI.

**Trend chart**

- A small hand-written SVG line chart, no chart library: the per-session averages of the 20 most recent sessions, oldest → newest (`recentSessions`).
- A session without valid attempts (`averageMs: null`) leaves a **gap** in the line; an isolated point is drawn as a dot.
- **Responsive:** a `viewBox` scaled to the container width. **Accessible:** `role="img"` with a text summary (for example "Average per session, last 12 sessions, from 231 to 287 ms"), plus the values as a visually hidden list. Minimal decoration: the line, points and the minimum and maximum labels.
- With no valid session yet, a short message replaces the chart.

**History (`/history`, login required)**

- A table, newest first: date and time (browser timezone), valid attempts out of 5, best, average, false starts and timeouts. Each row links to its detail page.
- **Pagination:** a fixed page size of 20; the page number is in the URL (`?page=N`, offset `(N−1) × 20`), with **Previous** and **Next** buttons and a range such as "Sessions 21–40 of 42".
  - An invalid page number (missing, not a positive integer) resolves to page 1.
  - A valid page beyond the last shows "No sessions on this page" with a link to page 1.
- **Empty history:** "No saved sessions yet" with a link to Play.
- Opening a session keeps the history location (`/history?page=N`) in router state; the detail page's **Back to history** returns to that page. The browser's back button works naturally because the page is in the URL.

**Session detail (`/history/:id`, login required)**

- Date and time, the summary line in the play page's format, and the attempts table (number, outcome, reaction, delay). The M3 table becomes a shared component used by both pages.
- **Not found** (`404`, including another user's session): "Session not found" with a link to the history. An id that is not a UUID shows the same message without a request.

**`RequireAuth` and redirects**

| Auth state | `RequireAuth` shows |
|---|---|
| `unknown` | "Checking your login…" (no redirect) |
| `unavailable` | "Can't reach the server" with Retry; **not** a redirect, because `unavailable` is never treated as `anonymous` (D23) |
| `anonymous` | a redirect to `/login`, keeping the protected location (path and query) as the redirect target |
| `authenticated` | the page |

- After login or registration the user returns to that protected location (M4's `redirectTarget`).
- **Logout on a protected page** (`/history`, `/history/:id`): the auth state becomes `anonymous` as in M4, `RequireAuth` redirects to `/login` with the protected location as the target, and a later login returns there. The protected page unmounts, so its data is discarded and never shown while anonymous.
- A `401` while loading data calls `authStore.markAnonymous()`, which leads to the same redirect.

**Loading and error states**

- Loading: "Loading…" (`role="status"`).
- Network error, timeout (10 s, as in M4) or `5xx`: "Couldn't load …" with a **Retry**.
- Data is fetched with the existing `apiFetch` and one small hook with an abort on unmount; no data-fetching library.

**After a save (play page)**

- Next to "Saved to your account.", a small **View session** link to `/history/{sessionId}`. The confirmation stays as it is; the link is not visually dominant.

### Already in place (do not rebuild)

- Backend: `app/routers/sessions.py` (`POST`, `to_detail`), `app/stats.py` (`round_half_up`, `summarize`), `app/schemas.py` (`SessionDetail`), the M4 models and migration `0003_sessions`, `current_user`.
- Frontend: `api/client.ts` (`apiFetch` with timeout), `auth/authStore.ts` (four states, `markAnonymous`), `auth/redirect.ts` (`redirectTarget`), `components/AuthNav.tsx`, `pages/PlayPage.tsx` (result table and summary).
- Placeholders to replace: `DashboardPage`, `HistoryPage`, `SessionDetailPage` in `pages/placeholders.tsx`.

### Planned tests

- **Backend:**
  - list: `401` without a cookie; ordering `created_at DESC, id DESC` including equal timestamps; `limit`, `offset` and `total`; `422` for `limit` 0 and 101 and `offset` −1; an empty history; an offset past the end; another user's sessions never appear;
  - detail: found (equal to the `POST` response); another user's session and a missing one return identical `404` responses; a non-UUID id returns `422`;
  - stats: known fixtures (the contract example); the empty user; median with odd and even counts; half-up rounding at `.25` and `.75`; the average weighted by attempt, not by session; `recentSessions` capped at 20 and ordered oldest → newest; `null` average for a session without valid attempts; other users' data excluded;
  - consistency: one session's average is identical in the list, the detail and `recentSessions`.
- **Frontend:**
  - `RequireAuth` in all four states, including the redirect target and the return after login;
  - logout on a protected page redirects to `/login` and returns after login, without showing protected data;
  - history: loading, empty, rows, `?page` handling (invalid → 1, beyond the last → empty-page message), Previous/Next, the range text, error with Retry, `401` → anonymous, the history location kept for Back;
  - detail: found, `404`, a non-UUID id without a request;
  - dashboard: guest view without a stats request, unknown and unavailable states, tiles, valid rate with zero attempts, the health line gone;
  - trend chart: gaps for `null`, an isolated point, the accessible summary, no chart for no data;
  - play page: the View session link after a save only;
  - API functions: query strings and error handling.
- **Unity:** no changes; the 37 EditMode tests must still pass.
- **Manual (user), with Beekeeper Studio for the database:**
  - play a few games, then compare the dashboard tiles and the trend with read-only SQL;
  - history order and the detail against the attempts table;
  - pagination through the API in the address bar (for example `/api/sessions?limit=2&offset=2`) or with more than 20 sessions;
  - logged out, `/history` redirects to login and returns after login; logout on `/history` does the same;
  - another account sees none of the first account's sessions, and a pasted detail URL of another account shows "Session not found";
  - with the API stopped, the error state and Retry.

### Implementation sequence

1. **Documentation** (this change): the agreed design, the contract clarifications and D24. Review before any code.
2. **Backend list and detail:** `SessionSummary` and `SessionPage` schemas (`SessionDetail` extends the summary; the wire format is unchanged), the two `GET` routes with ownership and pagination, their tests.
3. **Backend statistics:** `routers/stats.py`, the SQL aggregates rounded by `round_half_up`, the `Stats` schema, its tests; ruff and pytest green.
4. **Frontend data layer and routing:** the `GET` functions in `api/sessions.ts` and a new `api/stats.ts`, the data-loading hook, `RequireAuth`, the route wiring; their tests.
5. **Frontend history and detail:** the history page with pagination, the detail page, the shared attempts table; their tests.
6. **Frontend dashboard:** the guest and authenticated views, the tiles, the trend chart, removal of the health line (the now unused `HealthStatus` component, its test and `api/health.ts` go with it), the View session link on the play page; their tests.
7. **Validation:** every suite in the `CLAUDE.md` validation table, a real-browser end-to-end check, and a manual test guide with Beekeeper Studio queries.
8. **Review gate:** a report, then stop. Nothing is committed or pushed without the user's approval.

**Delivered (M5)**

- Backend:
  - `GET /api/sessions` and `GET /api/sessions/{id}` in `app/routers/sessions.py`: caller-only queries ordered `created_at DESC, id DESC`, `limit`/`offset` validated by FastAPI (`422`), attempts loaded with `selectinload`, the same `404` for foreign and missing sessions. `to_summary` (shared by the list and `to_detail`) reuses M4's `summarize`.
  - `GET /api/stats/me` in `app/routers/stats.py`, with the aggregation in `app/stats.py` (`user_stats`): two SQL queries (`count … FILTER`, `min`, `avg`, `percentile_cont(0.5)`; the 20 most recent per-session averages), rounded by `round_half_up`.
  - Schemas `SessionSummary` (parent of `SessionDetail`, wire format unchanged), `SessionPage`, `RecentSession`, `Stats`. No migration; the database stays at `0003`.
- Frontend:
  - `api/sessions.ts` (`listSessions`, `getSession`, `HISTORY_PAGE_SIZE`), `api/stats.ts`, `api/useApiResource.ts` (one request per key, abort on unmount or key change, manual retry, `401` → anonymous). `apiRequest` now combines the 10-second timeout with a caller's abort signal.
  - `auth/RequireAuth.tsx`; `pages/DashboardPage.tsx` (guest and personal views), `pages/HistoryPage.tsx`, `pages/SessionDetailPage.tsx`, `pages/NotFoundPage.tsx`; `components/TrendChart.tsx`, `components/AttemptsTable.tsx` (shared with the play page), `components/StatusMessages.tsx`; `format.ts`.
  - The play page shows **View session** after a save (the play state now carries the session id).
  - Removed: `pages/placeholders.tsx`, `components/HealthStatus.tsx` and its test, `api/health.ts` (`GET /api/health` itself is unchanged).
- Tests: backend 172 (143 before), frontend 225 in 17 files (186 before), Unity EditMode 37 (unchanged). No new dependencies.
- Verified locally:
  - live API with seeded test accounts (`e2e-m5-…`): statistics equal to an independent calculation and to read-only SQL on every field (including a half-up average and a median ending in `.5`); `recentSessions` capped at 20, oldest first, with a gap; the API's ordering identical to SQL's `ORDER BY created_at DESC, id DESC`;
  - real browser (headless Chromium): guest dashboard without a statistics request and without the health line; `/history` → login → back; 20 rows on page 1 and the rest on page 2 with the range text; Back from a detail to the same page; a page beyond the last and an invalid page; dashboard tiles, outcome counts and a trend with a gap; another account's session shows "Session not found"; logout on `/history?page=2` → login → back to `/history?page=2`; a real game saved and opened through **View session**; with the API stopped, the error and Retry, and after the restart (expired session) the redirect to login; no `DELETE` request anywhere.

**🎯 Milestone: history and statistics.** Play several games → the dashboard shows the right numbers and trend → the history lists them page by page → each detail matches its game.

## M6: Visual polish, UX and error handling (Day 9)

**Status:** ✅ done. Design `e01ffe0` (merged in PR #9) and implementation `f10bc85` (merged in PR #10 as merge commit `9029770`, 2026-12-02), built in reviewed steps (E1–E4, then N2, N3, README and docs). See **Delivered (M6)** at the end of this section.

**Goal:** the app looks like one coherent product, works at phone, tablet and desktop widths in both themes, is usable by keyboard, and recovers from every error with a clear message and a way forward. This is a polish pass on the M0–M5 app, not a redesign: routes, data, auth and the play flow stay as they are.

### Agreed decisions

Recorded as D25 in [architecture §12](architecture.md#12-decision-log).

**Scope**

- Frontend only: styling, layout, accessibility, error recovery, the theme choice, the session-expired notice, the favicon, the README and a documentation pass.
- **Unchanged:**
  - the REST API, the backend and the database (no migration);
  - the bridge contract and the persistent Unity instance (D19);
  - the play flow and pending submission (D22);
  - the auth states (D23), apart from the `expired` reason below;
  - the M5 metrics and routes (D24).
- **Unity is not modified, rebuilt or reconfigured:** no C#, scene, package, Player Settings or compression changes. Unity-side ideas go to the backlog and need separate approval.
- **No new dependencies.** Everything is CSS custom properties plus a few small React pieces.

**Visual system**

- **Identity:** a measurement instrument, taken from the game itself:
  - the game's dark slate panel (`#1f2430`) is the surface language;
  - the signal green is the single accent (primary buttons, the trend line, focus rings);
  - outcome colours match the game: green for valid, red for too early, amber for too slow.
- **Design tokens:** CSS custom properties in `index.css` for colours (background, surface, text, muted text, border, accent, danger, warning, focus), spacing, radius, font sizes and one shadow, each with a light and a dark value. Components use tokens instead of one-off values.
- **Contrast:** token values meet WCAG AA in both themes: 4.5:1 for text, and 3:1 for UI components and focus rings. Where the raw signal green is too light for text or button backgrounds, a darker shade of it is used.
- **Base styles:**
  - one button style shared by `<button>` and link buttons, in three variants: primary, secondary and quiet;
  - styled inputs and links;
  - cards for grouped content, with thin borders, one radius and one soft shadow.
- **Numbers as the hero:** statistics and reaction times use tabular figures (`font-variant-numeric: tabular-nums`), with the unit (`ms`) smaller than the value. The system font stays, so there is no font download.
- **Outcome chips:** small labelled badges ("Valid", "Too early", "Too slow") in the result view and on the detail page. The text always carries the meaning; colour only reinforces it.
- **Restraint:** no gradients, illustrations or decorative animation. Only short hover and focus transitions, which are switched off under `prefers-reduced-motion`.

**Themes: light, dark and a manual choice**

- Both themes get equal attention in implementation and testing.
- **Default:** follow the operating system (`prefers-color-scheme`).
- **Theme control:** a small labelled control in the header with three choices: **System** (the default), **Light** and **Dark**. It is a native `<select>`, so it needs no custom widget.
- **Storage:**
  - the choice is stored in `localStorage` under one key (`reflexlab-theme`, value `light` or `dark`); System removes the key;
  - this is a display preference only: no session data, result or credential is ever stored there (D22, D23);
  - an invalid value, or a storage error such as a blocked or private-mode store, falls back to System without an error message.
- **Applying the theme:** a `data-theme` attribute on `<html>` sets the token values and `color-scheme`. A few lines of blocking script in the `<head>` of `index.html` apply the stored choice before the first paint, so there is no flash of the wrong theme. If M7 adds a Content Security Policy, this inline script gets a hash entry.
- **The game panel** keeps its own fixed colours in both themes, because Unity draws them.

**Responsive layout**

- **One breakpoint at 640 px** for narrow screens, verified at 360, 390, 820 and 1280 px.
- **No horizontal page scroll at any width.** Wide content scrolls inside its own container only.
- **Header:**
  - at 640 px and below it has two rows: the brand and account controls on top, the navigation below;
  - the email address is truncated with an ellipsis, with the full address in a `title`;
  - nothing in the header wraps awkwardly or overflows.
- **Touch targets:** at least 44 px high on narrow screens.

**Accessibility**

- **Skip link** ("Skip to content") to `<main id="main">`.
- The header `nav` is labelled ("Main"). `NavLink` keeps marking the current page with `aria-current`.
- **Focus:** a visible `:focus-visible` ring, built from tokens, on every interactive element, in both themes.
- **Page titles:** each route sets `document.title` to `<Page> · Reflex Lab`, for example "History · Reflex Lab" or "Session not found · Reflex Lab". The guest dashboard uses "Reflex Lab".
- **Scroll position:** a new navigation (push or replace, including a history page change) scrolls to the top. Back and forward (`POP`) keep the browser's behaviour.
- The semantic structure stays: one `main`, one `h1` per page, real tables for tabular data, and the chart as `role="img"` with its text summary.

**Error handling and recovery**

- **Error boundary** around the routed page content, below the header, so the header and navigation keep working:
  - the fallback reads "Something went wrong", with **Reload page** and **Go to the dashboard**;
  - it resets when the location changes;
  - the error is logged to the console only; no message or stack trace is shown;
  - on `/play` the game component unmounts like any route change, so the Unity host hides and pauses the instance and keeps it (D19).
- **Unity load failure:**
  - a friendly message ("The game couldn't be loaded. Check your connection and try again.") with **Retry**; the raw error goes to the console only;
  - Retry starts a new creation attempt through the existing host, which already clears a failed creation, and the script loader already forgets a failed `loader.js`;
  - there is still never more than one instance.
- **Session-expired notice:**
  - the auth store's `anonymous` state gets an optional `reason: 'expired'`. It is set only when a request made while `authenticated` returns `401`: the data hook's `401`, or the `401` from `POST /api/sessions`. Both already call `markAnonymous()`;
  - the login page then shows "Your session has expired. Log in again to continue." above the form;
  - **no notice** after a deliberate logout, on a startup `/api/auth/me` `401` (which cannot be told apart from never having logged in), or for a guest;
  - the reason is cleared by the next successful login or registration, or by a logout;
  - **unchanged:**
    - network errors, timeouts and `5xx` never make the user anonymous: `/api/auth/me` still sets `unavailable`, and data pages still show their error with Retry;
    - `RequireAuth`'s redirect and return (D24);
    - the pending submission's owner binding (D22);
    - there are no timers or polling (D23).
- **Error copy:** messages say what happened and what to do next. They never show server `detail` strings, stack traces, request URLs or internal identifiers. The only status code shown is the existing one in the play page's generic "unexpected status" explanation (D22).

**401 review across all pages (deferred from M4, done in this design)**

| Where | Behaviour | Result |
|---|---|---|
| Startup `/api/auth/me` | `401` → `anonymous`; network error, timeout or `5xx` → `unavailable` with Retry | Correct, unchanged |
| Login and register | Each of `401`, `403`, `409`, `422` and network errors has its own message | Correct, unchanged |
| Logout | `204`; a network failure keeps the state and shows an error | Correct, unchanged |
| `POST /api/sessions` | `401` → `anonymous`; the pending submission waits for its owner (D22) | Correct; now sets `expired` |
| History, detail, dashboard | `401` → `anonymous`; `RequireAuth` redirects to login and back; the dashboard shows the guest view | Correct; now sets `expired` |
| Header after expiry | Switches to Log in / Register as soon as a request returns `401` | Correct, unchanged |

The only gap found was that an expiry looked the same as a deliberate logout. The notice above closes it.

**Play page**

- **Game container:**
  - 16:9 on wide screens and **4:5 on narrow portrait screens** (640 px wide or less; landscape phones keep 16:9), so Unity's UI (which scales with the screen size, reference 960×540, match 0.5) is readable on phones. This is a frontend change only; the audit verified 4:5 at 390 px with the layout intact;
  - the container is capped to the visible viewport height below the header, shrinking its width to keep its shape, so a landscape phone shows the whole game;
  - no game UI may be cropped in any state: idle, waiting, signal, feedback and completed.
- **Timing disclaimer** (architecture §5), short and muted, below the game: "Reaction times are measured with your browser's clock and include delays from your display, device and input hardware. Use them to compare your own results on the same device, for fun; they are not laboratory-grade measurements."
- **Result view:** a card with the outcome chips, the summary in tabular figures, and a clearer save-status line. The M4 logic, states and buttons are unchanged.

**Dashboard, history and detail**

- **Dashboard:**
  - stat tiles with tabular values and a smaller unit;
  - the outcome counts are kept;
  - the guest view has the same content as a short welcome card with one clear **Play** button.
- **Trend chart** (still hand-written SVG):
  - the chart measures its container width (`ResizeObserver`) and draws in real pixels, so labels stay at a readable 12 px and the line keeps its weight on phones;
  - two or three faint guide lines and a "lower is faster" hint;
  - gaps, the isolated-point dot, the accessible summary and the hidden value list are unchanged.
- **History:**
  - a real `<table>` in a scroll container: the page never scrolls sideways;
  - at 640 px and below:
    - only the date, valid attempts, best and average are visible;
    - the date is short (for example "2 Dec, 14:05");
    - false starts and timeouts stay on the detail page;
  - columns are hidden with CSS, which also removes them from the accessibility tree consistently. The short and long dates are two spans in one `<time>` element, and exactly one is displayed;
  - if the table still overflows, it scrolls inside its container, which is keyboard-focusable and labelled.
- **Detail:** outcome chips in the attempts table and a summary card. The not-found texts get friendlier wording and the same links as before.

**Loading and stability**

- **Unity loading progress (N1, included):**
  - the bar shows the real value from Unity's own `onProgress` callback, which the host already receives. Unity reports download progress up to 90% from the bytes loaded, then 100% when the instance is ready;
  - the page shows a `<progress>` bar with "Downloading the game… N%" (N is the download share: the reported value divided by 0.9), then an indeterminate "Starting the game…" for the final phase; before Unity's first report, an indeterminate "Loading the game…";
  - no fabricated numbers. If a build reports no progress (for example a compressed production build without content lengths), the bar stays indeterminate.
- **Layout stability (N2):**
  - loading states reserve roughly the space of their content (tiles, chart, table), so the page does not jump when data arrives;
  - the game container already reserves its shape.
- **Favicon (N3):** a simple target mark in the signal green (rings around a dot), replacing the plain green circle in `public/favicon.svg`.
- **Deferred:** highlighting the best session in the history or the chart (N4).

**README and documentation (final step)**

- **A new top-level `README.md` for portfolio reviewers:**
  - overview and purpose;
  - main features;
  - the technology stack;
  - a high-level architecture diagram in Mermaid;
  - local development setup;
  - screenshots of the finished app;
  - links to the detailed docs instead of repeating them.
- **Screenshots:**
  - taken only after the UI work is complete, from the real app with a seeded test account;
  - stored in `docs/screenshots/`;
  - a small set: the dashboard and play page at desktop width in both themes, plus history and play on a phone;
  - compressed PNGs of a few hundred KB each at most.
- **Documentation pass:** `CLAUDE.md`, the architecture document, the contract and this plan are updated to match the implementation, including the test counts in the validation table.

### Already in place (do not rebuild)

- `game/unityHost.ts` (the persistent instance, a failed creation retried on the next attach), `game/unityLoader.ts` (forgets a failed `loader.js`, passes `onProgress`), and `game/UnityGame.tsx` (the loading and error status).
- `auth/authStore.ts` (four states, `markAnonymous`), `auth/RequireAuth.tsx`, `api/useApiResource.ts` (`401` → `markAnonymous`), `game/playSession.ts` (`401` → `markAnonymous`).
- `components/StatusMessages.tsx` (`Loading`, `ServerUnavailable`, `LoadError`), `components/TrendChart.tsx`, `components/AttemptsTable.tsx`, `format.ts`.

### Planned tests

- **Frontend (Vitest):**
  - **theme:**
    - System by default;
    - choosing Light or Dark sets `data-theme` and stores it; System removes the key;
    - an invalid stored value and a throwing `localStorage` fall back to System;
    - the head script and the control agree on the stored value;
  - **error boundary:**
    - a throwing page shows the fallback without the error text;
    - the header still works;
    - navigating resets it;
  - **page titles** for every route, including the not-found pages;
  - **scroll reset:** a push navigation scrolls to the top; `POP` does not;
  - **session expired:**
    - a `401` on history while authenticated → login page with the notice;
    - a `401` on `POST /api/sessions` sets `expired`;
    - a deliberate logout, a startup `401` and a guest show no notice;
    - a later login clears it;
    - a network error or `5xx` never sets `anonymous`;
  - **Unity load failure:**
    - a friendly message without the raw error;
    - Retry attaches again and creates at most one instance;
    - progress shows the reported value, and "Starting the game…" at 90% and above;
  - **trend chart:** the `viewBox` follows the measured width (with a `ResizeObserver` stub), and labels keep their size;
  - **history:** both date forms are rendered, with the narrow-screen classes on the false-start and timeout columns;
  - **accessibility:**
    - the skip link targets `main`;
    - the nav is labelled;
    - the theme control has a label;
  - **play page:** the timing disclaimer is present;
  - every existing test keeps passing (225 before M6).
- **Backend:** no changes; 172 tests must still pass.
- **Unity:** no changes; the 37 EditMode tests must still pass.
- **Manual browser acceptance (real browser, both themes, with the theme set by the control and by the OS):**
  - **widths 360, 390, 820 and 1280 px:** no horizontal page scroll on any page, and the header is usable;
  - **play on a phone:**
    - 4:5 and readable;
    - no cropped UI in idle, waiting, signal, feedback and completed;
    - playable by touch;
    - landscape fits the viewport;
    - the instance is kept across navigation (D19);
  - **keyboard only:**
    - the skip link;
    - a visible focus ring on every control;
    - the theme control;
    - play with Space after focusing the game;
  - **history on a phone:** readable without sideways page scrolling; the detail page shows the outcome chips with text;
  - **session expired:** restart the API without `JWT_SECRET`, then trigger a request → the notice on the login page; a deliberate logout → no notice;
  - **failures:**
    - with the API stopped, the error states and Retry;
    - with the Unity build folder temporarily renamed, the load-failure message and Retry;
  - **regressions:**
    - the M4 play flow: guest save after login, automatic save, reload with a pending submission;
    - the M5 history, detail and dashboard values.

### Implementation sequence

1. **Documentation** (this change): the agreed design in this plan, D25 in the architecture document, the related notes in the contract and `CLAUDE.md`, and the fixed M5 status rows. Review before any code.
2. **Design tokens and base styles:** colours, type, spacing, buttons, inputs, links, cards and focus rings, in both themes; then the theme control with its head script and tests.
3. **Responsive app shell:** the two-row header on narrow screens, email truncation, touch targets.
4. **Accessibility:** the skip link, the nav label, focus states, and a check of the semantic structure.
5. **App-wide reliability:** the error boundary, page titles, scroll reset and the session-expired notice, with their tests.
6. **Play page:** the responsive game container, Unity load failure and Retry, loading progress, the timing disclaimer and result styling, with their tests.
7. **Dashboard, history, detail and trend chart:** tiles, the responsive history, outcome chips and the measured chart, with their tests.
8. **Loading stability and favicon.**
9. **Validation:** every suite in the `CLAUDE.md` validation table, plus the manual browser acceptance above at four widths and in both themes.
10. **README, architecture diagram and final screenshots,** then the documentation pass with the final test counts.
11. **Review gate:** a report, then stop. Nothing is committed or pushed without the user's approval.

**Delivered (M6)**

Built in reviewed steps on `m6/polish-and-error-handling`: E1 (tokens, base styles, theme control), E2 (app shell, accessibility, error boundary, titles, scroll reset, session-expired notice), E3 (play page), E4 (dashboard, history, detail), then N2, N3, the README and this documentation pass. Frontend only; no new dependencies; Unity, the WebGL build, the backend and the database are unchanged.

- **Design system:** `index.css` holds design tokens as `light-dark()` custom properties (surfaces, text, accent, outcome colours, focus, spacing, radius, type, shadow), base styles for buttons (primary, secondary, quiet), inputs, links and cards, and a 2 px focus ring. Contrast was checked for every token pair (WCAG AA in both themes).
- **Themes:** `theme/themeStore.ts`, `components/ThemeSelect.tsx` and an inline script in `index.html` that applies the stored choice before the first paint. Theme switches suppress transitions for two frames, so nothing fades between themes.
- **App shell (`shell/`):** `PageErrorBoundary.tsx`, `pageTitle.ts` (`usePageTitle`) and `ScrollToTop.tsx`. Also a skip link, a labelled nav, a two-row header at 640 px and below, email truncation, and 44 px touch targets.
- **Session-expired notice:** an optional `reason: 'expired'` on the auth store's `anonymous` state, set by `markAnonymous()`, and explained on the login page.
- **Play page:**
  - the game is 4:5 on narrow portrait screens and 16:9 otherwise, capped to the viewport height; on short screens the heading is hidden visually;
  - real loading progress (`game/loadingPhase.ts`), and a friendly load failure with Retry through the existing host;
  - the timing disclaimer;
  - a result card with `SessionStats`, outcome chips and a styled save-status box.
- **Data pages:**
  - dashboard tiles with the reaction times first, outcome chips, and the trend in a card;
  - the trend chart is drawn in real pixels (`components/useElementWidth.ts`), with three guide lines and "Lower is faster";
  - the history table lives in a focusable scroll region, with short dates and two hidden columns on narrow screens;
  - the detail page uses `SessionStats` and the chips, with a not-found card that links to the history and to Play.
- **N2:** `components/Placeholders.tsx` reserves the space of the dashboard, the history table and the detail while they load; "Loading…" is still announced. **N3:** `public/favicon.svg`, a signal-green target on the game's slate panel.
- **README:** `README.md` (features, stack, a Mermaid architecture diagram, local setup, tests) with five screenshots in `docs/screenshots/` (32–84 KB each), taken from the real app with a demo account.
- **Deviations from the design, agreed during the step reviews:**
  - the 4:5 shape also requires portrait orientation (landscape phones keep 16:9);
  - the disclaimer wording follows the user's three points;
  - the progress percentage is the download share (Unity's value divided by 0.9);
  - the detail page shows "Session" with the date as a subtitle (a stable heading while loading);
  - the layout test reads `index.css` through Node's `fs`, because Vitest empties CSS imports.
- **Tests:** frontend 296 in 23 files (225 before), backend 172 (unchanged), Unity EditMode 37 (unchanged).
- **Verified locally** (real API and database, headless Chromium, the M3 Development Build):
  - **Layout:** no horizontal page overflow on any page at 360, 390, 820 and 1280 px, in both themes, as a guest and logged in.
  - **The game:** 4:5 on 360/390 px portrait and 16:9 on 820/1280 px and on landscape 844×390 and 640×360, always fully in view, centred and unstretched.
  - **Loading:** real progress (0–99% in steps that never went backwards, then "Starting"). A blocked loader script showed the friendly failure, and Retry used the same canvas with one instance.
  - **Games:** guest and logged-in games were saved, the guest one after logging in, with the same UUID. A reload with a pending result kept the game unmounted until it was saved (M4).
  - **Session expired:** an API restart showed the notice on the login page; a deliberate logout showed none.
  - **Keyboard and themes:** every Tab stop on seven pages had a visible ring in both themes; System, Light and Dark worked and persisted.
  - **Data:** dashboard values equal to read-only SQL; Back from a detail returned to the same history page.
  - **Layout shift while loading** stayed at or below 0.023.
- **Found, not changed (Unity, needs approval):** `GameBridge` and `GameController` share the `GameBridge` GameObject and both define `StartNewSession()`, so Unity's `SendMessage` runs the reset twice per message. It is harmless (the reset is idempotent; Pause and Resume use other method names) and has been so since M3.

**🎯 Milestone: a polished, robust MVP.** The app works at phone, tablet and desktop widths in both themes, is usable by keyboard, recovers from every error with a clear next step, and has a README that introduces it.

## M7: Deployment (Day 10+)

**Status:** stages 1–3 are done (PR #11, PR #12, PR #13; stage 3 moved the Cloudflare part to Workers Static Assets, D27). Stage 4 (deployment tooling) is done (PR #14). State on 2026-12-03:
- the Unity release `unity-build-v1` is published and pinned (PR #16), and the Worker serves the pre-compressed Unity files itself (PR #17);
- the preview (stage 6) is deployed and passed the M7.5 acceptance tests; `ENABLE_PREVIEW_DEPLOYMENT` is `true`;
- stage 7 is in progress: the production backend is Live on Render and the production database is migrated to `0003`; the production Worker `reflextest` exists but still serves its initial placeholder; the production application is not deployed, the custom domain is not attached, and `ENABLE_PRODUCTION_DEPLOYMENT` stays disabled pending launch approval;
- stage 8 (preview teardown) waits for the production smoke tests.

**Goal:** the public product **ReflexTest** (the codebase stays ReflexLab) runs at `https://reflextest.canyalcin.work` at no cost, with the same single-origin security model as locally, a production Unity build, an empty production database, and repeatable deployments.

### Agreed decisions

Recorded as D26 and D27 in [architecture §12](architecture.md#12-decision-log); the details, the free-tier snapshot of 2026-12-02 and the open implementation items are in [architecture §11](architecture.md#11-deployment-d26-and-d27-accepted-2026-12-02-implementation-in-m7). D26 supersedes the earlier AWS plan (D14, D16): no EC2, Caddy, RDS or GHCR. D27 replaces only D26's Cloudflare Pages part.

| Component | Choice |
|---|---|
| Frontend and static files (React, Unity WebGL) | Cloudflare Workers Static Assets (D27) |
| `/api` and `/api/*` reverse proxy | The Cloudflare Worker `reflextest` (`run_worker_first`, D27) |
| The three pre-compressed Unity files (`/unity/Build/ReflexLab.{framework.js,data,wasm}.br`, exact paths) | The same Worker, from the assets binding with `encodeBody: "manual"` (M7.5; Static Assets alone compressed them twice) |
| Preview | Temporary and fully isolated (approved 2026-12-02, D27): the Worker `reflextest-preview`, a separate Render service and a Neon schema-only root branch `preview` (Beta) with a dedicated Postgres role, each with its own secrets; deleted after production passes its smoke tests |
| Backend | Render Free web service, existing Dockerfile, Frankfurt |
| Database | Neon Free PostgreSQL 17, Frankfurt, direct endpoint with TLS |
| Unity build distribution | GitHub Releases, pinned in the repository by tag and SHA-256 |
| Deployment automation | GitHub Actions + Wrangler (`wrangler deploy`), after CI passes |
| Public product and URL | **ReflexTest**, `https://reflextest.canyalcin.work`: a Workers Custom Domain on the existing Cloudflare zone (the domain is registered through Cloudflare Registrar) |

**Preflight results (2026-12-02):** a local production build of the unchanged Unity project produced 8.82 MiB of game files; the largest is 6.55 MiB, under the 25 MiB per-file limit of Workers Static Assets. Brotli is required (the uncompressed `.wasm` is 36.67 MiB), and on a temporary local test server the build only started when served with `Content-Encoding: br`. On the preview Worker (stage 6), `_headers` alone delivered the files Brotli inside Brotli; the Worker now sends them unchanged (stage 6 below).

### Stages

Each stage ends with a review gate; nothing is committed, pushed or created at a provider without the user's approval.

1. **Architecture and documentation** (✅ done, PR #11). D26 in the architecture document, D14 and D16 marked superseded, the planned liveness endpoint in the contract, this staged plan, `CLAUDE.md` and the README brought up to date. Documentation only.
2. **Backend production preparation** (✅ done, PR #12):
   - ✅ the container listens on Render's `$PORT` (fallback 8000) on `0.0.0.0`; uvicorn's default proxy-header handling kept and documented;
   - running `alembic upgrade head` before the server starts is **not** in the container command; it is decided at provider setup (stage 5);
   - ✅ `GET /api/health/live` without database access;
   - ✅ Argon2 concurrency limit of 2 with `503` and `Retry-After` when busy (parameters unchanged);
   - ✅ proxy secret validation (`X-ReflexLab-Proxy-Secret`) and the client-IP contract (`X-ReflexLab-Client-IP`);
   - ✅ rate limiting for login (10 per 15 minutes) and registration (5 per hour), in memory;
   - ✅ a 10 s connect timeout for Neon; API docs and the OpenAPI schema off by default in production;
   - ✅ tests: 93 new, 265 in total (including the two review fixes: no secret values in configuration errors, and login releases its database connection before Argon2).
3. **Frontend and Cloudflare edge preparation** (✅ done, PR #13):
   - ✅ the API proxy (`edge/apiProxy.ts`): fixed `https` upstream from `API_ORIGIN`, fail closed without valid bindings, header allowlist, both proxy headers set by the proxy (client IP from `CF-Connecting-IP`), every `Set-Cookie` preserved, manual redirects rewritten to the public origin, `no-store`, generic `502`/`503` without internal details; tested with a mocked upstream;
   - ✅ D27: the Worker entry `edge/worker.ts` (`/api` and `/api/*` to the proxy, other requests to the assets binding with the static security headers) and `wrangler.jsonc` (Workers Static Assets from `dist/`, SPA fallback, `run_worker_first` for `/api` and `/api/*`, production without workers.dev and Version URLs, a separate preview Worker, no secrets); the Pages Function route and `_routes.json` were removed;
   - ✅ `_headers`: Unity `Content-Encoding` and `Content-Type`, cache rules, security headers and a hash-based Content Security Policy, mirrored for Worker responses by `edge/staticHeaders.ts`; a check after every `vite build` (`deploy/workerConfig.ts`) validates `wrangler.jsonc`, the headers, the CSP hash, the Unity file names and leaks in the output;
   - ✅ Unity file names selected by `VITE_UNITY_BUILD` (`development` by default, `production` with `.br`) in `src/game/unityBuild.ts`;
   - ✅ cold-start, `429` and `503` handling in the frontend: a 60 s login check with a waking-up hint, `Retry-After` (seconds or any HTTP-date form, one shared parser) in the messages, no automatic retries, the play flow unchanged;
   - ✅ the public product name ReflexTest in the page titles, header, dashboard and metadata (D27);
   - ✅ a local check with the production profile and the preflight Unity build on a stand-in server (not Cloudflare): Unity starts with Brotli and no CSP violation;
   - ✅ tests: 256 new frontend tests, 552 in total (31 files); the backend is unchanged.
4. **Unity build distribution and deployment automation** (✅ done, PR #14):
   - ✅ Wrangler **4.170.0** as an exact dev dependency (approved), the config's `$schema`, real dry runs for the production and preview Workers;
   - ✅ the release pin `frontend/unity-release.json` (schema version 1; pins the public GitHub Release `unity-build-v1`; each later Unity release gets a new tag and updates the pin through the same verified release procedure) and the procedure in [unity-release.md](unity-release.md);
   - ✅ packaging: `npm run unity:package` checks exactly the four files, the 25 MiB limit, sizes and SHA-256, and writes the pin (read-only on the build);
   - ✅ download and assembly: the four pinned assets from the public release, size and SHA-256 verified before anything is copied into `dist/unity/Build/`; then the assembled output is verified;
   - ✅ production deployment as the CI job `deploy-production` (after every CI job on `main`; GitHub Environment `production`; disabled unless `ENABLE_PRODUCTION_DEPLOYMENT` is `true`); CI runs on `main` are no longer cancelled by newer pushes;
   - ✅ the manual preview workflow `deploy-preview.yml` (`workflow_dispatch`, `main` only, GitHub Environment `preview`, `--env preview` only, disabled unless `ENABLE_PREVIEW_DEPLOYMENT` is `true`); it stays available after the preview is deleted;
   - ✅ a preflight that refuses missing or wrong settings by name: enable flag, branch, event, API origin, secrets present, pinned release;
   - ✅ tests: 100 new frontend tests (652 in total, 35 files), with fixtures and mocked downloads only.
5. **Shared provider setup** (by the user, guided; requires approval; only what both environments need):
   - re-check the free-tier terms of Cloudflare Workers, Render, Neon and GitHub;
   - in the existing Cloudflare account: confirm the `canyalcin.work` zone; note the account ID and the workers.dev subdomain; **bootstrap the Workers**: create `reflextest` and `reflextest-preview` in the dashboard (or with a temporary Admin credential, revoked right after), because a per-Worker Editor token cannot create a Worker; then create **two distinct** account API tokens, each with **Editor** on one existing Worker only ([architecture §11](architecture.md#11-deployment-d26-and-d27-accepted-2026-12-02-implementation-in-m7)); no long-lived Admin token in GitHub Actions;
   - in GitHub: the repository secret `CLOUDFLARE_ACCOUNT_ID`; the Environments `production` and `preview`, both limited to `main`, each with **its own** `CLOUDFLARE_API_TOKEN` secret (the production token in `production`, the preview token in `preview`; no repository-level token); each Environment's variable `API_ORIGIN` and secret `PROXY_AUTH_SECRET` come with stages 6 and 7;
   - the Neon project in Frankfurt (its default branch becomes production, empty);
   - ✅ the first Unity production build (6000.3.11f1), its public GitHub Release `unity-build-v1` (published 2026-12-03, assets verified by size and SHA-256) and the committed pin ([unity-release.md](unity-release.md));
   - no payment method on any provider.
6. **Temporary preview environment and acceptance** (D27; nothing here touches production):
   - create the Neon **schema-only root branch** `preview` (Beta in Neon's documentation as of 2026-12-02: the source schema without row data, no parent, no shared history; Free allows at most 3 root branches per project, 1 GB storage per project, and compute is shared project-wide). In the Console, turn off "Automatically delete branch after" (pre-selected: 1 day);
   - create a **dedicated Postgres role and password** on the `preview` branch only. New branches take over the source's roles and passwords, so a separate branch does not mean separate credentials; the preview service uses only the dedicated role, never production's credentials, and production's roles and passwords stay unchanged;
   - create the other preview resources: a separate Render Free service with its own `DATABASE_URL`, `JWT_SECRET`, `PROXY_AUTH_SECRET` and `ALLOWED_ORIGINS` (the preview workers.dev origin), and the preview Worker with its own `API_ORIGIN` and `PROXY_AUTH_SECRET`; every secret generated separately from production's;
   - deploy the preview Worker (`--env preview`) on `reflextest-preview.<account-subdomain>.workers.dev`;
   - Unity headers and loading, decided: `_headers` alone failed on the first preview deployment (Workers Static Assets compressed the stored `.br` files a second time; Unity received still-compressed files). The Worker fallback is implemented (PR #17): `run_worker_first` lists the three exact `.br` paths (no glob, so no other static file runs the Worker), and the Worker sends exactly these three production files from the assets binding with `encodeBody: "manual"`, `Content-Encoding: br`, their `Content-Type`, the cache rule and the security headers; tested with unit tests and in Wrangler's local runtime ([architecture §11](architecture.md#11-deployment-d26-and-d27-accepted-2026-12-02-implementation-in-m7)). ✅ Confirmed on the preview Worker after redeployment (M7.5): the `.br` files arrive with `Content-Encoding: br` and the right `Content-Type`;
   - acceptance tests: the Content Security Policy, also on SPA deep links, and whether those run the Worker; `CF-Connecting-IP`; both cookies; register, play and save, logout, session expiry, history, account isolation; `429`/`503` messages; cold-start behaviour; Argon2 timings and memory on Render; a backup and restore rehearsal on the preview branch;
   - watch the shared quotas while testing: Neon's project CU-hours (shared with the future production branch), Render's workspace instance hours, the account's Workers requests;
   - preview data is disposable: never exported, migrated or copied into production.
7. **Production setup, launch and smoke tests** (only after stage 6 passes):
   - the production Render service with its own secrets and `ALLOWED_ORIGINS=https://reflextest.canyalcin.work`, on the Neon default branch;
   - ✅ production secrets generated separately from the preview's and configured: `JWT_SECRET` and `PROXY_AUTH_SECRET` on the production Render service, and the same `PROXY_AUTH_SECRET` in the GitHub Environment `production` (values never in the repository);
   - the production Worker's `API_ORIGIN` and `PROXY_AUTH_SECRET`; deploy;
   - add the Workers Custom Domain `reflextest.canyalcin.work` to the production Worker in the dashboard (the production token has no zone permission; Cloudflare creates the DNS record and certificate; every existing record stays untouched);
   - initial smoke tests on the domain; privacy notice; baseline backup; final documentation;
   - the preview stays up during this cutover (a short overlap is accepted).
8. **Preview teardown** (only after stage 6 passed **and** production passed its initial smoke tests):
   - delete the preview Worker (`wrangler delete --env preview` or the dashboard), the preview Render service and the Neon `preview` branch; preview secrets go with them;
   - reset `env.preview.vars.API_ORIGIN` in `wrangler.jsonc` to empty, so a stray preview deployment fails closed;
   - keep the `preview` environment in `wrangler.jsonc` and the preview deployment path of the automation, so a new preview can be created the same way later (again with fresh secrets, a new schema-only root branch and a new dedicated role; when the source is already migrated, reset the preview branch's `public` schema before running the migrations, because Alembic's version table arrives without its row).

### Explicitly open (not implemented, not decided)

- Running migrations before the app starts on Render (not in the container command yet).
- The Argon2 performance and memory measurements on Render.
- Whether a client-supplied `CF-Connecting-IP` value can reach the Worker, and whether SPA deep-link requests actually run the Worker rather than being served by Static Assets alone (neither tested in M7.5, which confirmed separate rate-limit buckets per public IP, correct deep-link responses, the CSP and the Unity headers on the preview Worker).
- Backup automation and restore testing.
- The privacy notice and any applicable legal requirements.
- Confirming that the `canyalcin.work` zone is active in the existing Cloudflare account.

**Data and cost rules (D26):** production starts with an empty database; local data is not migrated and the local Docker volume is never touched; no paid resource, payment method or automatic upgrade without approval.

## Backlog (explicitly out of the MVP)

- Token revocation (`token_version`)
- ~~Login rate limiting~~ Superseded for the MVP by D26: login and registration rate limiting is now a launch requirement, planned in M7 stage 2. Kept here so the history stays visible; more advanced protection is not planned
- Password reset
- Leaderboards
- Configurable attempt count
- GameCI Unity builds
- CloudFront / S3 hosting (an alternative to the superseded D14; not pursued under D26)
- Account deletion UI
- Highlighting the best session in the history and the trend chart (N4, deferred from M6)
- Unity-side visual polish (larger portrait text, palette alignment with the web UI): needs approval, a rebuild and a check of the WebGL settings policy
- Unity: give `GameController.StartNewSession` another name (or make it non-public), so `SendMessage("GameBridge", "StartNewSession")` runs the reset once instead of twice (harmless today; found in M6; needs approval and a rebuild)
- Moving focus to the page heading after navigation
