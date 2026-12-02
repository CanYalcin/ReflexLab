# Reflex Lab: Architecture

Status: **approved** (2026-12-01). Changes to decisions in this document need explicit agreement and a decision-log entry (section 12).

## 1. Purpose and scope

Reflex Lab is a minimal browser-based reaction time test. It is a portfolio project. The goal is a small application that is still built end to end like professional software.

**MVP features**

- Register, log in, log out.
- Play a reaction test session of 5 attempts, also as a guest. Saving a session needs an account.
- See aggregate statistics (best, average, median, outcome counts, recent trend).
- Browse previous sessions and view the attempts of one session.

**Non-goals for the MVP:** password reset, email verification, social login, leaderboards, multiplayer, admin tools, settings (the M6 theme choice is the only preference, D25), internationalisation, mobile apps, anti-cheat beyond input validation.

## 2. System overview

```text
                 Browser — single origin (https://reflexlab.<domain> / http://localhost:5173)
 ┌─────────────────────────────────────────────────────────────────────────┐
 │  React app (Vite, TypeScript)                                           │
 │   ├─ pages: login, register, play, dashboard, history, session detail   │
 │   ├─ api client ── fetch /api/* (HttpOnly cookie) ──────────────────────┼──► FastAPI ──► PostgreSQL
 │   └─ <UnityGame> ◄── "reflexlab" CustomEvents on canvas ── Unity WebGL  │
 │          └──────── SendMessage("GameBridge", ...) ──────►               │
 └─────────────────────────────────────────────────────────────────────────┘
```

| Component | Responsibility | Explicitly not responsible for |
|---|---|---|
| Unity WebGL game | Game rules, stimulus, timing measurement, per-attempt feedback; emits session results | Auth, tokens, URLs, HTTP, persistence |
| React app | Routing, auth UI, hosting the Unity instance, validating bridge payloads, calling the API, dashboards | Game timing |
| FastAPI | Auth, validation, persistence, statistics queries | Rendering, game logic |
| PostgreSQL | Users, sessions, attempts | — |

**Single origin.** In development, Vite proxies `/api` to the backend. In production, Caddy serves the static frontend and proxies `/api`. This means:

- No CORS configuration.
- The auth cookie works without cross-site settings.
- Unity never needs a URL.

## 3. Unity game (ReflexLabUnity)

- Unity 6.3 LTS (`6000.3.11f1`), Built-in render pipeline, 2D feature set, new Input System only, Force Text serialization.
- Visuals: a full-screen background colour, a progress line ("Attempt 2 / 5"), one square per attempt coloured by outcome, and TextMeshPro text. No sprites, models or external assets. TextMeshPro's Essential Resources (default font, shaders, settings) are imported under `Assets/TextMesh Pro/`; they ship with the existing `com.unity.ugui` package.
- Target platform: Web (WebGL). The React app loads the build; Unity's HTML template is not used.

### Structure (M3)

```text
Assets/_Project/
  Scenes/Game.unity             the only scene in Build Settings
  Scripts/Core/                 ReflexLab.Core.asmdef (noEngineReferences: no UnityEngine at all)
    ReactionTest.cs             state machine: phases, rules, pause reasons
    AttemptResult.cs            outcome + reactionMs + delayMs (reactionMs only for valid)
    IClock.cs, IRandomSource.cs injected time and delay sources (test seams); SystemRandomSource
    SessionResultSerializer.cs  hand-written JSON (JsonUtility cannot emit null for ints)
  Scripts/Runtime/              ReflexLab.Runtime.asmdef
    GameController.cs           thin MonoBehaviour: input timestamps, Tick, pause/focus, renders
    GameView.cs                 builds and draws the minimal UI in code
    GameBridge.cs               on GameObject "GameBridge": SendMessage surface, emits events
    UnityClock.cs               Time.realtimeSinceStartupAsDouble
    IGameEventSink.cs           WebGLEventSink (jslib) / EditorEventSink (Debug.Log)
  Scripts/Tests/EditMode/       ReflexLab.Tests.EditMode.asmdef (references Core only)
  Plugins/WebGL/ReflexBridge.jslib
```

- The game rules live in `ReflexLab.Core`, which has no UnityEngine reference at all (`noEngineReferences`). The compiler therefore enforces that the rules stay independent of MonoBehaviour.
- Every rule is covered by fast EditMode tests using a fake clock and random source: no Play Mode, browser or real waiting.
- Run them against the open Editor with `unity command test run --mode EditMode`.
- Development builds log state transitions (`[ReflexLab] phase Signal attempt 3`) to the browser console; release builds do not (`Debug.isDebugBuild`). These logs are a test aid, not part of the bridge contract.

### Package inventory and policy

**Policy**

- No package is added or removed without approval and a dependency/usage audit.
- `com.unity.ai.assistant` (provides the Unity MCP bridge) and `com.unity.pipeline` (Unity CLI connection) are kept.
- Removals go through Unity Package Manager in small batches. After each batch: compilation, missing-script scan, console, MCP and CLI connectivity, and settings diff.

**Retained direct packages** (after the M1 cleanup, D20)

| Package | Why it stays |
|---|---|
| `com.unity.ai.assistant` 2.23.0-pre.1 | Unity MCP bridge (`Unity.AI.MCP.*`) |
| `com.unity.pipeline` 1.0.1 | Unity CLI ↔ Editor connection |
| `com.unity.inputsystem` 1.19.0 | Game input |
| `com.unity.ugui` 2.0.0 | TextMeshPro for the game UI (M3) |
| `com.unity.test-framework` 1.6.0 | EditMode tests; also required by `pipeline` and `ide.visualstudio` |
| `com.unity.ide.rider`, `com.unity.ide.visualstudio` | IDE integration |
| `com.unity.feature.2d` 2.0.2 | 2D bundle (2D Animation, Sprite, SpriteShape, Tilemap and Tilemap Extras, PSD and Aseprite importers, Pixel Perfect, 2D Tooling). **Kept intact on purpose (D21)**, for possible future 2D animation and visual features, even though some members are unused today. Not to be removed, replaced or split |
| `com.unity.modules.*` | Built-in engine modules (unchanged) |

**Removed in M1** (D20): `com.unity.ai.inference` 2.6.1 (and, automatically, `com.unity.dt.app-ui` 2.1.1), `com.unity.visualscripting` 1.9.10, `com.unity.timeline` 1.8.11, `com.unity.collab-proxy` 2.11.4, `com.unity.multiplayer.center` 1.0.1. Burst, Collections and Mathematics remain, because retained packages (2D Animation, AI Assistant) still need them.

**Side effect accepted:** AI Assistant's optional local "Asset Knowledge" search (SigLip2 model) requires Sentis and is now disabled. Its code is guarded by `SENTIS_AVAILABLE`; MCP does not use it.

**Transitive dependencies** are left to Unity Package Manager; none are removed by hand. After D20, the lock file holds 61 packages (67 before).

### Project settings in Git

- Everything under `ProjectSettings/` is tracked, including `SceneTemplateSettings.json`. That file holds Unity's default Scene Template settings, not user customisation.
  - Its `UnityEngine.Timeline.TimelineAsset` entry is kept. The type list is hardcoded in Unity's `UnityEditor.SceneTemplateModule`, which also lists types from packages this project never had, so the entry is part of Unity's built-in defaults rather than a Timeline-package leftover.
- Unity-serialized YAML under `ReflexLabUnity/` (`.meta`, `.unity`, `.asset`, `.prefab`, `.mat`, `.anim`, `.controller`) has a `.gitattributes` exception (`whitespace=-blank-at-eol`). Unity writes empty fields with a trailing space (`userData: `, `m_Name: `, `Standalone: `), and that format is kept. C#, `.jslib`, `.asmdef`, JSON and all non-Unity files keep full whitespace checks.
- Settings that went stale in M1 were removed through the Editor API only: the build-time `preloadedAssets` leftover, the Sentis/App UI defines, and the dangling `com.unity.dt.app-ui` config object.
- **Every WebGL build** writes the `preloadedAssets` leftover back to disk; the Input System only removes it in memory. Re-save project settings after building, and never commit that entry.

## 4. Unity ↔ React integration

The exact message contract is in [api-contract.md §6](api-contract.md#6-unity--react-bridge-contract). The design principles:

1. **One-way data flow for results.** Unity → React through a `.jslib` function that dispatches a `CustomEvent("reflexlab")` on the Unity canvas (`Module.canvas`).
   - The event is scoped to the instance's own element, not `window`.
   - The payload is a versioned JSON string.
2. **Minimal control channel.** React → Unity uses three messages: `StartNewSession`, `PauseGame` and `ResumeGame`, all via `SendMessage("GameBridge", ...)`.
3. **Handshake.** The host attaches its canvas listener when it creates the canvas, *before* calling `createUnityInstance`. Unity emits `ready` once it accepts input, which is after Unity's startup splash screen has finished, so no early event is lost.
4. **Editor parity.** In the Editor, `EditorEventSink` logs the same JSON to the console. jslib calls are compiled only under `UNITY_WEBGL && !UNITY_EDITOR`.
5. **Own loader and host, no `react-unity-webgl`.** About 250 lines in total:
   - `unityLoader.ts` injects `*.loader.js` once and calls `createUnityInstance`;
   - `unityHost.ts` owns the single canvas and instance for the page lifetime (item 7);
   - `UnityGame.tsx` only attaches and detaches the host.

   This avoids a dependency and any wait on third-party Unity 6 support.
6. **Keyboard capture.** Set `WebGLInput.captureAllKeyboardInput = false`, so Unity takes keystrokes only when its canvas has focus and never breaks React inputs. The canvas gets `tabIndex` and focus on pointer down.
7. **Lifecycle: one persistent instance per page load (D19).**
   - **Why:** Unity 6000.3's `Quit()` does not release an instance's WebAssembly memory (M1 spike: about 67 MB per instance in the Development Build, reproduced without React). Recreating the instance on every visit to `/play` would grow memory without bound.
   - **Lazy creation:** the instance is created on the first visit to `/play`, never earlier. From M4, the play page does not mount the game while a pending submission restored after a page reload is unresolved, so the instance is created only once the user saves or discards it (D22).
   - **Above the route level:** `unityHost` is a module-level singleton, independent of React's lifecycle. That makes it immune to StrictMode double-mounts and route changes.
   - **Leaving `/play`:** the canvas is moved into a hidden holder that stays in the document (`visibility:hidden`, so it cannot be focused or clicked), and the host sends `PauseGame`.
   - **Returning:** the same canvas element is moved back, and the host sends `ResumeGame`. No second instance is ever created during a page lifetime.
   - **Coalescing:** visibility changes within one tick are merged, so a StrictMode remount (attach → detach → attach) sends nothing to Unity.
   - **Pause in Unity:** input is disabled, an active attempt is discarded, and vSync is turned off with `targetFrameRate` set to 1 (Unity ignores `targetFrameRate` while vSync is on). Measured: about 1.4 frames per second while hidden, versus about 130 before.
   - **Teardown:** `Quit()` is reserved for real teardown: `unityHost.destroy()`, called by Vite HMR dispose and by tests. The canvas stays in the document until `Quit()` resolves, because Unity resolves its canvas through the document; a detached canvas made every quit log 8 Emscripten handler errors. Each canvas has a unique id.
   - **Load failure (M6, D25):** a failed creation is cleared, so a user-initiated Retry starts a new attempt. There is still at most one instance.
8. **Container shape (M6, D25).** React sizes the game container: 4:5 on narrow portrait screens (640 px wide or less) and 16:9 otherwise, capped to the visible viewport height. On short screens (landscape phones) the page heading is hidden visually, so the whole game fits. Unity's canvas follows its container, and its UI scales with the screen size (`CanvasScaler` reference 960×540, match 0.5), so a taller container gives larger text without any Unity change.

### Build and placement

- **Integration work:** Development Builds only. Compression settings are left unchanged (Brotli, no decompression fallback); production compression and server headers are decided before deployment.
  - M1 spike: Unity writes Development Builds uncompressed regardless of that setting, so the Vite dev server serves them without extra headers.
- **Location:** only the `Build/` folder of the output is copied to `frontend/public/unity/Build/`. Build names are stable (`webGLNameFilesAsHashes: 0`).
- **Git:** `Build/` stays git-ignored. A production build may be committed at deployment time, if its size is reasonable and the user approves; `.gitignore` then gets `!frontend/public/unity/Build/`.
  - CI does not build Unity: licence activation in CI (GameCI) costs more effort than it saves for a game that rarely changes.

## 5. Game rules and timing

| Rule | Value |
|---|---|
| Attempts per session | exactly 5 |
| Random delay before signal | uniform integer in [1000, 3500] ms |
| Input before the signal | `false_start` |
| Measured reaction < 100 ms | `false_start` (anticipation) |
| No input within 2000 ms after signal | `timeout` |
| Otherwise | `valid`, `reactionMs` in [100, 1999] |
| After every outcome | short feedback (~1.2 s), then the next attempt starts automatically |

**Every attempt** ends in exactly one outcome, and every outcome counts towards the 5 attempts. `reactionMs` is set only for `valid`; it is `null` for `false_start` and `timeout`.

**State machine:** `Idle → Waiting(delay) → Signal → Feedback → (next attempt | Completed)`.

- `Idle` waits for a click, tap or Space to start the session. That press does not count as an attempt.
- Input is ignored while Unity's startup splash screen is showing, so no attempt can start or false-start behind it. The splash itself is a Player Setting, left for M7.
- `Completed` ignores input until React sends `StartNewSession`.
- Input during `Feedback` is ignored, so a late click cannot leak into the next attempt.

**Focus loss and hiding.** If the tab or window loses focus during `Waiting` or `Signal`, the current attempt is discarded and restarted with a new delay. Browsers throttle hidden tabs, so the measurement would be meaningless. Nothing is recorded for the discarded attempt. Leaving `/play` follows the same rule: `PauseGame` discards the active attempt and `ResumeGame` restarts it (D19). Both triggers go through one discard-and-restart routine in `ReactionTest` (`PauseReason.Hidden` and `PauseReason.FocusLost`); the attempt restarts only once both reasons have cleared.

**Measurement**

- Signal time: taken from `Time.realtimeSinceStartupAsDouble` in the frame that makes the signal visible.
- Input time: taken from the Input System event (`InputAction.CallbackContext.time`), converted to the realtime clock by adding `Time.realtimeSinceStartupAsDouble − InputState.currentTime`. M1 measured that offset as 0 on WebGL, but the conversion does not assume it.
- An input whose timestamp is earlier than the signal counts as a false start even if Unity handles it after the signal frame. An input timestamped 2000 ms or more after the signal is a timeout.
- Pausing during `Feedback` keeps the result; on resume the feedback is shown again for its full 1.2 s.
- `reactionMs = floor((inputTime − signalTime) × 1000)`. Truncation keeps every valid value below 2000.

**Known limitations, shown to the user as a short disclaimer** (on the play page, below the game, from M6; D25)

- **Frame quantisation.** This is a property of the method, not a measured latency. The signal can only become visible on a frame boundary, so the recorded signal time can differ from the moment the user sees it by up to one frame interval. That interval depends on the display's refresh rate.
- **System latency.** Measured values include latency outside the game's control:
  - display refresh rate and display processing;
  - browser frame scheduling and event dispatch;
  - operating system input handling;
  - input device latency (mouse, keyboard, touchscreen).

  No specific latency range is claimed, because none has been measured for this project.

Results are best read as relative values. Comparisons within one user's history on the same device and browser are more meaningful than comparisons across devices or users. Absolute values are not lab-grade.

> **Preliminary (M1 spike):** 10 synthetic presses in headless Chromium against a Development Build.
> - `InputAction.CallbackContext.time` matched the browser event's `timeStamp` within about 2 ms, used the same clock as `Time.realtimeSinceStartupAsDouble`, and had 1 ms granularity.
> - This is internal clock consistency only. Display, OS and input-device latency were not measured, so no accuracy claim is made.
> - The approach is approved provisionally and should be re-checked on real hardware with a release build.

## 6. Authentication and security

| Aspect | Decision |
|---|---|
| Password hashing | Argon2id via `pwdlib[argon2]` (passlib is unmaintained), pwdlib defaults: m=64 MiB, t=3, p=4. Unknown-user logins verify against a dummy hash (built at startup), so response timing does not reveal which emails exist |
| Token | JWT via `PyJWT`, **HS256 only** (fixed for signing and verification, so `none` and other algorithms are rejected). Claims: `sub` (user id), `iat`, `exp` = 24 h; all three required, `exp` enforced without leeway, `sub` must be a UUID of an existing user |
| Transport | Cookie `reflexlab_token`: `HttpOnly; SameSite=Strict; Path=/api; Max-Age=86400`. `Secure` when `COOKIE_SECURE=true` (production); disabled for local HTTP development. Logout clears it with the same attributes and `Max-Age=0` |
| CSRF defence | SameSite=Strict, plus **Origin validation** on every state-changing request (below) |
| Email | Trimmed and lowercased before validation, storage and lookup. The database enforces it with `ck_users_email_normalized`, so the unique constraint is case-insensitive in practice |
| Passwords | 8–128 characters; no other complexity rules in the MVP. 422 responses never echo submitted values: the validation handler returns only `loc`, `msg` and `type` |
| Secrets | `JWT_SECRET` is required in production (at least 32 characters) and `COOKIE_SECURE` must be true there, or startup fails. In development an unset secret becomes a random per-process value; there is no hardcoded fallback |

### Origin validation

- **Applies to:** every `POST`, `PUT`, `PATCH` and `DELETE` under `/api`, including login and register (protects against login CSRF).
- **Rule:** the `Origin` header must match an entry in `ALLOWED_ORIGINS` exactly.
  - Production: `https://reflexlab.<domain>`.
  - Development: `http://localhost:5173`. The Vite proxy forwards `Origin` unchanged.
- **Failure:** a missing or mismatched `Origin` returns `403`. Non-browser clients (curl, tests) must send the header explicitly.
- **Why both SameSite and Origin checks:** SameSite works per *site* (the registrable domain), not per origin. The app runs on a subdomain of the portfolio domain, so any other subdomain counts as "same-site", and a compromised sibling could send cookie-bearing requests. Checking the exact origin closes that gap.

### Client-side auth state (M4, D23)

- A module-level auth store with a `useAuth()` hook (`useSyncExternalStore`), like `unityHost` and `playSession`. No Context provider and no auth library.
- States: `unknown`, `anonymous`, `authenticated`, `unavailable`. `GET /api/auth/me` runs once at startup: `200` → `authenticated`, `401` → `anonymous`, a network error, timeout or `5xx` → `unavailable`, with a manual Retry and no automatic retry loop.
- Login and registration set the state from their response; logout sets `anonymous` after the `204`; a `401` from the API sets `anonymous`. Expiry is detected by that `401`, without timers or polling.
- **Session-expired reason (M6, D25):**
  - `anonymous` carries an optional `reason: 'expired'` when a request made while `authenticated` returns `401`, and the login page then explains that the session expired;
  - a deliberate logout, a startup `401` from `/api/auth/me` and a guest have no reason;
  - the next login, registration or logout clears it;
  - network errors, timeouts and `5xx` never set `anonymous`.
- The HttpOnly cookie stays the only credential. JavaScript never sees the token, and no credential is written to browser storage.

### Known limitations, accepted for the MVP

- **Logout cannot revoke a token.** The JWT is stateless; logout clears the cookie in the browser, but a token copied before logout stays valid until `exp` (≤ 24 h). The HttpOnly cookie makes copying it hard (no JS access).
  - Post-MVP fix: a `token_version` column on `users`, checked on each request and incremented on logout or password change.
- **No refresh tokens.** Users log in again after 24 h.
- **No login rate limiting or account lockout.** Post-MVP: rate limiting at Caddy or in the app.
- **Results are client-reported.** A modified client can submit fabricated results. The server enforces structural and range validity only.

## 7. Data model

```sql
CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,                 -- stored normalised (trimmed, lowercased)
  password_hash text NOT NULL,                 -- Argon2id
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_users_email UNIQUE (email),
  CONSTRAINT ck_users_email_normalized CHECK (email = lower(btrim(email)))
);  -- migration 0002 (M2)

CREATE TABLE test_sessions (
  id             uuid PRIMARY KEY,             -- generated by the client: idempotency key
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  schema_version smallint NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_test_sessions_user_id_created_at ON test_sessions (user_id, created_at DESC);

CREATE TABLE reaction_attempts (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  session_id    uuid NOT NULL REFERENCES test_sessions(id) ON DELETE CASCADE,
  attempt_index smallint NOT NULL,
  outcome       text NOT NULL,
  reaction_ms   integer,
  delay_ms      integer NOT NULL,
  CONSTRAINT uq_reaction_attempts_session_id_attempt_index UNIQUE (session_id, attempt_index),
  CONSTRAINT ck_reaction_attempts_outcome CHECK (outcome IN ('valid', 'false_start', 'timeout')),
  CONSTRAINT ck_reaction_attempts_reaction_ms_presence CHECK ((outcome = 'valid') = (reaction_ms IS NOT NULL))
);
```

**Design notes**

- **`text` + CHECK instead of a native Postgres ENUM.** Native enums are awkward to change through Alembic. A CHECK constraint is a one-line migration.
- **Where rules are enforced**
  - The database holds structural invariants only: valid outcome values, and `reaction_ms` present exactly when the outcome is `valid`.
  - Rule-dependent ranges (100–1999 ms, 1000–3500 ms, exactly 5 attempts) live in API validation and are tied to `schema_version`. Changing a game rule then needs no migration of historical data.
- **No stored aggregates.** Per-session best and average, and overall stats, are computed in SQL at read time (`min`, `avg`, `percentile_cont`). This is trivial at this scale and can never go stale.
- **Integer milliseconds.** Measurements are frame-quantised, so fractional milliseconds would be false precision.
- **Saved sessions are permanent.** PostgreSQL is the only permanent store of saved sessions. Logout only clears the auth cookie and never touches these tables. The MVP has no endpoint that deletes sessions or users; the `ON DELETE CASCADE` foreign keys take effect only if a user row is deleted, which nothing in the MVP does (account deletion is in the backlog).
- **Timestamps** are `timestamptz` in UTC. The frontend formats them in the browser's timezone.

## 8. Backend

Built so far (M1–M2, M4–M5); planned items are marked.

```text
backend/
  pyproject.toml  uv.lock  Dockerfile (python:3.13-slim)  alembic.ini
                  # Python 3.13 is pinned by the repo-root .python-version (uv resolves it upward)
  alembic/versions/   0001_baseline, 0002_users, 0003_sessions
  app/
    main.py       app factory (uvicorn app.main:create_app --factory), router wiring,
                  422 handler without echoed input, dummy-hash warm-up at startup
    config.py     pydantic-settings (APP_ENV, secrets rules)
    db.py         engine, session dependency, naming convention
    models.py     SQLAlchemy models: User, TestSession, ReactionAttempt
    schemas.py    Pydantic models (camelCase aliases on the wire): Credentials, UserOut;
                  SessionCreate (strict: StrictInt, no extra fields), SessionSummary,
                  SessionDetail, SessionPage, RecentSession, Stats
    security.py   origin-check middleware (M1); hashing, JWT, cookie helpers, current_user (M2)
    routers/      health.py, auth.py, sessions.py (POST, GET list, GET detail), stats.py
    stats.py      half-up rounding, the per-session summary (M4); user_stats aggregation (M5)
  tests/          conftest (Postgres + per-test rollback), auth, tokens, models, config,
                  health, origin check, sessions, session history, stats, user stats:
                  172 test runs
```

**Implementation**

- Synchronous SQLAlchemy 2.x (2.0-style API) with `psycopg` 3. FastAPI runs sync endpoints in a thread pool; async adds complexity and gains nothing at this scale.
- No repository or service layers beyond `stats.py`. Routers use the session directly.

**Dependencies**

- Runtime: `fastapi`, `uvicorn[standard]`, `sqlalchemy`, `psycopg[binary]`, `alembic`, `pydantic-settings`, `pyjwt`, `pwdlib[argon2]`, `email-validator` (the last three added in M2).
- Dev: `pytest`, `ruff`, `httpx2` (required by Starlette's `TestClient`).
- `fastapi[standard]` is deliberately not used (D18).

**Configuration** (environment variables): `APP_ENV` (`development` | `production`), `DATABASE_URL`, `ALLOWED_ORIGINS`, `JWT_SECRET`, `JWT_TTL_SECONDS` (86400), `COOKIE_SECURE`. Production rules: section 6.

## 9. Frontend

Built in M1–M6.

```text
frontend/src/
  main.tsx  App.tsx (routes)
  api/       client.ts (fetch wrapper with timeout and caller abort, ApiError), auth.ts,
             sessions.ts (POST, list, detail), stats.ts, useApiResource.ts (data-loading hook)
  auth/      authStore.ts (auth state, useAuth), credentials.ts (form rules), redirect.ts,
             RequireAuth.tsx
  game/      unityHost.ts (page-lifetime instance), UnityGame.tsx (game box, loading and failure
             overlays), loadingPhase.ts (real Unity progress to a loading phase), unityLoader.ts,
             bridge.ts (event envelope), sessionResult.ts (v1 parser, summary),
             playSession.ts (play state above the route, submission and retries),
             pendingSubmission.ts (the sessionStorage record)
  pages/     DashboardPage.tsx, HistoryPage.tsx, SessionDetailPage.tsx, PlayPage.tsx,
             AuthPages.tsx (login, register), NotFoundPage.tsx
  components/ AuthNav.tsx (header auth area), ThemeSelect.tsx (System, Light, Dark),
             TrendChart.tsx (SVG in real pixels), useElementWidth.ts (ResizeObserver hook),
             AttemptsTable.tsx (attempts table, outcome chips, SessionStats; play and detail),
             MsFigure.tsx (a value with a smaller unit), Placeholders.tsx (loading placeholders),
             StatusMessages.tsx (loading and error states)
  shell/     PageErrorBoundary.tsx, pageTitle.ts (usePageTitle), ScrollToTop.tsx
  theme/     themeStore.ts (theme choice, data-theme, localStorage)
  format.ts  dates in the browser's timezone (long and compact), milliseconds, valid rate
  index.css  design tokens and all styles (D25)
frontend/public/unity/Build/   Unity WebGL output (git-ignored until approved)
```

- **Routes:** `/login`, `/register`, `/` (dashboard), `/play`, `/history`, `/history/:id`.
  - Public: `/`, `/play` (guests play, D22), `/login`, `/register`. The dashboard shows statistics only to logged-in users (D24).
  - `RequireAuth` (M5, D24) protects `/history` and `/history/:id`: it waits while the auth state is `unknown`, shows an error with Retry while `unavailable` (never treated as logged out, D23), and redirects `anonymous` users to `/login` with the protected location as the redirect target.
- **Play flow (M4):** the pending submission, its submission and retries are specified in [api-contract.md §6.3](api-contract.md#63-react-responsibilities-on-sessioncompleted) (D22).
- **Dependencies:**
  - Runtime: `react`, `react-dom`, `react-router`.
  - Dev: `vite`, `@vitejs/plugin-react`, `typescript` (7, native compiler), `oxlint` (D17), `vitest`, `jsdom`, `@testing-library/react`, `@testing-library/dom`, `@testing-library/jest-dom`.
  - No chart, form, state or data-fetching libraries. The trend chart is a small hand-written SVG.

**Where play data lives (M4, D22)**

| Storage | Responsibility |
|---|---|
| PostgreSQL | Permanent storage of successfully saved sessions and their reaction attempts, each owned by a user account. The only source of truth for saved results |
| `sessionStorage` | Temporary storage of one pending (unconfirmed) submission: its UUID, result payload, owner user id and minimal submission state (`pending`, `failed`, or `rejected` with its HTTP status code). Removed as soon as the server confirms the save |
| React in-memory play state (`game/playSession.ts`) | The current result summary and UI state (submission status) during the application's lifetime, above the route (D19) |

- A successful submission removes the pending browser record, never the PostgreSQL record. A saved result is not kept in `sessionStorage`; after a full page reload it is not shown again until the M5 history pages.
- The stored state restores the right screen after a reload without unnecessary requests: `pending` is sent again (safe with the same UUID), `failed` waits for Retry, `rejected` shows its explanation. No server response body is stored ([api-contract.md §6.3](api-contract.md#63-react-responsibilities-on-sessioncompleted)).
- Logout and discard never delete saved data (section 7). Logout clears a saved summary from memory only, for privacy in a shared tab. `sessionStorage` never holds a credential (D23).
- **`localStorage` (M6, D25)** holds exactly one display preference: the theme choice (`reflexlab-theme`: `light` or `dark`; absent means System). It never holds results, pending submissions or credentials.

**UI conventions (M6, D25)**

- **Styling:** plain CSS in `index.css`, built on design tokens (CSS custom properties) with light and dark values. There is no CSS framework or UI library.
- **Theme:** follows `prefers-color-scheme` by default. A header control (System, Light, Dark) can override it through `data-theme` on `<html>`, and a small blocking script in `index.html` applies the stored choice before the first paint.
- **Responsive layout:**
  - one narrow-screen breakpoint at 640 px (the game's 4:5 shape also requires portrait orientation);
  - the page never scrolls horizontally; wide content such as the history table scrolls inside its own container;
  - touch targets are at least 44 px on narrow screens.
- **Accessibility:**
  - a skip link to `<main id="main">` and a labelled `nav`;
  - a visible `:focus-visible` ring on every control;
  - a document title per route (`<Page> · Reflex Lab`);
  - WCAG AA contrast in both themes;
  - outcome colours always paired with a text label.
- **Navigation:** push and replace navigations scroll to the top; back and forward keep the browser's behaviour.
- **Loading:** pages that load data show static placeholders with the shape of the content (no animation), so nothing jumps when it arrives; a visually hidden status announces the loading. The game shows Unity's real download progress, then an indeterminate start phase.
- **Theme switches** turn transitions off for two frames, so every element changes at once.
- **Errors:**
  - an error boundary around the routed content shows a generic fallback with Reload and a link to the dashboard, and resets when the location changes;
  - error copy says what happened and what to do next. It never shows server `detail` strings, stack traces, request URLs or internal identifiers; details go to the console only.

## 10. Local development

| Service | How it runs |
|---|---|
| PostgreSQL 17 | `docker compose up -d db`. Bound to `127.0.0.1:5432`. Databases: `reflexlab` (dev) and `reflexlab_test` (tests) |
| FastAPI | Compose service `api` (added in Milestone 1), or `uv run` on the host for debugging |
| Vite dev server | On the host (`npm run dev`, port 5173). Proxies `/api` → `127.0.0.1:8000` |
| Unity | Editor; Development Builds copied into `frontend/public/unity/Build/` |

## 11. Deployment (deferred: nothing is created until the app works locally)

**Target architecture (approved)**

```text
reflexlab.<portfolio-domain>  ──A record──►  EC2 (Elastic IP)
                                              └─ docker compose
                                                  ├─ caddy  (Let's Encrypt TLS, static frontend, /api → api)
                                                  └─ api    (FastAPI image)
                                              ──► RDS PostgreSQL (private)
```

**Pipeline**

- **CI/CD:** GitHub Actions builds the images and pushes them to **GHCR**, the preferred registry (D16).
  - GHCR is used only while GitHub's free usage policy for GitHub Packages fits the zero-cost constraint. The policy is re-checked before M7.
  - If pricing or policy changes, work stops for the user's decision. There is no automatic fallback to ECR or any other potentially paid service.
- **Deploy:** AWS SSM Run Command, authenticated through GitHub OIDC. No SSH keys and no long-lived AWS keys.
- **Migrations:** run as a one-off step before the new containers start: `docker compose run --rm api alembic upgrade head`.

**DNS:** an `A` record for the subdomain at the portfolio domain's existing DNS provider. No Route 53 hosted zone, which costs $0.50/month. Caddy gets TLS certificates from Let's Encrypt for free.

**Cost policy: the user decides any spend**

- Nothing is purchased or created without explicit approval.
- An AWS Budgets alert is set at $1 before any resource is created.
- Free-tier eligibility depends on the AWS account's creation date:
  - **Accounts opened from 15 July 2025:** credit-based Free plan, up to $200 in credits, ending after 6 months or when the credits run out.
  - **Older accounts:** the legacy 12-month allowances, which may already have expired.
- The fallback that lowers cost is Postgres in a container on the same EC2 instance instead of RDS. It trades managed backups for roughly half the monthly cost. It is decided at deployment time.

## 12. Decision log

| # | Decision | Alternatives considered | Rationale |
|---|---|---|---|
| D1 | Single origin (proxy in dev, Caddy in prod) | Separate API domain with CORS | No CORS, simple cookie auth, Unity needs no URL |
| D2 | Unity emits results; React owns API calls | Unity calls the API with a token | Unity stays free of auth and secrets; one HTTP client; testable boundary |
| D3 | Canvas-scoped CustomEvent bridge, own loader | `react-unity-webgl` | No dependency; full lifecycle control; Unity 6 compatibility in our hands |
| D4 | HttpOnly SameSite=Strict JWT cookie + Origin check | Bearer token in `localStorage` | Not readable by XSS; Origin check covers same-site sibling subdomains |
| D5 | Stateless 24 h JWT, no refresh tokens | Server-side sessions; refresh tokens | Smallest correct MVP; revocation limitation documented |
| D6 | Sync SQLAlchemy + psycopg 3 | Async SQLAlchemy + asyncpg | Simpler code, tests and migrations; no throughput need |
| D7 | Client-generated session UUID as idempotency key | Server ids + duplicates on retry | Safe retries, StrictMode-safe; one column |
| D8 | `text` + CHECK for outcome | Native ENUM | Easier Alembic migrations |
| D9 | Rule ranges validated in the API (versioned), structure in the DB | Everything in the DB | Game rules can evolve without migrating history |
| D10 | camelCase JSON on the wire | snake_case on the wire | Natural for TS and the Unity payload; one alias generator in Pydantic |
| D11 | Unity build not built in CI; prod build committed after approval | GameCI | Licence setup and 10–20 min builds outweigh the benefit |
| D12 | Dev builds for integration; compression unchanged for now | Change compression now | User decision: compression and headers decided at deployment |
| D13 | Python 3.13 pinned via uv | System Python 3.15 | Library wheel availability; local/Docker parity |
| D14 | EC2 + Compose + Caddy + RDS | ECS/Fargate, CloudFront + S3 | Least infrastructure for a single-developer MVP |
| D15 | Every outcome counts toward exactly 5 attempts | Repeat attempts after false starts | User decision; simpler and predictable session length |
| D16 | GHCR is the preferred container registry | Amazon ECR, other registries | Preferred only while GitHub's free usage policy for GitHub Packages fits the zero-cost constraint; re-verified before M7. If pricing or policy changes: **stop and ask the user** before switching. Never switch automatically to ECR or any other potentially paid service. |
| D17 | oxlint for frontend linting (approved) | ESLint + typescript-eslint + plugins | The current Vite `react-ts` template ships oxlint: one dependency instead of about 5. The React plugin is enabled explicitly in `.oxlintrc.json`; `react/rules-of-hooks`, `react/exhaustive-deps` and the `correctness` category are errors, verified with a failing probe file. `npm run lint` also fails on warnings. |
| D18 | Explicit minimal FastAPI dependencies (approved): `fastapi`, `uvicorn[standard]`; dev `httpx2`; `email-validator` added in M2 | `fastapi[standard]` (never installed) | The extra now also installs the OpenTelemetry SDK and exporter, Jinja2, multipart parsing and CLI tooling, none of which is used |
| D19 | One persistent Unity instance per page load: created lazily on the first `/play` visit, then hidden and paused, never recreated (approved, option A) | Recreate per visit; full page load for `/play` | Unity's `Quit()` retains about 67 MB of WebAssembly memory per instance. Measured with D19: 1 instance and a flat JS heap across repeated visits |
| D20 | Remove `com.unity.ai.inference`, `com.unity.visualscripting`, `com.unity.timeline`, `com.unity.collab-proxy`, `com.unity.multiplayer.center` (approved after audit) | Keep them | None is used or required by a retained package. Sentis alone was about 74% of the build's packed assets and caused all of its shader warnings. The AI Assistant's optional Sentis-based asset search is disabled as a result |
| D21 | Keep the whole `com.unity.feature.2d` bundle (user decision) | Replace it with only the packages used now | Kept for possible future 2D animation and visual features. Cost: about 157 KB of 2D Animation/Common code in the build |
| D22 | Play flow and storage (user decision, M4): PostgreSQL is the only permanent store of saved sessions. A completed result gets a client UUID; until the server confirms the save (`201`/`200`), it is one pending submission per tab in `sessionStorage` (UUID, payload, owner user id and a minimal state: `pending`, `failed`, or `rejected` with its status; no credentials or response bodies), then that browser record is removed. After a reload only `pending` is sent again. Authenticated results are submitted automatically; guests play freely and save after logging in, bound to that user before the first request. Nothing is submitted while auth is `unknown` or `unavailable`. Same UUID and payload on every retry: 3 automatic retries (1/2/4 s, 10 s timeout) for network errors, timeouts and `5xx` only, then manual Retry; `409`/`422` are terminal; `403` and any unexpected status are never retried automatically but offer a manual Retry. A pending submission is never sent under another account; the server takes ownership from the cookie only. Logout and discard never delete saved data; logout clears a saved summary from the screen only. A new game starts only after save or discard; no game is mounted while a restored pending submission is unresolved | Login required before playing; results in memory only; saved results kept in browser storage; `localStorage`; a queue of several results; blocking input inside Unity | Lets visitors try the game first without losing a result to a login, a reload or a failed request, while the database stays the single source of truth. Idempotency (D7) makes every retry safe. Owner binding stops one user's result from being saved under another account. Gating in React keeps Unity a pure game client |
| D23 | Client auth state in a module-level store with `useAuth()` (`useSyncExternalStore`); states `unknown`, `anonymous`, `authenticated`, `unavailable`; `/api/auth/me` once at startup with a manual Retry; a `401` sets `anonymous` (user decision, M4) | React Context provider; an auth library; a token in browser storage | Same pattern as `unityHost` and `playSession`, and readable by the play-flow store outside React. `unavailable` keeps a server outage from looking like a logout. The HttpOnly cookie stays the only credential |
| D24 | History and statistics (user decision, M5): the dashboard (`/`) is public, with an introduction and Play for guests and personal statistics only for logged-in users; `/history` and `/history/:id` use `RequireAuth` (`unknown`: wait; `unavailable`: error with Retry, no redirect; `anonymous`: redirect to `/login` with the protected location as target, also after logout on a protected page; `authenticated`: the page), and login returns there. History ordered `created_at DESC, id DESC`, 20 per page with `?page=N` in the URL. Metrics over the caller's data only, computed at read time: best = minimum, average = mean of all valid attempts (weighted by attempt), median of all valid attempts, outcome counts over all attempts, M4's half-up rounding; valid rate `validCount / attemptCount` (0% without attempts). Trend: a hand-written SVG line of the 20 most recent session averages with gaps for sessions without valid attempts. The UI health line is removed (`/api/health` stays) | Dashboard behind login; infinite scroll or keyset pagination; average of session averages; a chart library; stored aggregates | Guests keep the open play flow (D22) without seeing private data. `unavailable` must not look like a logout (D23). A page number in the URL survives reload and back. Attempt-weighted metrics give every valid reaction the same weight, so a session with one valid attempt cannot skew the average. A small hand-written SVG needs no dependency, and computing at read time can never go stale |
| D25 | Visual polish, UX and error handling (user decision, M6): **design tokens** as CSS custom properties with an instrument-like identity taken from the game (slate surfaces, signal green as the single accent, green/red/amber outcome colours always with text labels, tabular figures), WCAG AA in both themes; **themes** follow `prefers-color-scheme`, overridable by a header control (System, Light, Dark) stored in `localStorage` (`reflexlab-theme`, display preference only) and applied before the first paint; **one 640 px breakpoint**: two-row header, 4:5 game container on narrow portrait screens capped to the viewport height (16:9 otherwise), compact history table with fewer columns and in-container scrolling only; **accessibility**: skip link, labelled nav, visible focus rings, a title per route, scroll to top on push and replace navigations; **error handling**: an error boundary around the routed content (generic fallback, console-only details, reset on navigation), a Unity load-failure message with Retry through the existing host, and an `expired` reason on `anonymous` after a `401` to a request made while `authenticated`, explained on the login page (never after logout, a startup `401` or a guest; network errors and `5xx` never set `anonymous`); a timing disclaimer on the play page; real Unity loading progress from `onProgress` (indeterminate if none); loading placeholders that reserve the content's space; a README with a Mermaid diagram and screenshots. No new dependencies; Unity, the bridge, D19, D22, D23 (apart from the reason) and D24 unchanged | A CSS framework or UI library; dark-only; System-only themes without a toggle; a stacked-card history on phones; Unity-side text or palette changes; fabricated loading percentages; a `?expired=1` URL flag | The app already had the right behaviour but read like an unstyled document and overflowed on phones. Tokens and one breakpoint fix both with plain CSS. A taller container makes Unity's screen-size-scaled UI readable without a rebuild. A real table keeps its semantics on phones. The `expired` reason in the store needs no URL state and leaves every M4/M5 rule intact. A theme override is a common user expectation and costs one key in `localStorage` with no data in it |

## 13. Open items

| Item | Resolve by |
|---|---|
| ~~WebGL input timestamp accuracy~~ | Resolved in the M1 spike: `InputAction.CallbackContext.time` matches the browser event's `timeStamp` within about 2 ms, uses the same clock as `Time.realtimeSinceStartupAsDouble`, and has 1 ms granularity. This is internal consistency only; physical display and input latency were not measured. |
| ~~Development build compression vs. Vite dev server~~ | Resolved in the M1 spike: Development Builds are written uncompressed despite the Brotli setting, so Vite serves them as is. Production compression is still a Milestone 7 decision. |
| ~~Unity instance memory retained after `Quit()`~~ | Resolved by D19 (persistent instance) |
| ~~Unused `com.unity.feature.2d` members~~ | Kept intentionally (D21) |
| ~~Unity package audit~~ | Done; removals in D20 |
| AWS account eligibility and acceptable monthly cost; RDS vs. Postgres container | Before Milestone 7 |
| Production compression format and Caddy headers | Milestone 7 |
| Unity's "Made with Unity" splash screen (Player Setting): keep or disable. Input and `ready` already wait for it | Milestone 7 |
| ~~Is the GitHub repository public?~~ | Yes. Standard `ubuntu-latest` runners at no cost |
