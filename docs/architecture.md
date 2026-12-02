# Reflex Lab: Architecture

Status: **approved** (2026-12-01); deployment architecture D26 accepted 2026-12-02. Changes to decisions in this document need explicit agreement and a decision-log entry (section 12).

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
        Browser — single origin (https://reflexlab.canyalcin.work, planned / http://localhost:5173)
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

**Single origin.** In development, Vite proxies `/api` to the backend. In production (D26, being implemented in M7), Cloudflare Pages serves the static frontend and the Unity build, and a Pages Function proxies `/api` to the API on Render (section 11). This means:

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

- **Local integration work:** Development Builds. Compression settings are left unchanged (Brotli, no decompression fallback).
  - M1 spike: Unity writes Development Builds uncompressed regardless of that setting, so the Vite dev server serves them without extra headers.
- **Production (D26):** a production build with the saved settings, so Brotli-compressed `.br` files that need `Content-Encoding: br` and the right `Content-Type`. Measured in the M7 preflight: 8.82 MiB of game files, the largest 6.55 MiB (section 11). Brotli is decided; whether Cloudflare Pages actually delivers those headers is still open until the preview deployment is tested (section 13).
- **Location:** only the `Build/` folder of the output is copied to `frontend/public/unity/Build/` for local development. Build names are stable (`webGLNameFilesAsHashes: 0`) and follow the output folder's name.
- **Git:** `Build/` stays git-ignored. Production builds are distributed as GitHub Release assets, pinned by tag and checksums in the repository, and are not committed (D26 replaces D11's plan to commit them).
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
- Input is ignored while Unity's startup splash screen is showing, so no attempt can start or false-start behind it. The splash itself is a Player Setting; it stays enabled for the first deployment (D26).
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
  - Production: `https://reflexlab.canyalcin.work` (D26). The Pages Function forwards `Origin` unchanged.
  - Development: `http://localhost:5173`. The Vite proxy forwards `Origin` unchanged.
- **Failure:** a missing or mismatched `Origin` returns `403`. Non-browser clients (curl, tests) must send the header explicitly.
- **Why both SameSite and Origin checks:** SameSite works per *site* (the registrable domain), not per origin. The app runs on a subdomain of the portfolio domain, so any other subdomain counts as "same-site", and a compromised sibling could send cookie-bearing requests. Checking the exact origin closes that gap.

### Production protections (M7.2, D26; implemented and tested in the backend, not deployed)

- **Proxy secret** (`ProxySecretMiddleware`, `PROXY_AUTH_SECRET`):
  - required in production (at least 32 characters, or startup fails); normally unset in local development, where the middleware does nothing;
  - when set, every HTTP request needs exactly one `X-ReflexLab-Proxy-Secret` header with the secret, compared in constant time (`hmac.compare_digest`); a missing, wrong or duplicated header gets the same `403 {"detail": "Forbidden"}`;
  - the only exception is the exact `GET /api/health/live`, which Render's health check calls directly;
  - the header is removed from the request before the application sees it, and it is never logged;
  - it runs before the Origin check, so the public `*.onrender.com` address is unusable without the Pages Function.
- **Client IP for rate limiting:** only when the proxy secret is configured (and therefore already verified) is the client address read, and only from `X-ReflexLab-Client-IP`. It must parse as an IP address (`ipaddress`), otherwise `400`. IPv6 addresses count per `/64`; IPv4-mapped IPv6 counts as IPv4. `X-Forwarded-For`, `X-Real-IP` and any other forwarded header are never trusted. Locally (no secret) the socket peer address is used and the header is ignored.
- **Rate limiting:** login 10 attempts per client per 15 minutes, registration 5 per hour (configurable). Every attempt counts, successful or not; the check runs before any password hashing. Over the limit: `429` with `Retry-After` and a generic message that never reveals whether an account exists. The limiter is a sliding window in memory with bounded size: right for the single Render instance, but not shared between instances and reset on restart. Account lockout is a different mechanism and is not implemented.
- **Argon2 concurrency:** at most 2 hash or verify operations at once (`PASSWORD_HASH_CONCURRENCY`), because each takes 64 MiB and they run truly in parallel threads. A request that waits more than 10 s for a slot gets `503` with `Retry-After: 5`. The Argon2 parameters (`m=65536, t=3, p=4`) are unchanged.
- **Reverse proxy headers:** uvicorn's default stays: forwarded headers are trusted only from `127.0.0.1`, so behind Render's proxy neither the scheme nor the client address can be changed by request headers. The application needs neither for security: cookies are `Secure` by configuration, and the client IP comes only from the authenticated header above.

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
- **No login rate limiting or account lockout.**
  - Rate limiting for login and registration is implemented in the backend (M7.2; see Production protections above). It is in memory and per process, so it is not shared between instances and resets on restart.
  - Account lockout is a different mechanism and is not planned.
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
    config.py     pydantic-settings (APP_ENV, secrets rules, production settings of M7.2)
    db.py         engine (pre-ping, connect timeout), session dependency, naming convention
    limits.py     in-memory concurrency limiter and sliding-window rate limiter (M7.2)
    models.py     SQLAlchemy models: User, TestSession, ReactionAttempt
    schemas.py    Pydantic models (camelCase aliases on the wire): Credentials, UserOut;
                  SessionCreate (strict: StrictInt, no extra fields), SessionSummary,
                  SessionDetail, SessionPage, RecentSession, Stats
    security.py   origin-check middleware (M1); hashing, JWT, cookie helpers, current_user (M2);
                  proxy-secret middleware, client IP, rate-limit dependency, guarded Argon2 (M7.2)
    routers/      health.py, auth.py, sessions.py (POST, GET list, GET detail), stats.py
    stats.py      half-up rounding, the per-session summary (M4); user_stats aggregation (M5)
  tests/          conftest (Postgres + per-test rollback), auth, tokens, models, config,
                  health, origin check, sessions, session history, stats, user stats,
                  liveness and docs, runtime config, password hashing, proxy secret,
                  rate limits: 265 test runs
```

**Implementation**

- Synchronous SQLAlchemy 2.x (2.0-style API) with `psycopg` 3. FastAPI runs sync endpoints in a thread pool; async adds complexity and gains nothing at this scale.
- No repository or service layers beyond `stats.py`. Routers use the session directly.

**Dependencies**

- Runtime: `fastapi`, `uvicorn[standard]`, `sqlalchemy`, `psycopg[binary]`, `alembic`, `pydantic-settings`, `pyjwt`, `pwdlib[argon2]`, `email-validator` (the last three added in M2).
- Dev: `pytest`, `ruff`, `httpx2` (required by Starlette's `TestClient`).
- `fastapi[standard]` is deliberately not used (D18).

**Configuration** (environment variables): `APP_ENV` (`development` | `production`), `DATABASE_URL`, `ALLOWED_ORIGINS`, `JWT_SECRET`, `JWT_TTL_SECONDS` (86400), `COOKIE_SECURE`. Production rules: section 6.

**Added in M7.2** (defaults suit local development; `.env.example` lists them):

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8000` | Port the container listens on (`backend/Dockerfile`: `${PORT:-8000}` on `0.0.0.0`). Render sets it; `docker-compose.yml` keeps its own command on 8000 |
| `API_DOCS_ENABLED` | unset: on in development, off in production | Serves `/api/docs` and `/api/openapi.json`; when off, neither exists (404) |
| `DATABASE_CONNECT_TIMEOUT_SECONDS` | `10` (1–60) | psycopg `connect_timeout`, passed through SQLAlchemy `connect_args` |
| `PASSWORD_HASH_CONCURRENCY`, `PASSWORD_HASH_WAIT_SECONDS` | `2`, `10` | Argon2 operations at once, and the longest wait for a slot before `503` |
| `PROXY_AUTH_SECRET` | unset | Proxy secret; required in production (≥ 32 characters) |
| `LOGIN_RATE_LIMIT_ATTEMPTS`, `LOGIN_RATE_LIMIT_WINDOW_SECONDS` | `10`, `900` | Login attempts per client per window |
| `REGISTER_RATE_LIMIT_ATTEMPTS`, `REGISTER_RATE_LIMIT_WINDOW_SECONDS` | `5`, `3600` | Registration attempts per client per window |

- **Engine:** `pool_pre_ping=True` stays and replaces connections Neon closed while idle; it pings only when a connection is taken from the pool, so it never keeps the database awake. `pool_recycle` is not used: pre-ping already covers closed connections, and periodic recycling would only add reconnects. No other pool setting changed.

**Planned production values (D26, set as Render environment variables; nothing exists yet):** `APP_ENV=production`, `COOKIE_SECURE=true`, `ALLOWED_ORIGINS=https://reflexlab.canyalcin.work`, a `DATABASE_URL` for Neon's direct endpoint with `sslmode=require`, a newly generated `JWT_SECRET` and `PROXY_AUTH_SECRET` (at least 32 characters each, stored only as Render secrets; the proxy secret also as a Pages Function secret). `PORT` is set by Render.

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

## 11. Deployment (D26: accepted 2026-12-02; implementation in M7)

**Status.** The deployment *architecture* is decided (D26, section 12). Nothing has been created yet: no provider account, service, DNS record or secret exists, and the implementation items at the end of this section are open. The earlier AWS target (D14, D16) is superseded; its text is kept at the end of this section for reference.

### Target architecture

```text
Browser ──https──► reflexlab.canyalcin.work      (one new CNAME at the existing DNS provider → <project>.pages.dev)
                   Cloudflare Pages
                   ├─ static: React build (index.html with SPA fallback, hashed /assets/*)
                   ├─ static: Unity WebGL production build (/unity/Build/*, Brotli)
                   └─ Pages Function, /api/* only ──https──► <service>.onrender.com/api/*
                                                              Render Free web service (existing Dockerfile, Frankfurt)
                                                              └──TLS──► Neon PostgreSQL 17 (Free, AWS Frankfurt, direct endpoint)
```

**Hosting topology**

- **One public origin:** `https://reflexlab.canyalcin.work`. The browser only ever talks to this origin; D1 holds in production, with a Pages Function in the role that Caddy had in D14.
- **Cloudflare Pages** serves the React build and the Unity WebGL production build as static files.
- **A Cloudflare Pages Function** proxies `/api/*`, and only `/api/*`, to the API.
- **Render Free** runs FastAPI from the existing `backend/Dockerfile`. The service's `*.onrender.com` address is an internal upstream for the Pages Function, not a URL for browsers. There is no public `api.` subdomain and no CORS.
- **Neon Free** provides PostgreSQL 17.
- **Region:** Frankfurt for Render and Neon (AWS `eu-central-1` at Neon), so the API and the database are close to each other.
- **DNS:** exactly one new record will be needed, a CNAME `reflexlab` → `<project>.pages.dev` at the portfolio domain's existing DNS provider. The custom domain is added in the Pages project first, then the CNAME. Every existing record of the portfolio domain stays untouched. Pages issues the TLS certificate.

**Unity build delivery**

- **Built locally** (D11: CI does not build Unity) as a production build with the saved settings: Brotli compression, decompression fallback off, file names not hashed, splash screen on, Code Optimization "BuildTimes". The output folder is named `ReflexLab`, because Unity names the files after it.
- **Published as a GitHub Release asset**, not committed: Git history stays free of generated binaries. Release assets are public, like the game files on the site.
- **A small pin file in the repository** records the release tag and the SHA-256 checksum of each file.
- **GitHub Actions**, after CI passes on `main`, builds the frontend, downloads the pinned build, verifies the checksums and that every file is under 25 MiB, assembles the Pages output and deploys it with **Wrangler** (a Direct Upload Pages project).
- **Measured in the M7 preflight** (2026-12-02): the production game files total 8.82 MiB; the largest is `*.wasm.br` at 6.55 MiB. Uncompressed, the `.wasm` is 36.67 MiB, above the Pages limit, so compression is required. On a temporary local test server (not Cloudflare), the build started in about 2.3 s when served with `Content-Encoding: br` and the right `Content-Type`, and failed to start without the encoding header.
- **Headers:** the `.br` files need `Content-Encoding: br` plus `application/wasm`, `application/octet-stream` and `application/javascript`. The first choice is the Pages `_headers` file; whether Pages applies `Content-Encoding` from `_headers` is **not yet known and must be tested on a preview deployment before launch** (open item). If it does not, a Pages Function serves `/unity/Build/*.br` with explicit headers and `encodeBody: "manual"` (the Workers mechanism for pre-compressed bodies). A Unity setting change (decompression fallback) is the last resort and needs approval.

**API proxy and security requirements**

- **Fixed upstream:** the Render URL comes from a server-side Pages environment variable. The request path must start with `/api/`, and the target is always built on that fixed origin, so the Function cannot become an open proxy.
- **Routing:** `_routes.json` makes only `/api/*` invoke the Function. React routes, Vite assets and Unity files stay static (unlimited free requests) and outside the Function quota.
- **Forwarding:** method, path, query and body; an allowlist of request headers that includes `Cookie` and `Origin`; `X-Forwarded-For`, `-Proto` and `-Host`.
- **Responses:** status and body pass through. Every `Set-Cookie` is preserved as a separate header (`getSetCookie()` and `append`), so several cookies are never folded into one. API responses are never cached (`Cache-Control: no-store`). Redirects are not followed blindly (`redirect: "manual"`), because Workers would forward cookies to any redirect target.
- **Errors:** an unreachable upstream returns a generic `502` JSON body without internal details; the frontend already treats `5xx` as "unavailable" with Retry.
- **The security model is unchanged:** the cookie stays `HttpOnly`, `SameSite=Strict`, `Path=/api`, host-only on the public origin, and `Secure` (`COOKIE_SECURE=true`). The Origin check uses `ALLOWED_ORIGINS=https://reflexlab.canyalcin.work`, and the Function forwards the browser's `Origin` unchanged. No CORS is needed.
- **The public Render URL must not bypass Cloudflare-side controls.** The cookie is never sent to it and the Origin check blocks cross-site browser writes, but scripts can call it directly. Two requirements close that gap. The **backend side is implemented and tested (M7.2)**: the proxy secret check (every request except the liveness endpoint needs `X-ReflexLab-Proxy-Secret`) and **rate limiting on login and registration** keyed by `X-ReflexLab-Client-IP`, trusted only after the secret is verified (section 6). **Still open (stage 3):** the Pages Function must send both headers. It sets the secret from its server-side secret, and the client IP from Cloudflare's connection data (`CF-Connecting-IP`), replacing any values the browser sent; contract §1.

**Database and migrations**

- **Connection:** Neon's direct (non-pooler) endpoint with TLS (`sslmode=require`), using the existing SQLAlchemy 2.x and psycopg 3 stack. `pool_pre_ping=True` (already set) reconnects after Neon suspends idle connections; the connect timeout is 10 s (`DATABASE_CONNECT_TIMEOUT_SECONDS`, M7.2).
- **Migrations:** Alembic, as today. For the initial single-instance deployment the proposed strategy is to run `alembic upgrade head` before starting the application in the Render start command, because Render Free has no pre-deploy step. This is subject to review: the container command of M7.2 deliberately does **not** run migrations yet.
- **Rules:**
  - migrations must be backward-compatible (expand, then contract in a later release), because the previous version keeps serving until the new one is healthy;
  - a Neon snapshot is taken before every deployment that contains a migration;
  - rollbacks (Render's or Pages') never reverse a database migration.

**Operational constraints: free-tier snapshot, checked on 2026-12-02**

These limits come from the providers' official pages on that date. They can change and **must be checked again before the actual deployment** and at every later release.

| Service | Limits relevant to ReflexLab |
|---|---|
| Render Free web service | Spins down after 15 minutes without inbound traffic; spin-up takes about one minute. 750 free instance hours per workspace and month; when they run out, all free services are suspended until the next month. 0.1 CPU and 512 MB RAM; may be restarted at any time; ephemeral filesystem, no persistent disk, no shell. 5 GB of included outbound bandwidth per month (Hobby workspace); without a payment method, exceeding it suspends the services until the next month (with one: $0.15/GB). `PORT` defaults to 10000 and the app must bind `0.0.0.0`. Pre-deploy commands are a paid feature. (Free Render Postgres expires after 30 days and is not used.) |
| Neon Free | 100 CU-hours of compute per project and month; 1 GB storage per project; 5 GB public network transfer per project and month. Scale to zero after 5 minutes, which cannot be disabled; waking usually takes a few hundred milliseconds, and idle connections are closed on suspend. Restore history of 6 hours (1 GB of changes) and 1 manual snapshot. Exhausting compute or transfer suspends the compute until the next billing period; a full storage quota makes writes fail; none of these limits delete data |
| Cloudflare Pages Free | 25 MiB per file, 20,000 files per site. Static requests are free and unlimited. Functions count toward the Workers Free quota: 100,000 requests per day and 10 ms CPU per request. `_routes.json` allows at most 100 rules. A Direct Upload project cannot be switched to Git integration later |
| GitHub Releases | Each asset under 2 GiB, up to 1,000 assets per release, no limit on total size or bandwidth |

**Consequences of these limits:**

- **Nothing may keep Neon awake.** A 0.25 CU compute running all month needs about 186 CU-hours, more than the 100 included, so the database would be suspended in mid-month. Render's health check and any uptime monitor therefore use the liveness endpoint without database access (`/api/health/live`, implemented in M7.2; contract §4).
- **Cold starts are accepted at first.** The first request after an idle period can take about a minute. The frontend's "unavailable" and Retry paths already handle it; a clearer "waking up" message is planned. A keep-awake ping is not used initially.
- **Argon2 on a small instance.** Password hashing (64 MiB, 3 passes, 4 lanes per hash) runs in parallel threads; on 512 MB and 0.1 CPU, a few concurrent logins could exhaust memory. A concurrency limit of 2 operations is implemented (M7.2, section 6); measurements on Render are still planned, and the parameters stay unchanged unless approved.

**Cost policy: the user decides any spend**

- No paid resource is created without explicit approval.
- No payment method is added to any provider by default, and no plan is upgraded automatically.
- If a provider's terms or pricing change, or a deployment would incur a cost, work stops for the user's decision. There is no automatic switch to a paid alternative.

**Data policy**

- Production PostgreSQL starts empty.
- Local development and test data are not migrated to production.
- Local Docker volumes and the local PostgreSQL data stay untouched by deployment work.

### Implementation items (M7, not yet done)

| Item | Stage ([plan](development-plan.md#m7-deployment-day-10)) | Status |
|---|---|---|
| Confirm on a preview deployment that Pages delivers `Content-Encoding: br` and the right `Content-Type` from `_headers`; otherwise use the Pages Function fallback for `/unity/Build/*.br` | 6 | To verify |
| Release packaging of the Unity build and the pin-file format (tag, SHA-256, size check) | 4 | Open |
| Unity file names with `.br` in `unityLoader.ts`, configurable by environment (local development keeps the uncompressed Development Build) | 3 | Open |
| Render `$PORT` handling: the container listens on `${PORT:-8000}` on `0.0.0.0` | 2 | Done (M7.2) |
| Reverse proxy headers: uvicorn defaults kept (no forwarded header trusted); documented | 2 | Done (M7.2) |
| Running `alembic upgrade head` before the app starts on Render | 5 | Open: not in the container command; decided at provider setup |
| `GET /api/health/live` (no database access) | 2 | Done (M7.2) |
| Neon connect timeout (10 s, configurable) with `pool_pre_ping` | 2 | Done (M7.2) |
| Argon2 concurrency limit (2 slots, 503 with `Retry-After` when busy) | 2 | Done (M7.2) |
| Argon2 performance and memory measurements on Render | 6 | Open |
| Proxy secret validation in the backend | 2 | Done (M7.2) |
| Proxy secret generation and storage (Render and Pages Function secrets) | 5 | Open |
| Pages Function sends `X-ReflexLab-Proxy-Secret` and `X-ReflexLab-Client-IP` | 3 | Open |
| Rate limiting for login and registration (in memory, per process) | 2 | Done (M7.2) |
| Production Content Security Policy and other security headers (`_headers`), tested with Unity | 3, 6 | Open |
| `/api/docs` and the OpenAPI schema in production: off by default (`API_DOCS_ENABLED`) | 2 | Done (M7.2) |
| Database backups (`pg_dump`, private storage), automation and restore tests | 5–7 | Open |
| Privacy notice and any applicable legal requirements | 7 | Decision pending |
| Identify the DNS provider of `canyalcin.work`; configure the CNAME | 7 | Open |

### Superseded target (D14, D16), kept for reference

This was the approved deployment target until 2026-12-02. D26 supersedes it: no EC2, Compose in production, Caddy, RDS, GHCR, SSM or AWS budget alert is used. What stays valid: one public origin (D1), migrations as an explicit step before the new code serves, no paid DNS (one record at the existing provider), and the rule that the user decides any spend and that nothing switches automatically to a paid service.

> **Target architecture (approved)**
>
> ```text
> reflexlab.<portfolio-domain>  ──A record──►  EC2 (Elastic IP)
>                                               └─ docker compose
>                                                   ├─ caddy  (Let's Encrypt TLS, static frontend, /api → api)
>                                                   └─ api    (FastAPI image)
>                                               ──► RDS PostgreSQL (private)
> ```
>
> **Pipeline**
>
> - **CI/CD:** GitHub Actions builds the images and pushes them to **GHCR**, the preferred registry (D16).
>   - GHCR is used only while GitHub's free usage policy for GitHub Packages fits the zero-cost constraint. The policy is re-checked before M7.
>   - If pricing or policy changes, work stops for the user's decision. There is no automatic fallback to ECR or any other potentially paid service.
> - **Deploy:** AWS SSM Run Command, authenticated through GitHub OIDC. No SSH keys and no long-lived AWS keys.
> - **Migrations:** run as a one-off step before the new containers start: `docker compose run --rm api alembic upgrade head`.
>
> **DNS:** an `A` record for the subdomain at the portfolio domain's existing DNS provider. No Route 53 hosted zone, which costs $0.50/month. Caddy gets TLS certificates from Let's Encrypt for free.
>
> **Cost policy: the user decides any spend**
>
> - Nothing is purchased or created without explicit approval.
> - An AWS Budgets alert is set at $1 before any resource is created.
> - Free-tier eligibility depends on the AWS account's creation date:
>   - **Accounts opened from 15 July 2025:** credit-based Free plan, up to $200 in credits, ending after 6 months or when the credits run out.
>   - **Older accounts:** the legacy 12-month allowances, which may already have expired.
> - The fallback that lowers cost is Postgres in a container on the same EC2 instance instead of RDS. It trades managed backups for roughly half the monthly cost. It is decided at deployment time.

**Sources for the snapshot (2026-12-02):** [Render free instances](https://render.com/docs/free), [Render outbound bandwidth](https://render.com/docs/outbound-bandwidth), [Render web services (`PORT`)](https://render.com/docs/web-services), [Render pre-deploy on paid plans](https://render.com/docs/deploy-rails-8), [Neon plans](https://neon.com/docs/introduction/plans), [Neon connection latency](https://neon.com/docs/connect/connection-latency), [Neon connection pooling](https://neon.com/docs/connect/connection-pooling), [Cloudflare Pages limits](https://developers.cloudflare.com/pages/platform/limits/), [Pages Functions routing](https://developers.cloudflare.com/pages/functions/routing/), [Pages headers](https://developers.cloudflare.com/pages/configuration/headers/), [Pages Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/), [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [Workers Headers](https://developers.cloudflare.com/workers/runtime-apis/headers/), [Workers Response](https://developers.cloudflare.com/workers/runtime-apis/response/), [GitHub releases](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases), [Unity web deployment](https://docs.unity3d.com/Manual/webgl-deploying.html).

## 12. Decision log

| # | Decision | Alternatives considered | Rationale |
|---|---|---|---|
| D1 | Single origin (proxy in dev, Caddy in prod). *Production proxy updated by D26: a Cloudflare Pages Function instead of Caddy; the single origin itself is unchanged* | Separate API domain with CORS | No CORS, simple cookie auth, Unity needs no URL |
| D2 | Unity emits results; React owns API calls | Unity calls the API with a token | Unity stays free of auth and secrets; one HTTP client; testable boundary |
| D3 | Canvas-scoped CustomEvent bridge, own loader | `react-unity-webgl` | No dependency; full lifecycle control; Unity 6 compatibility in our hands |
| D4 | HttpOnly SameSite=Strict JWT cookie + Origin check | Bearer token in `localStorage` | Not readable by XSS; Origin check covers same-site sibling subdomains |
| D5 | Stateless 24 h JWT, no refresh tokens | Server-side sessions; refresh tokens | Smallest correct MVP; revocation limitation documented |
| D6 | Sync SQLAlchemy + psycopg 3 | Async SQLAlchemy + asyncpg | Simpler code, tests and migrations; no throughput need |
| D7 | Client-generated session UUID as idempotency key | Server ids + duplicates on retry | Safe retries, StrictMode-safe; one column |
| D8 | `text` + CHECK for outcome | Native ENUM | Easier Alembic migrations |
| D9 | Rule ranges validated in the API (versioned), structure in the DB | Everything in the DB | Game rules can evolve without migrating history |
| D10 | camelCase JSON on the wire | snake_case on the wire | Natural for TS and the Unity payload; one alias generator in Pydantic |
| D11 | Unity build not built in CI; prod build committed after approval. *Delivery updated by D26: production builds are published as GitHub Release assets and pinned in the repository, not committed; Unity is still not built in CI* | GameCI | Licence setup and 10–20 min builds outweigh the benefit |
| D12 | Dev builds for integration; compression unchanged for now. *Compression resolved by D26: Brotli is approved for production builds. Still open: delivery of `Content-Encoding: br` and the MIME types through Cloudflare Pages, until the preview deployment is tested (section 13); the M7 preflight tested the headers only on a temporary local server* | Change compression now | User decision: compression and headers decided at deployment |
| D13 | Python 3.13 pinned via uv | System Python 3.15 | Library wheel availability; local/Docker parity |
| D14 | **Superseded by D26 (2026-12-02).** Original decision: EC2 + Compose + Caddy + RDS. No longer applies: EC2, Compose in production, Caddy, RDS and the SSM deploy. Still valid: one public origin, migrations as an explicit step, one DNS record at the existing provider | ECS/Fargate, CloudFront + S3 | Least infrastructure for a single-developer MVP |
| D15 | Every outcome counts toward exactly 5 attempts | Repeat attempts after false starts | User decision; simpler and predictable session length |
| D16 | **Superseded by D26 (2026-12-02).** Original decision: GHCR is the preferred container registry. No longer applies: D26 needs no container registry (Render builds the existing Dockerfile). Still valid as a general rule for every provider: stop and ask before any switch when pricing or policy changes, and never switch automatically to a potentially paid service | Amazon ECR, other registries | Preferred only while GitHub's free usage policy for GitHub Packages fits the zero-cost constraint; re-verified before M7. If pricing or policy changes: **stop and ask the user** before switching. Never switch automatically to ECR or any other potentially paid service. |
| D17 | oxlint for frontend linting (approved) | ESLint + typescript-eslint + plugins | The current Vite `react-ts` template ships oxlint: one dependency instead of about 5. The React plugin is enabled explicitly in `.oxlintrc.json`; `react/rules-of-hooks`, `react/exhaustive-deps` and the `correctness` category are errors, verified with a failing probe file. `npm run lint` also fails on warnings. |
| D18 | Explicit minimal FastAPI dependencies (approved): `fastapi`, `uvicorn[standard]`; dev `httpx2`; `email-validator` added in M2 | `fastapi[standard]` (never installed) | The extra now also installs the OpenTelemetry SDK and exporter, Jinja2, multipart parsing and CLI tooling, none of which is used |
| D19 | One persistent Unity instance per page load: created lazily on the first `/play` visit, then hidden and paused, never recreated (approved, option A) | Recreate per visit; full page load for `/play` | Unity's `Quit()` retains about 67 MB of WebAssembly memory per instance. Measured with D19: 1 instance and a flat JS heap across repeated visits |
| D20 | Remove `com.unity.ai.inference`, `com.unity.visualscripting`, `com.unity.timeline`, `com.unity.collab-proxy`, `com.unity.multiplayer.center` (approved after audit) | Keep them | None is used or required by a retained package. Sentis alone was about 74% of the build's packed assets and caused all of its shader warnings. The AI Assistant's optional Sentis-based asset search is disabled as a result |
| D21 | Keep the whole `com.unity.feature.2d` bundle (user decision) | Replace it with only the packages used now | Kept for possible future 2D animation and visual features. Cost: about 157 KB of 2D Animation/Common code in the build |
| D22 | Play flow and storage (user decision, M4): PostgreSQL is the only permanent store of saved sessions. A completed result gets a client UUID; until the server confirms the save (`201`/`200`), it is one pending submission per tab in `sessionStorage` (UUID, payload, owner user id and a minimal state: `pending`, `failed`, or `rejected` with its status; no credentials or response bodies), then that browser record is removed. After a reload only `pending` is sent again. Authenticated results are submitted automatically; guests play freely and save after logging in, bound to that user before the first request. Nothing is submitted while auth is `unknown` or `unavailable`. Same UUID and payload on every retry: 3 automatic retries (1/2/4 s, 10 s timeout) for network errors, timeouts and `5xx` only, then manual Retry; `409`/`422` are terminal; `403` and any unexpected status are never retried automatically but offer a manual Retry. A pending submission is never sent under another account; the server takes ownership from the cookie only. Logout and discard never delete saved data; logout clears a saved summary from the screen only. A new game starts only after save or discard; no game is mounted while a restored pending submission is unresolved | Login required before playing; results in memory only; saved results kept in browser storage; `localStorage`; a queue of several results; blocking input inside Unity | Lets visitors try the game first without losing a result to a login, a reload or a failed request, while the database stays the single source of truth. Idempotency (D7) makes every retry safe. Owner binding stops one user's result from being saved under another account. Gating in React keeps Unity a pure game client |
| D23 | Client auth state in a module-level store with `useAuth()` (`useSyncExternalStore`); states `unknown`, `anonymous`, `authenticated`, `unavailable`; `/api/auth/me` once at startup with a manual Retry; a `401` sets `anonymous` (user decision, M4) | React Context provider; an auth library; a token in browser storage | Same pattern as `unityHost` and `playSession`, and readable by the play-flow store outside React. `unavailable` keeps a server outage from looking like a logout. The HttpOnly cookie stays the only credential |
| D24 | History and statistics (user decision, M5): the dashboard (`/`) is public, with an introduction and Play for guests and personal statistics only for logged-in users; `/history` and `/history/:id` use `RequireAuth` (`unknown`: wait; `unavailable`: error with Retry, no redirect; `anonymous`: redirect to `/login` with the protected location as target, also after logout on a protected page; `authenticated`: the page), and login returns there. History ordered `created_at DESC, id DESC`, 20 per page with `?page=N` in the URL. Metrics over the caller's data only, computed at read time: best = minimum, average = mean of all valid attempts (weighted by attempt), median of all valid attempts, outcome counts over all attempts, M4's half-up rounding; valid rate `validCount / attemptCount` (0% without attempts). Trend: a hand-written SVG line of the 20 most recent session averages with gaps for sessions without valid attempts. The UI health line is removed (`/api/health` stays) | Dashboard behind login; infinite scroll or keyset pagination; average of session averages; a chart library; stored aggregates | Guests keep the open play flow (D22) without seeing private data. `unavailable` must not look like a logout (D23). A page number in the URL survives reload and back. Attempt-weighted metrics give every valid reaction the same weight, so a session with one valid attempt cannot skew the average. A small hand-written SVG needs no dependency, and computing at read time can never go stale |
| D25 | Visual polish, UX and error handling (user decision, M6): **design tokens** as CSS custom properties with an instrument-like identity taken from the game (slate surfaces, signal green as the single accent, green/red/amber outcome colours always with text labels, tabular figures), WCAG AA in both themes; **themes** follow `prefers-color-scheme`, overridable by a header control (System, Light, Dark) stored in `localStorage` (`reflexlab-theme`, display preference only) and applied before the first paint; **one 640 px breakpoint**: two-row header, 4:5 game container on narrow portrait screens capped to the viewport height (16:9 otherwise), compact history table with fewer columns and in-container scrolling only; **accessibility**: skip link, labelled nav, visible focus rings, a title per route, scroll to top on push and replace navigations; **error handling**: an error boundary around the routed content (generic fallback, console-only details, reset on navigation), a Unity load-failure message with Retry through the existing host, and an `expired` reason on `anonymous` after a `401` to a request made while `authenticated`, explained on the login page (never after logout, a startup `401` or a guest; network errors and `5xx` never set `anonymous`); a timing disclaimer on the play page; real Unity loading progress from `onProgress` (indeterminate if none); loading placeholders that reserve the content's space; a README with a Mermaid diagram and screenshots. No new dependencies; Unity, the bridge, D19, D22, D23 (apart from the reason) and D24 unchanged | A CSS framework or UI library; dark-only; System-only themes without a toggle; a stacked-card history on phones; Unity-side text or palette changes; fabricated loading percentages; a `?expired=1` URL flag | The app already had the right behaviour but read like an unstyled document and overflowed on phones. Tokens and one breakpoint fix both with plain CSS. A taller container makes Unity's screen-size-scaled UI readable without a rebuild. A real table keeps its semantics on phones. The `expired` reason in the store needs no URL state and leaves every M4/M5 rule intact. A theme override is a common user expectation and costs one key in `localStorage` with no data in it |
| D26 | Deployment architecture (user decision, M7; accepted 2026-12-02; supersedes D14 and D16, updates D1, D11 and D12): one public origin `https://reflexlab.canyalcin.work`. **Cloudflare Pages** serves the React build and the Unity production build; a **Pages Function** proxies only `/api/*` (`_routes.json`) to **FastAPI on Render Free** (existing Dockerfile, Frankfurt) with a fixed upstream from a server-side variable, `Cookie`/`Origin` forwarding, every `Set-Cookie` preserved, no caching and no open proxy; **Neon Free** PostgreSQL 17 (Frankfurt, direct endpoint, TLS). The cookie, SameSite, Path, Secure and Origin model is unchanged and no CORS is added. **Unity delivery:** local production builds published as GitHub Release assets, pinned by tag and SHA-256 in the repository; GitHub Actions verifies checksums and the 25 MiB per-file limit, assembles and deploys with Wrangler. Unity settings unchanged (Brotli, no decompression fallback, unhashed names, splash on); delivery of `Content-Encoding: br` and the MIME types through Cloudflare Pages stays open until the preview deployment is tested. **Migrations:** `alembic upgrade head` before the app starts (proposed; subject to implementation review), backward-compatible changes only, a Neon snapshot before migration deploys, rollbacks never reverse migrations. **Requirements at acceptance:** a proxy secret header and rate limiting so the public Render URL cannot bypass Cloudflare-side controls, a database-free liveness endpoint, an Argon2 concurrency limit (backend side implemented in M7.2; the Pages Function side is open; section 11). Production starts with an empty database; no local data is migrated. No paid resource, payment method or automatic upgrade without approval. Free-tier limits as of 2026-12-02 and the open implementation items: section 11 | D14/D16 (EC2 + Caddy + RDS, GHCR); a separate `api.` subdomain with CORS; committing Unity builds to Git; Pages' Git integration; R2 for Unity files; Koyeb, Cloud Run, Railway, Fly.io; Supabase | Keeps D1 and the whole cookie and Origin model without CORS. The site and the game load from a CDN without cold starts; only the API sleeps. Neon keeps data within its limits instead of expiring it. Git history stays free of binaries, and every deploy runs after CI with a verified, pinned Unity build. Standard pieces (a Docker image, Postgres, static files) keep a later move to another provider a configuration change. $0 per month |

## 13. Open items

| Item | Resolve by |
|---|---|
| ~~WebGL input timestamp accuracy~~ | Resolved in the M1 spike: `InputAction.CallbackContext.time` matches the browser event's `timeStamp` within about 2 ms, uses the same clock as `Time.realtimeSinceStartupAsDouble`, and has 1 ms granularity. This is internal consistency only; physical display and input latency were not measured. |
| ~~Development build compression vs. Vite dev server~~ | Resolved in the M1 spike: Development Builds are written uncompressed despite the Brotli setting, so Vite serves them as is. Production compression was decided in D26 (Brotli). |
| ~~Unity instance memory retained after `Quit()`~~ | Resolved by D19 (persistent instance) |
| ~~Unused `com.unity.feature.2d` members~~ | Kept intentionally (D21) |
| ~~Unity package audit~~ | Done; removals in D20 |
| ~~AWS account eligibility and acceptable monthly cost; RDS vs. Postgres container~~ | Resolved by D26: no AWS; Render Free and Neon Free at $0 |
| ~~Production compression format and Caddy headers~~ | Compression resolved by D26: Brotli production builds; no Caddy. Header delivery on Cloudflare Pages is the separate open item below |
| Cloudflare Pages delivers `Content-Encoding: br` and the right `Content-Type` for the Unity `.br` files (from `_headers`, or the Pages Function fallback). Open: so far tested only on a temporary local server, not on Cloudflare | M7 preview deployment (section 11) |
| ~~Unity's "Made with Unity" splash screen (Player Setting): keep or disable~~ | Decided for the initial deployment (D26): kept enabled. Input and `ready` already wait for it. Revisiting it after launch is optional and does not block deployment |
| The remaining M7 implementation items: the Pages Function and its proxy headers, migrations at startup, Render measurements, CSP, backups, privacy notice, DNS (the backend items of stage 2 are done; section 11) | M7 (section 11) |
| ~~Is the GitHub repository public?~~ | Yes. Standard `ubuntu-latest` runners at no cost |
