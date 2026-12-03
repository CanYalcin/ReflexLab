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
        Browser — single origin (https://reflextest.canyalcin.work, planned / http://localhost:5173)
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

**Single origin.** In development, Vite proxies `/api` to the backend. In production (D26, D27; being implemented in M7), Cloudflare Workers Static Assets serves the static frontend and the Unity build, and the Worker proxies `/api` to the API on Render (section 11). This means:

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
   - `unityBuild.ts` (M7.3) is the only place that knows the build's file names, for the development and the production build;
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
- **Which build the frontend loads (M7.3):** fixed at build time by `VITE_UNITY_BUILD`, resolved in `src/game/unityBuild.ts`:
  - unset or `development` (the default for `npm run dev`, `npm test` and a plain `npm run build`): `ReflexLab.loader.js`, `.data`, `.framework.js`, `.wasm`;
  - `production` (the deployment build, M7.4): the same loader name plus `ReflexLab.data.br`, `.framework.js.br`, `.wasm.br`;
  - any other value stops `vite`, `vite build` and the tests with an error, and after every `vite build` a check fails if the output holds Unity files that do not match the selected build (for example a production build next to only the Development Build). An output without Unity files (CI) only gets a note naming the files the deployment must add.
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
  - Production: `https://reflextest.canyalcin.work` (D26, D27). The Worker forwards `Origin` unchanged.
  - Development: `http://localhost:5173`. The Vite proxy forwards `Origin` unchanged.
- **Failure:** a missing or mismatched `Origin` returns `403`. Non-browser clients (curl, tests) must send the header explicitly.
- **Why both SameSite and Origin checks:** SameSite works per *site* (the registrable domain), not per origin. The app runs on a subdomain of the portfolio domain, so any other subdomain counts as "same-site", and a compromised sibling could send cookie-bearing requests. Checking the exact origin closes that gap.

### Production protections (M7.2, D26; implemented and tested in the backend; running on the preview and production Render services)

- **Proxy secret** (`ProxySecretMiddleware`, `PROXY_AUTH_SECRET`):
  - required in production (at least 32 characters, or startup fails); normally unset in local development, where the middleware does nothing;
  - when set, every HTTP request needs exactly one `X-ReflexLab-Proxy-Secret` header with the secret, compared in constant time (`hmac.compare_digest`); a missing, wrong or duplicated header gets the same `403 {"detail": "Forbidden"}`;
  - the only exception is the exact `GET /api/health/live`, which Render's health check calls directly;
  - the header is removed from the request before the application sees it, and it is never logged;
  - it runs before the Origin check, so the public `*.onrender.com` address is unusable without the Worker.
- **Client IP for rate limiting:** only when the proxy secret is configured (and therefore already verified) is the client address read, and only from `X-ReflexLab-Client-IP`. It must parse as an IP address (`ipaddress`), otherwise `400`. IPv6 addresses count per `/64`; IPv4-mapped IPv6 counts as IPv4. `X-Forwarded-For`, `X-Real-IP` and any other forwarded header are never trusted. Locally (no secret) the socket peer address is used and the header is ignored.
- **Rate limiting:** login 10 attempts per client per 15 minutes, registration 5 per hour (configurable). Every attempt counts, successful or not; the check runs before any password hashing. Over the limit: `429` with `Retry-After` and a generic message that never reveals whether an account exists. The limiter is a sliding window in memory with bounded size: right for the single Render instance, but not shared between instances and reset on restart. Account lockout is a different mechanism and is not implemented.
- **Argon2 concurrency:** at most 2 hash or verify operations at once (`PASSWORD_HASH_CONCURRENCY`), because each takes 64 MiB and they run truly in parallel threads. A request that waits more than 10 s for a slot gets `503` with `Retry-After: 5`. The Argon2 parameters (`m=65536, t=3, p=4`) are unchanged.
- **Reverse proxy headers:** uvicorn's default stays: forwarded headers are trusted only from `127.0.0.1`, so behind Render's proxy neither the scheme nor the client address can be changed by request headers. The application needs neither for security: cookies are `Secure` by configuration, and the client IP comes only from the authenticated header above.
- **The Worker side (M7.3, implemented and unit-tested; deployed on the preview Worker, the production Worker not deployed yet):** it sets both headers on every forwarded request, replacing any browser values, takes the client IP only from Cloudflare's `CF-Connecting-IP`, and never forwards `X-Forwarded-For` or `X-Real-IP` ([api-contract.md §1](api-contract.md#worker-production-proxy-d27)). Cloudflare's own documentation does not state that a client cannot pre-set `CF-Connecting-IP`, and this has **not** been tested: M7.5 confirmed only that different public IPs get separate rate-limit buckets (section 11).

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

**Planned production values (D26, D27, set as Render environment variables; nothing exists yet):** `APP_ENV=production`, `COOKIE_SECURE=true`, `ALLOWED_ORIGINS=https://reflextest.canyalcin.work`, a `DATABASE_URL` for Neon's direct endpoint with `sslmode=require`, a newly generated `JWT_SECRET` and `PROXY_AUTH_SECRET` (at least 32 characters each, stored only as Render secrets; the proxy secret also as a secret of the production Worker). `PORT` is set by Render. The preview backend gets its own values (section 11).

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
             unityBuild.ts (development or production build file names, VITE_UNITY_BUILD),
             bridge.ts (event envelope), sessionResult.ts (v1 parser, summary),
             playSession.ts (play state above the route, submission and retries),
             pendingSubmission.ts (the sessionStorage record)
  pages/     DashboardPage.tsx, HistoryPage.tsx, SessionDetailPage.tsx, PlayPage.tsx,
             AuthPages.tsx (login, register), NotFoundPage.tsx
  components/ AuthNav.tsx (header auth area), ThemeSelect.tsx (System, Light, Dark),
             TrendChart.tsx (SVG in real pixels), useElementWidth.ts (ResizeObserver hook),
             AttemptsTable.tsx (attempts table, outcome chips, SessionStats; play and detail),
             MsFigure.tsx (a value with a smaller unit), Placeholders.tsx (loading placeholders),
             StatusMessages.tsx (loading and error states, the cold-start hint)
  shell/     PageErrorBoundary.tsx, pageTitle.ts (usePageTitle), ScrollToTop.tsx
  theme/     themeStore.ts (theme choice, data-theme, localStorage)
  format.ts  dates in the browser's timezone (long and compact), milliseconds, valid rate
  index.css  design tokens and all styles (D25)
frontend/public/unity/Build/   Unity WebGL output (git-ignored until approved)
frontend/wrangler.jsonc        the Cloudflare Worker "reflextest" and its preview environment (D27)
frontend/public/_headers       static headers: security headers, CSP, caching, Unity Brotli (M7.3)
frontend/edge/worker.ts        the Worker entry point: /api to the proxy, other misses to the assets
frontend/edge/apiProxy.ts      the API proxy logic; edge/staticHeaders.ts the static security headers
frontend/deploy/workerConfig.ts wrangler.jsonc, _headers, CSP hash and leak checks; a Vite plugin after every build
frontend/unity-release.json    the Unity release pin (tag, size, SHA-256 per file; unconfigured until a release exists)
frontend/deploy/unityRelease.ts, deployConfig.ts   pin schema, packaging, verified download/assembly; deployment preflight
frontend/deploy/*-*.ts         the scripts CI runs (package, assemble, verify output, preflight); M7.4
```

- **Routes:** `/login`, `/register`, `/` (dashboard), `/play`, `/history`, `/history/:id`.
  - Public: `/`, `/play` (guests play, D22), `/login`, `/register`. The dashboard shows statistics only to logged-in users (D24).
  - `RequireAuth` (M5, D24) protects `/history` and `/history/:id`: it waits while the auth state is `unknown`, shows an error with Retry while `unavailable` (never treated as logged out, D23), and redirects `anonymous` users to `/login` with the protected location as the redirect target.
- **Play flow (M4):** the pending submission, its submission and retries are specified in [api-contract.md §6.3](api-contract.md#63-react-responsibilities-on-sessioncompleted) (D22).
- **Dependencies:**
  - Runtime: `react`, `react-dom`, `react-router`.
  - Dev: `vite`, `@vitejs/plugin-react`, `typescript` (7, native compiler), `oxlint` (D17), `vitest`, `jsdom`, `@testing-library/react`, `@testing-library/dom`, `@testing-library/jest-dom`, and `wrangler` (pinned exactly to 4.170.0, M7.4).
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
  - a document title per route (`<Page> · ReflexTest`, the public product name, D27);
  - WCAG AA contrast in both themes;
  - outcome colours always paired with a text label.
- **Navigation:** push and replace navigations scroll to the top; back and forward keep the browser's behaviour.
- **Loading:** pages that load data show static placeholders with the shape of the content (no animation), so nothing jumps when it arrives; a visually hidden status announces the loading. The game shows Unity's real download progress, then an indeterminate start phase.
- **Theme switches** turn transitions off for two frames, so every element changes at once.
- **Errors:**
  - an error boundary around the routed content shows a generic fallback with Reload and a link to the dashboard, and resets when the location changes;
  - error copy says what happened and what to do next. It never shows server `detail` strings, stack traces, request URLs or internal identifiers; details go to the console only.
- **API cold starts and limits (M7.3):** the production API sleeps after 15 minutes and takes about a minute to wake (D26).
  - The startup login check allows 60 s (other requests 10 s); after 5 s the page explains the possible cold start, and the dashboard offers Play meanwhile, because the game needs no server.
  - "Can't reach the server" (network errors, timeouts, `502`, `504`) says the server may be starting up, with a manual Retry.
  - Login and registration show `429` as too many attempts and `503` as busy, each with the wait from `Retry-After`; nothing is retried automatically, and the `429` text is the same whether or not the account exists.
  - The play flow's submission rules (D22) are unchanged; only its messages mention the cold start.

## 10. Local development

| Service | How it runs |
|---|---|
| PostgreSQL 17 | `docker compose up -d db`. Bound to `127.0.0.1:5432`. Databases: `reflexlab` (dev) and `reflexlab_test` (tests) |
| FastAPI | Compose service `api` (added in Milestone 1), or `uv run` on the host for debugging |
| Vite dev server | On the host (`npm run dev`, port 5173). Proxies `/api` → `127.0.0.1:8000` |
| Unity | Editor; Development Builds copied into `frontend/public/unity/Build/` |

## 11. Deployment (D26 and D27, accepted 2026-12-02; implementation in M7)

**Status.** The deployment *architecture* is decided (D26, with its Cloudflare platform part replaced by D27; section 12). The backend (M7.2), the frontend and Worker code (M7.3) and the deployment tooling (M7.4) are implemented. State on 2026-12-03:
- the preview (Worker `reflextest-preview`, its own Render service and the Neon `preview` branch) is deployed, and it passed the M7.5 acceptance tests;
- the production backend is deployed on Render (Live), and the production database is created and migrated to `0003`;
- the production Worker `reflextest` exists but still serves its initial dashboard placeholder: the production application has not been deployed yet, its custom domain is not attached, and `ENABLE_PRODUCTION_DEPLOYMENT` stays disabled until launch approval (implementation items at the end of this section).

The earlier AWS target (D14, D16) and D26's Cloudflare Pages platform are superseded; summaries are kept at the end of this section for reference.

### Target architecture

```text
Browser ──https──► reflextest.canyalcin.work   (Workers Custom Domain on the existing Cloudflare zone canyalcin.work)
                   Cloudflare Worker "reflextest" with Workers Static Assets (D27)
                   ├─ static, served without running the Worker: React build (hashed /assets/*),
                   │  Unity loader (/unity/Build/ReflexLab.loader.js)
                   ├─ static SPA fallback: index.html for React routes
                   ├─ Worker code for exactly the three Brotli Unity files (/unity/Build/ReflexLab.*.br),
                   │  from the assets binding, sent as stored (encodeBody: "manual")
                   └─ Worker code for /api and /api/* (run_worker_first) ──https──► <service>.onrender.com/api/*
                                                              Render Free web service (existing Dockerfile, Frankfurt)
                                                              └──TLS──► Neon PostgreSQL 17 (Free, AWS Frankfurt, direct endpoint)
```

**Naming (D27).** The public product is **ReflexTest**, at `https://reflextest.canyalcin.work`; the Cloudflare Worker is `reflextest` (preview: `reflextest-preview`). The repository, the codebase, the Unity project and its Product Name, and internal identifiers stay **ReflexLab**: storage keys (`reflexlab-theme`, `reflexlab.pendingSubmission`), the `reflexlab` bridge event, the `X-ReflexLab-*` proxy headers, the `reflexlab_token` cookie, the Unity file names and its cache namespace.

**Hosting topology**

- **One public origin:** `https://reflextest.canyalcin.work`. The browser only ever talks to this origin; D1 holds in production, with the Worker in the role that Caddy had in D14.
- **Workers Static Assets** serves the React build and the Unity loader directly from `dist/`. Those requests do not run the Worker; they are free and unlimited. It stores the three Brotli Unity files too, but cannot send them itself (Unity build delivery, below).
- **The Worker** (`frontend/edge/worker.ts`) runs first only for `/api` and `/api/*`, which it proxies to the API (`edge/apiProxy.ts`), and for exactly the three pre-compressed Unity files, `/unity/Build/ReflexLab.framework.js.br`, `/unity/Build/ReflexLab.data.br` and `/unity/Build/ReflexLab.wasm.br`, which it sends unchanged (`assets.run_worker_first`). No other static file runs the Worker. It also answers any request that no static file matched, through the assets binding (SPA fallback) and with the static security headers (below).
- **Render Free** runs FastAPI from the existing `backend/Dockerfile`. The service's `*.onrender.com` address is an internal upstream for the Worker, not a URL for browsers. There is no public `api.` subdomain and no CORS.
- **Neon Free** provides PostgreSQL 17.
- **Region:** Frankfurt for Render and Neon (AWS `eu-central-1` at Neon), so the API and the database are close to each other.
- **Domain and DNS (D27):** `canyalcin.work` is registered through Cloudflare Registrar, so its zone is on Cloudflare, which a Workers Custom Domain requires. At launch, `reflextest.canyalcin.work` is added to the production Worker as a Custom Domain (a `routes` entry with `custom_domain: true`, or the dashboard); Cloudflare then creates the DNS record and the certificate itself. No nameserver change and no other DNS provider; every existing record of the zone stays untouched, and the hostname must not have a DNS record already. To confirm before M7.4: the zone is active in the user's existing Cloudflare account.

**Workers configuration (`frontend/wrangler.jsonc`, D27; deployed on the preview Worker, the production Worker not deployed yet)**

- `name` `reflextest`, `main` `edge/worker.ts`, `compatibility_date` `2026-12-02`; no Node.js compatibility flag (the Worker uses web APIs only).
- `assets`: `directory` `./dist`, `binding` `ASSETS`, `not_found_handling` `single-page-application`, `run_worker_first` `["/api", "/api/*", "/unity/Build/ReflexLab.framework.js.br", "/unity/Build/ReflexLab.data.br", "/unity/Build/ReflexLab.wasm.br"]`. Unlike Pages' `_routes.json`, `/api/*` does not match `/api` in Workers, so both are listed. The three Unity paths are exact, not a glob, so only the known pre-compressed files run the Worker (Unity build delivery, below); `deploy/workerConfig.ts` requires exactly this list.
- `vars.API_ORIGIN`: the Render service's https origin, a plain variable per environment. It stays **empty in the file**: the deploy workflows inject the real origin at deployment time (`wrangler deploy --var API_ORIGIN:…`, M7.4), so any other deployment answers `/api` with `503` and forwards nothing. `PROXY_AUTH_SECRET` is a Worker secret, uploaded with each deployment (`wrangler deploy --secrets-file`), never in the file.
- Production has `workers_dev: false` and `preview_urls: false`: it is reachable only on its custom domain, once that is added, and it has no Version URLs, because a Version URL runs a version "against your production resources" (production secrets and backend).
- **SPA deep links:** Cloudflare's documentation is contradictory about whether a navigation such as `/play`, which matches no file, runs the Worker when `run_worker_first` is an array. The Worker handles that case either way: it answers through `env.ASSETS.fetch()` (which applies the SPA fallback) and adds the static security headers, because `_headers` "is not applied to responses generated by your Worker code". Such requests then count as Worker requests; which case applies is observed on the preview Worker.
- Wrangler **4.170.0** is an exact-pinned dev dependency (M7.4) and the config carries its `$schema` (`./node_modules/wrangler/config-schema.json`). `deploy/workerConfig.ts` checks the file after every `vite build` (name, entry, assets, routes, preview isolation, no secrets), and Wrangler's dry runs validate it (`npm run deploy:dry-run`, `npm run deploy:dry-run:preview`).

**Preview environment (D27; approved 2026-12-02: temporary and fully isolated)**

A full-stack preview with its own Worker, backend and database, used for the acceptance tests before production exists, then deleted. It is not a second permanent deployment.

| Part | Preview (temporary) | Production |
|---|---|---|
| Cloudflare Worker | `reflextest-preview` (Wrangler environment `preview`), on its workers.dev URL only | `reflextest`, on `reflextest.canyalcin.work` only |
| Backend | A separate Render Free web service | Its own Render Free web service |
| Database | A Neon **schema-only root branch** `preview` in the same project (Beta): the source schema, no row data, no parent, no shared history | The project's default branch |
| PostgreSQL credentials | A **dedicated role and password** created for the `preview` branch | The production role on the default branch, unchanged |
| `API_ORIGIN` | The preview service's URL (`env.preview.vars`) | The production service's URL (`vars`) |
| `PROXY_AUTH_SECRET`, `JWT_SECRET`, `DATABASE_URL` | Their own values, generated separately | Their own values |
| `ALLOWED_ORIGINS` | `https://reflextest-preview.<account-subdomain>.workers.dev` | `https://reflextest.canyalcin.work` |

**Isolation rules**

- The preview Worker never inherits or reads production secrets: Wrangler environments are separate Workers whose `vars` and secrets are not inherited, and each secret is set per Worker.
- The preview backend never connects to the production database: its `DATABASE_URL` names the `preview` branch's own endpoint and the dedicated preview role.
- **The preview database is a schema-only root branch.** Neon's schema-only branching creates an independent root branch with the source schema but without any row data; it has no parent branch and no shared history. A normal child branch would start as a full copy of production, so a preview recreated after launch would contain real users' emails and password hashes. Neon marks schema-only branching as **Beta** (documentation checked 2026-12-02); if it changes or is unavailable at setup time, an empty root branch without a schema is the fallback, and the migrations create the schema.
- **Independent PostgreSQL credentials:** a separate branch does **not** mean separate credentials. Neon documents that new branches take over the source's Postgres roles and passwords (schema-only branches copy "roles, etc."). The preview therefore gets its own role with its own password, created on the `preview` branch only (roles belong to a branch); the preview Render service uses only that role. Production's credentials are never used by the preview service, and production's roles and passwords stay unchanged. The inherited copies of production roles on the preview branch are not used.
- Preview users and results stay disposable test data: they are never exported, migrated or copied into production, and deleting the branch deletes them.
- Guards in the repository: the build check rejects a preview `API_ORIGIN` equal to production's, and with different proxy secrets the production API refuses the preview Worker (`403`) even if it were misconfigured. Version URLs are off for both Workers.

**Lifecycle**

1. **Create** the preview resources at the preview stage (plan stage 6), not earlier: the Neon schema-only root branch with its dedicated role, the Render service with its own secrets, and the preview Worker with its `API_ORIGIN` and secret.
   - **Neon Console defaults:** "Automatically delete branch after" is pre-selected with 1 day; turn it off (or choose a period longer than the tests), or the branch disappears mid-acceptance. The Free plan also archives inactive branches automatically (the threshold is not documented).
   - **Migrations on a schema-only branch** (inference; Neon does not state it): if the source branch is already migrated, the branch gets Alembic's `alembic_version` table without its row, so `alembic upgrade head` would try to recreate existing tables. At the first preview (stage 6) the source, production's default branch, has no schema yet, so this does not arise. When a preview is recreated later, reset the preview branch's `public` schema before migrating; never stamp or touch production.
2. **Accept:** run the complete preview acceptance tests (plan stage 6).
3. **Production:** only after the preview passes, set up production and run its initial smoke tests (plan stage 7). A short overlap of both environments during this cutover is accepted.
4. **Delete** the preview Worker, the preview Render service and the Neon `preview` branch (plan stage 8), and reset `env.preview.vars.API_ORIGIN` to empty, so a stray preview deployment fails closed. **No preview resource is deleted before its acceptance tests are complete and production has passed its initial smoke tests.**
5. **Recreate on demand:** `wrangler.jsonc` keeps the `preview` environment, and the deployment automation (M7.4) keeps a preview deployment path, so the same steps can build a new preview later, again with fresh secrets, a new dedicated role and a new schema-only root branch.

**Shared free-tier quotas (checked 2026-12-02; check again before creating anything)**

- **Neon:** the preview branch has **no quota of its own**. Compute is "100 CU-hours/project/month", and "All computes in your project count toward usage"; storage is 1 GB per project. Running out suspends compute until the next month, and the documentation does not exempt the default (production) branch, so preview use spends production's budget. Both computes scale to zero after 5 minutes. **Free-plan constraints for the preview branch:** at most **3 root branches per project** (the default branch counts as one, and so do restore backup branches); **1 GB total storage per project**, shared by all branches; compute is a **project-wide allowance**, not allocated per branch. Hence: keep the preview short, never poll its database (health checks use `/api/health/live`), and delete the branch after the cutover.
- **Render:** the 750 free instance hours per month are per **workspace** and shared by both services; spun-down services consume none. Running out suspends **all** free services of the workspace, production included, and the outbound bandwidth allowance is per workspace too. Both services sleep after 15 minutes; only the overlap of awake time adds up.
- **Cloudflare:** the Workers Free quota (100,000 requests per day) is per account, so both Workers share it. Static asset requests stay free.

**Unity build delivery**

- **Built locally** (D11: CI does not build Unity) as a production build with the saved settings: Brotli compression, decompression fallback off, file names not hashed, splash screen on, Code Optimization "BuildTimes". The output folder is named `ReflexLab`, because Unity names the files after it.
- **Published as a GitHub Release asset**, not committed: Git history stays free of generated binaries. Release assets are public, like the game files on the site.
- **A small pin file in the repository**, `frontend/unity-release.json`, records the release tag and the size and SHA-256 of each file; it is explicitly `unconfigured` until the first release exists (M7.4; [the release procedure](unity-release.md)).
- **GitHub Actions** (M7.4, below), after CI passes on `main`, builds the frontend with `VITE_UNITY_BUILD=production`, downloads the pinned build from the public release, verifies each file's size and SHA-256 and the 25 MiB limit, assembles `dist/` and deploys the Worker with **Wrangler** (`wrangler deploy --env=""`; `--env preview` for the preview Worker, from its own workflow).
- **Measured in the M7 preflight** (2026-12-02): the production game files total 8.82 MiB; the largest is `*.wasm.br` at 6.55 MiB. Uncompressed, the `.wasm` is 36.67 MiB, above the 25 MiB per-file limit of Workers Static Assets (and of Pages), so compression is required. On a temporary local test server (not Cloudflare), the build started in about 2.3 s when served with `Content-Encoding: br` and the right `Content-Type`, and failed to start without the encoding header.
- **Headers:** the `.br` files need `Content-Encoding: br` plus `application/wasm`, `application/octet-stream` and `application/javascript`.
  - **Implemented in M7.3** in `frontend/public/_headers`, which Workers Static Assets supports natively with the same syntax as Pages: one rule per file name with `Content-Encoding: br`, the `Content-Type`, and `Cache-Control: public, max-age=0, must-revalidate, no-transform` (the names are not content-hashed, so browsers revalidate with the ETag; `no-transform` asks Cloudflare's zone-level compression to leave the body alone, but does not stop the runtime's own encoding, below). The uncompressed `ReflexLab.loader.js` gets no `Content-Encoding`.
  - **Tested locally only:** a scratch build with `VITE_UNITY_BUILD=production` and the preflight build, served by a local stand-in that applies `_headers`, started Unity under the production CSP in headless Chromium. This is not Cloudflare.
  - **Failed on the preview Worker (2026-12-03):** Workers Static Assets treats `Content-Encoding: br` from `_headers` as an instruction to compress the body, not as a description of it. A client that accepts Brotli received each stored `.br` file wrapped in a second Brotli layer (framework 71,412 bytes on the wire instead of 71,407), without `Content-Length`. The browser removed one layer and handed Unity the still-compressed file, so the framework failed with `SyntaxError` and the data file was reported as still compressed. A client sending `Accept-Encoding: identity` received the exact release bytes but without `Content-Encoding`. `no-transform` did not prevent it: the encoding happens in the runtime, and the same happens in Wrangler's local runtime. The stored files were intact (every one matched the pin after removing one layer).
  - **Implemented fix (the documented fallback):** `run_worker_first` lists the three exact paths `/unity/Build/ReflexLab.framework.js.br`, `/unity/Build/ReflexLab.data.br` and `/unity/Build/ReflexLab.wasm.br`, so no other static file runs the Worker. For exactly these production file names (`UNITY_BROTLI_ASSETS` in `edge/staticHeaders.ts`), the Worker fetches the file through `env.ASSETS.fetch()` and returns its body unchanged with `encodeBody: "manual"`, the documented Workers mechanism for pre-compressed bodies ("to serve data that is already compressed, this property has to be set to `"manual"`"). It sets `Content-Encoding: br`, the `Content-Type` and the `Cache-Control` above itself, plus the static security headers. It keeps the binding's status, ETag and conditional handling (`304`, `HEAD`) and never sets `Content-Length`, which the runtime derives from the body. The SPA fallback page for a missing file and any error status get the ordinary asset handling, never a Brotli label. The `_headers` rules stay as the declarative copy, which `deploy/workerConfig.ts` checks against the Worker's table and the Unity file names.
  - **Tested:** unit tests for the handler (`edge/worker.test.ts`); `deploy/unityBrotliRuntime.test.ts` runs the real Worker, routes and `_headers` in the pinned Wrangler's local runtime (workerd) and requires the exact stored bytes, decoding exactly once, for a client accepting Brotli (it fails with the previous routing); a local run of the production `dist/` with the pinned `unity-build-v1` files returned all three byte-for-byte. **Still to verify on the preview Worker after redeployment:** the same bytes on Cloudflare's edge, and Unity starting (after clearing the preview origin's site data, because Unity's IndexedDB cache holds the broken copies under unchanged ETags).
  - **Cost:** three Worker requests per game load (the files are revalidated on every load), within the Workers Free daily quota; the Worker only streams the body through. A Unity setting change (decompression fallback) stays the last resort and needs approval.
  - **`Content-Length`:** a Worker cannot set it, and Unity does not need it: the loader uses it only to estimate download progress and to word its error messages. Without it, Unity logs a `[UnityCache]` warning and reports less precise progress.

**Deployment automation (M7.4; preview deployed and enabled; production deployment not run yet and disabled)**

- **Wrangler** 4.170.0, an exact `devDependency` (the latest stable release on 2026-12-02; it needs Node 22.12 or later, and CI and local development use Node 24). Workflows run it through `npx` from `package-lock.json`, never `wrangler@latest`. Validated locally with real dry runs for both Workers: they compile, read the assets and enforce the 25 MiB limit, and upload nothing (no login needed).
- **Production** is the job `deploy-production` in `.github/workflows/ci.yml`:
  - `needs: [backend, frontend]`, so it runs only after every CI job passed;
  - `if:` a `push` event on `refs/heads/main` in `CanYalcin/ReflexLab` **and** the repository variable `ENABLE_PRODUCTION_DEPLOYMENT == 'true'`; pull requests, other branches, forks and manual runs never deploy;
  - GitHub Environment `production`, `permissions: contents: read`, `persist-credentials: false`, concurrency group `deploy-production` without cancelling. The workflow-wide CI concurrency no longer cancels runs on `main` (it did before M7.4), so a newer push cannot cut a deployment off;
  - steps: preflight, `VITE_UNITY_BUILD=production npm run build`, download and verify the pinned Unity release, verify the assembled output, `wrangler deploy --env="" --var API_ORIGIN:… --secrets-file …`, then remove the secrets file in an `always()` step.
- **Preview** is `.github/workflows/deploy-preview.yml`:
  - `workflow_dispatch` only; `if:` `refs/heads/main` in this repository **and** `ENABLE_PREVIEW_DEPLOYMENT == 'true'`;
  - GitHub Environment `preview` only, so it cannot read the `production` Environment's secrets; it deploys only with `--env preview` (Worker `reflextest-preview`) and never names the production Worker;
  - it runs lint, type-check and tests itself (a manual run is not gated by CI), then the same build, release verification and deploy steps.
- **Production trigger:** a push to `main` deploys production automatically while the repository variable `ENABLE_PRODUCTION_DEPLOYMENT` is exactly `true`, and only after the CI jobs `backend` and `frontend` passed on that push.
  - Setting the variable deploys nothing by itself: the first production deployment happens on the next push to `main` after it is set (normally a pull request merge). After that, **every** qualifying push to `main` (CI passed, flag still `true`) deploys again, documentation-only merges included.
  - Production and preview are separate in every part: their own GitHub Environments (`production`, `preview`), their own Workers (`reflextest`, `reflextest-preview`) and their own settings: the Environment **variable** `API_ORIGIN` (non-secret configuration), the Environment **secrets** `CLOUDFLARE_API_TOKEN` and `PROXY_AUTH_SECRET`, and backend secrets configured separately on each environment's Render service. Production deployments target only the Worker `reflextest`.
  - The production Worker has no URL of its own (`workers_dev: false`, `preview_urls: false`, no `routes`). The custom domain `reflextest.canyalcin.work` is attached separately in the Cloudflare dashboard after the initial deployment. Wrangler only manages routes listed in `wrangler.jsonc`, so later deployments leave the domain attached.
- **Kill switches:** `ENABLE_PRODUCTION_DEPLOYMENT` and `ENABLE_PREVIEW_DEPLOYMENT` are repository variables. Absent, empty or anything but exactly `true` skips the job; `deploy/deploy-preflight.ts` checks the flag again inside the job. `ENABLE_PREVIEW_DEPLOYMENT` is `true` (the preview is deployed); `ENABLE_PRODUCTION_DEPLOYMENT` stays disabled until launch approval.
- **Preflight** (`deploy/deployConfig.ts`): enable flag, repository, `refs/heads/main`, the expected event (`push` for production, `workflow_dispatch` for the preview), `API_ORIGIN` (exactly an https origin on `*.onrender.com`; the preview host must contain `preview`, the production host must not), `PROXY_AUTH_SECRET` present and at least 32 visible ASCII characters, the Cloudflare token and a 32-character account ID present, and a **pinned** Unity release. Messages name settings, never values.

| Setting | Kind | Stored in | Reaches the Worker as |
|---|---|---|---|
| `CLOUDFLARE_API_TOKEN` | Deployment credential for Wrangler | Secret of the GitHub Environment `production` **and**, as a **different token**, of the Environment `preview`; never a repository secret | Never |
| `CLOUDFLARE_ACCOUNT_ID` | Account identifier | Repository secret | Never |
| `API_ORIGIN` | **Non-secret** backend origin (configuration, not a credential) | **Variable** `API_ORIGIN` of the GitHub Environment `production` or `preview`; passed only to the preflight and deploy steps, never inline in a command, and never printed by the scripts (Wrangler shows `--var` values as `(hidden)`). As a variable it may appear in a step's environment listing in the public Actions log, which is acceptable for a non-secret | A plain Worker **variable** (`--var`) |
| `PROXY_AUTH_SECRET` | Secret, shared with that environment's backend | Secret of the GitHub Environment `production` or `preview` (different values) | A Worker **secret** (`--secrets-file`: JSON in `$RUNNER_TEMP`, mode 600, deleted in an `always()` step) |
| `ENABLE_PRODUCTION_DEPLOYMENT`, `ENABLE_PREVIEW_DEPLOYMENT` | Switches | Repository variables | Never |
| `JWT_SECRET`, `DATABASE_URL` | Backend secrets | Render only | Never |

- **Never** in the frontend build, `wrangler.jsonc`, the repository or a log: `PROXY_AUTH_SECRET`, the Cloudflare token, database credentials. The frontend build receives only `VITE_UNITY_BUILD`.
- **Cloudflare API tokens: one per environment, least privilege.** The deploy jobs read `secrets.CLOUDFLARE_API_TOKEN`; because each job is bound to its GitHub Environment, the `production` job gets the production token and the preview job the preview token. The two must be **distinct credentials** (not one token copied twice), and no repository-level `CLOUDFLARE_API_TOKEN` may exist (an Environment secret overrides a repository secret of the same name, but a repository secret would also be readable by jobs without an Environment).
  - **Permissions model** (as specified for this project on 2026-12-03; confirm the exact role names in the dashboard when creating the tokens, because the Cloudflare pages read during M7.4 describe only account- and zone-level rules): **Editor** scoped to one existing Worker is enough for CI to deploy updates to that Worker; Editor **cannot create** a Worker; creating one needs product-level **Admin**; per-Worker permissions can only be assigned once the Worker exists; creating or updating a Custom Domain through the API or Wrangler additionally needs the zone-level **Workers Routes Write** permission on `canyalcin.work`.
  - **Bootstrap (manual, before the first deployment of each Worker):**
    1. Create the Workers `reflextest` and `reflextest-preview` by hand in the Cloudflare dashboard (exact names), or use a temporary Admin credential for that one step and revoke it immediately afterwards. A dashboard-created Worker serves Cloudflare's starter script until the first deployment replaces it; the deployment also applies `workers_dev: false` to production.
    2. Create two separate account API tokens.
    3. Production token: **Editor** on the existing Worker `reflextest` only.
    4. Preview token: **Editor** on the existing Worker `reflextest-preview` only.
    5. Add each token only to its own GitHub Environment (`production`, `preview`) as `CLOUDFLARE_API_TOKEN`.
    6. Add the custom domain `reflextest.canyalcin.work` in the dashboard at launch, unless a later decision grants automation the additional zone permission.
  - **Never** put a long-lived product-level Admin token in GitHub Actions. Confirmed at the preview deployments (M7.5): Wrangler deploys with the Worker-scoped Editor token alone, without any further permission.
- **GitHub Environment protection** (manual, recommended): restrict both `production` and `preview` to the `main` branch; a required reviewer for `production` is optional.
- **`npm audit`: 0 vulnerabilities.** Wrangler 4.170.0 brought `ws@8.21.0` through `wrangler › miniflare@5.20261129.0-beta` (pinned exactly by Miniflare), affected by GHSA-37g9-w4hg-h9qr / CVE-2026-140009 (fixed in 8.23.0). A scoped npm override, `"overrides": { "miniflare": { "ws": "8.23.1" } }` in `frontend/package.json`, replaces only that copy; the lockfile changed in that one package. `ws` belongs to Wrangler's **local development tooling** (Miniflare runs `wrangler dev` and its inspector); it is not in the deployed Worker bundle (the Worker uses only web APIs) and is not used by `wrangler deploy`. Verified: `wrangler dev` served the Worker locally (assets, SPA fallback, `/api` failing closed with `503`) and a `ws` round trip works; the inspector WebSocket behaved identically with 8.21.0 and 8.23.1. Remove the override once Miniflare itself depends on `ws` 8.23 or later.

**API proxy and security requirements**

- **Fixed upstream:** the Render URL comes from the Worker variable `API_ORIGIN` (validated as an https origin). The request path must be `/api` or start with `/api/`, and the target is always built on that fixed origin, so the Worker cannot become an open proxy.
- **Routing:** `run_worker_first` sends only `/api`, `/api/*` and the three pre-compressed Unity files (by exact path, handled separately from the proxy) to the Worker first. React routes, Vite assets and the Unity loader are static assets (free, unlimited and outside the Workers request quota).
- **Forwarding (implemented in M7.3):** method, path, query and body (at most 64 KiB); only `Accept`, `Content-Type`, `Cookie` and `Origin` from the browser; plus `X-ReflexLab-Proxy-Secret` and `X-ReflexLab-Client-IP`, which the Worker always sets itself. `X-Forwarded-*` and `X-Real-IP` are not forwarded: the API trusts no forwarded header (M7.2).
- **Responses:** status and JSON body pass through, with `Content-Type` and `Retry-After`. Every `Set-Cookie` is preserved as a separate header (`getSetCookie()`, or Workers' `getAll()`, and `append`), so several cookies are never folded into one. API responses are never cached (`Cache-Control: no-store`) and carry `X-Content-Type-Options: nosniff`. Redirects are not followed (`redirect: "manual"`), because Workers would forward the cookie and the secret to any redirect target; a `Location` on the Render host becomes a path on the public origin, any other target a `502`.
- **Errors:** an unreachable upstream returns a generic `502` JSON body without internal details; a non-JSON body from Render's edge is replaced by the generic body (same status), and a non-JSON success becomes `502`. A missing or invalid `API_ORIGIN` or `PROXY_AUTH_SECRET` answers `503` and forwards nothing. The Render hostname, secrets and stack traces never reach the browser or the logs.
- **The security model is unchanged:** the cookie stays `HttpOnly`, `SameSite=Strict`, `Path=/api`, host-only on the public origin, and `Secure` (`COOKIE_SECURE=true`). The Origin check uses `ALLOWED_ORIGINS=https://reflextest.canyalcin.work`, and the Worker forwards the browser's `Origin` unchanged. No CORS is needed.
- **The public Render URL must not bypass Cloudflare-side controls.** The cookie is never sent to it and the Origin check blocks cross-site browser writes, but scripts can call it directly. Two requirements close that gap. The **backend side is implemented and tested (M7.2)**: the proxy secret check (every request except the liveness endpoint needs `X-ReflexLab-Proxy-Secret`) and **rate limiting on login and registration** keyed by `X-ReflexLab-Client-IP`, trusted only after the secret is verified (section 6). **Implemented in M7.3 (deployed on the preview Worker, the production Worker not deployed yet):** the Worker sends both headers. It sets the secret from its own secret, and the client IP from Cloudflare's connection data (`CF-Connecting-IP`), replacing any values the browser sent; contract §1.

**Static security headers and CSP (M7.3, `frontend/public/_headers`; local tests only)**

- **For every static response:** `Strict-Transport-Security: max-age=31536000` without `includeSubDomains` or `preload` (other subdomains of the portfolio domain stay unaffected), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy: same-origin`, and a `Permissions-Policy` that turns off camera, microphone, geolocation, motion sensors, payment and USB.
- **One policy, two copies:** the `/*` rule of `public/_headers` covers files served directly; `edge/staticHeaders.ts` is what the Worker adds to asset responses it returns (SPA deep links). The build fails unless the two are identical.
- **CSP:** `default-src 'self'; script-src 'self' 'wasm-unsafe-eval' '<sha256 of the theme script>'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`.
  - Unity needs `'wasm-unsafe-eval'` (`WebAssembly.instantiateStreaming`) and loads its framework with a normal `<script src>`. A scan of the production loader and framework found no `eval` or `new Function`, so there is no `'unsafe-eval'`. `data:` and `blob:` images and `blob:` media are what Unity's runtime may create (cursor images, preloaded media).
  - The pre-paint theme script in `index.html` is allowed by its SHA-256 hash, so there is no `'unsafe-inline'`. React's `style` props and Unity's canvas styles use the CSSOM, which `style-src 'self'` allows.
  - After every `vite build`, `deploy/workerConfig.ts` recomputes the hash of each inline script in `dist/index.html` and fails the build if `_headers` lacks it or allows a stale one.
- **Caching:** Vite's hashed `/assets/*` are `public, max-age=31536000, immutable`; HTML keeps the default of Workers Static Assets, `public, max-age=0, must-revalidate`, so a new deployment is seen at the next load; Unity files revalidate (above).
- **Worker responses:** `_headers` does not apply to them. The API proxy sets `Cache-Control: no-store` and `nosniff` itself; asset responses returned by the Worker get the static security headers from `edge/staticHeaders.ts`.
- **Verified locally:** with the production profile and the preflight build, headless Chromium showed no CSP violation while Unity started and the theme script ran; with the hash removed, Chrome refused the theme script and named exactly that hash. The same check passed again after the Workers migration. **Still a launch gate:** the same checks on the preview Worker.

**Database and migrations**

- **Connection:** Neon's direct (non-pooler) endpoint with TLS (`sslmode=require`), using the existing SQLAlchemy 2.x and psycopg 3 stack. `pool_pre_ping=True` (already set) reconnects after Neon suspends idle connections; the connect timeout is 10 s (`DATABASE_CONNECT_TIMEOUT_SECONDS`, M7.2).
- **Migrations:** Alembic, as today. For the initial single-instance deployment the proposed strategy is to run `alembic upgrade head` before starting the application in the Render start command, because Render Free has no pre-deploy step. This is subject to review: the container command of M7.2 deliberately does **not** run migrations yet.
- **Rules:**
  - migrations must be backward-compatible (expand, then contract in a later release), because the previous version keeps serving until the new one is healthy;
  - a Neon snapshot is taken before every deployment that contains a migration;
  - rollbacks (Render's or the Worker's) never reverse a database migration.

**Operational constraints: free-tier snapshot, checked on 2026-12-02**

These limits come from the providers' official pages on that date. They can change and **must be checked again before the actual deployment** and at every later release.

| Service | Limits relevant to ReflexLab |
|---|---|
| Render Free web service | Spins down after 15 minutes without inbound traffic; spin-up takes about one minute. 750 free instance hours per workspace and month, shared by all free services of the workspace (production and the temporary preview); spun-down services consume none; when they run out, all free services are suspended until the next month. 0.1 CPU and 512 MB RAM; may be restarted at any time; ephemeral filesystem, no persistent disk, no shell. 5 GB of included outbound bandwidth per month (Hobby workspace); without a payment method, exceeding it suspends the services until the next month (with one: $0.15/GB). `PORT` defaults to 10000 and the app must bind `0.0.0.0`. Pre-deploy commands are a paid feature. (Free Render Postgres expires after 30 days and is not used.) |
| Neon Free | 100 CU-hours of compute per project and month, shared by all branches ("All computes in your project count toward usage"; a preview branch has no quota of its own); 1 GB storage per project (20 GB per account); 10 branches per project, of which at most 3 root branches; 5 GB public network transfer per project and month. Scale to zero after 5 minutes, which cannot be disabled; waking usually takes a few hundred milliseconds, and idle connections are closed on suspend. Restore history of 6 hours (1 GB of changes) and 1 manual snapshot. Exhausting compute or transfer suspends the compute until the next billing period; a full storage quota makes writes fail; none of these limits delete data |
| Cloudflare Workers Free with Static Assets | Requests to static assets are free and unlimited. Requests that run the Worker (here `/api`, `/api/*`, the three Unity `.br` files per game load and possibly SPA deep links) count toward the Workers Free quota, per account and shared by the production and preview Workers: 100,000 requests per day and 10 ms CPU per request; over the daily limit, requests matching `run_worker_first` fail instead of falling back to assets. Static assets: 25 MiB per file, 20,000 files per version. `run_worker_first` and `_headers` allow at most 100 rules each. Version URLs are kept for the 100 most recent versions; rollbacks reach the last 100 versions. A Workers Custom Domain needs an active Cloudflare zone |
| GitHub Releases | Each asset under 2 GiB, up to 1,000 assets per release, no limit on total size or bandwidth |

**Consequences of these limits:**

- **Nothing may keep Neon awake.** A 0.25 CU compute running all month needs about 186 CU-hours, more than the 100 included, so the database would be suspended in mid-month. Render's health check and any uptime monitor therefore use the liveness endpoint without database access (`/api/health/live`, implemented in M7.2; contract §4).
- **Cold starts are accepted at first.** The first request after an idle period can take about a minute. The frontend explains it (M7.3, section 9): the login check waits up to 60 s with a cold-start hint after 5 s, and the unavailable states say the server may be starting up, with Retry. A keep-awake ping is not used initially.
- **Argon2 on a small instance.** Password hashing (64 MiB, 3 passes, 4 lanes per hash) runs in parallel threads; on 512 MB and 0.1 CPU, a few concurrent logins could exhaust memory. A concurrency limit of 2 operations is implemented (M7.2, section 6); measurements on Render are still planned, and the parameters stay unchanged unless approved.

**Cost policy: the user decides any spend**

- No paid resource is created without explicit approval.
- No payment method is added to any provider by default, and no plan is upgraded automatically.
- If a provider's terms or pricing change, or a deployment would incur a cost, work stops for the user's decision. There is no automatic switch to a paid alternative.

**Data policy**

- Production PostgreSQL starts empty.
- Local development and test data are not migrated to production.
- Local Docker volumes and the local PostgreSQL data stay untouched by deployment work.

### Implementation items (M7)

| Item | Stage ([plan](development-plan.md#m7-deployment-day-10)) | Status |
|---|---|---|
| Temporary preview environment: the preview Worker, a separate Render service and a Neon schema-only root branch `preview` (Beta) with a dedicated Postgres role, each with its own secrets; deleted after production passes its smoke tests | 6, 8 | Created and deployed; passed the M7.5 acceptance tests (2026-12-03); teardown after the production smoke tests (stage 8) |
| Unity `Content-Encoding`, `Content-Type` and cache rules in `_headers` | 3 | Done (M7.3); tested on a local stand-in only |
| Confirm on the preview Worker that Workers Static Assets delivers `Content-Encoding: br` and the right `Content-Type` from `_headers`; otherwise serve the three `.br` files from the Worker (fallback above) | 6 | Done: `_headers` alone failed on the preview Worker (Brotli inside Brotli); the Worker fallback with `encodeBody: "manual"` (PR #17) is confirmed on the preview Worker after redeployment (M7.5): the `.br` files arrive with `Content-Encoding: br` and the right `Content-Type` |
| Release packaging of the Unity build and the pin-file format (tag, size, SHA-256, 25 MiB check); verified download and assembly | 4 | Done (M7.4; tested with fixtures; `unity-build-v1` published, pinned, and downloaded and verified by the preview deployments) |
| Wrangler 4.170.0 pinned; `$schema`; real dry runs for both Workers | 4 | Done (M7.4) |
| Production deployment job (after CI on `main`, `ENABLE_PRODUCTION_DEPLOYMENT`) and the manual preview workflow (`ENABLE_PREVIEW_DEPLOYMENT`), with preflight checks | 4 | Done (M7.4); the preview workflow is enabled and has deployed the preview; the production job stays disabled until launch approval |
| The first Unity production build, its GitHub Release `unity-build-v1` and the committed pin | 5 | Done (release published 2026-12-03; pin merged in PR #16) |
| Unity file names with `.br`, selected by `VITE_UNITY_BUILD` (`src/game/unityBuild.ts`; local development keeps the uncompressed Development Build), with a build check | 3 | Done (M7.3) |
| Render `$PORT` handling: the container listens on `${PORT:-8000}` on `0.0.0.0` | 2 | Done (M7.2) |
| Reverse proxy headers: uvicorn defaults kept (no forwarded header trusted); documented | 2 | Done (M7.2) |
| Running `alembic upgrade head` before the app starts on Render | 5 | Open: not in the container command; decided at provider setup |
| `GET /api/health/live` (no database access) | 2 | Done (M7.2) |
| Neon connect timeout (10 s, configurable) with `pool_pre_ping` | 2 | Done (M7.2) |
| Argon2 concurrency limit (2 slots, 503 with `Retry-After` when busy) | 2 | Done (M7.2) |
| Argon2 performance and memory measurements on Render | 6 | Open |
| Proxy secret validation in the backend | 2 | Done (M7.2) |
| Secret generation and storage: Render and the GitHub Environments `production` and `preview` (separate values, including two distinct per-Worker Cloudflare tokens); the account ID as a repository secret; the Workers created first (bootstrap) | 5–7 | Open |
| API proxy for `/api` and `/api/*`: fixed upstream, header allowlist, both proxy headers, every `Set-Cookie`, manual redirects, no caching, generic errors | 3 | Done (M7.3; unit-tested with a mocked upstream; runs in the Worker since D27; deployed on the preview Worker, the production Worker not deployed yet) |
| Worker entry and `wrangler.jsonc` (Static Assets, SPA fallback, `run_worker_first` for `/api` and `/api/*`, a separate preview Worker, no secrets), with build checks | 3 | Done (M7.3, D27; Wrangler itself came in M7.4; deployed on the preview Worker, the production Worker not deployed yet). `run_worker_first` extended by the three exact Unity `.br` paths in M7.5 (fallback above) |
| Confirm on the preview Worker that a client cannot set `CF-Connecting-IP` itself, and whether SPA deep links run the Worker | 6 | Partly done (M7.5): two public IPs (home Wi-Fi and a mobile hotspot) got separate rate-limit buckets (`401`, then `429` over the limit), and SPA deep links are served correctly (`/play`, `/history`, reloads, unknown routes). Open: whether a client-supplied `CF-Connecting-IP` value can reach the Worker, and whether deep-link requests actually run the Worker rather than being served by Static Assets alone |
| Frontend: cold-start explanation, 60 s login check, `429`/`503` messages with `Retry-After` | 3 | Done (M7.3) |
| Rate limiting for login and registration (in memory, per process) | 2 | Done (M7.2) |
| Production Content Security Policy and other security headers (`_headers`, and the same set from the Worker), tested with Unity | 3, 6 | Done in M7.3 (local test with the production build); confirmed on the preview Worker in M7.5 (the expected CSP header, no relevant console errors) |
| `/api/docs` and the OpenAPI schema in production: off by default (`API_DOCS_ENABLED`) | 2 | Done (M7.2) |
| Database backups (`pg_dump`, private storage), automation and restore tests | 5–7 | Open |
| Privacy notice and any applicable legal requirements | 7 | Decision pending |
| Confirm the `canyalcin.work` zone is active in the existing Cloudflare account (domain registered through Cloudflare Registrar); add the Workers Custom Domain `reflextest.canyalcin.work` | 7 | Open |

### Superseded Cloudflare platform (D26: Pages and Pages Functions), kept for reference

D26 chose Cloudflare Pages with a Pages Function for `/api/*`; D27 replaced that part on 2026-12-02, before any Cloudflare resource existed. What D26 specified there: a Pages project (Direct Upload) serving the static files, `functions/api/[[path]].ts` as the proxy route, `_routes.json` limiting the Function to `/api/*`, Pages production and preview environment variables, and the custom domain as one CNAME `reflexlab` → `<project>.pages.dev` at the existing DNS provider. The M7.3 code was first written for it; the proxy logic (`edge/apiProxy.ts`), `_headers` and the CSP carried over unchanged, while the route file and `_routes.json` were removed. Everything else in D26 stands.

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

**Sources for the snapshot (2026-12-02):** [Render free instances](https://render.com/docs/free), [Render outbound bandwidth](https://render.com/docs/outbound-bandwidth), [Render web services (`PORT`)](https://render.com/docs/web-services), [Render pre-deploy on paid plans](https://render.com/docs/deploy-rails-8), [Neon plans](https://neon.com/docs/introduction/plans), [Neon connection latency](https://neon.com/docs/connect/connection-latency), [Neon connection pooling](https://neon.com/docs/connect/connection-pooling), [Cloudflare Pages limits](https://developers.cloudflare.com/pages/platform/limits/), [Pages Functions routing](https://developers.cloudflare.com/pages/functions/routing/), [Pages headers](https://developers.cloudflare.com/pages/configuration/headers/), [Pages Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/), [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [Workers Headers](https://developers.cloudflare.com/workers/runtime-apis/headers/), [Workers Response](https://developers.cloudflare.com/workers/runtime-apis/response/), [GitHub releases](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases), [Unity web deployment](https://docs.unity3d.com/Manual/webgl-deploying.html). Added for D27: [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/), [Static Assets routing](https://developers.cloudflare.com/workers/static-assets/routing/), [SPA routing](https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/), [Static Assets headers](https://developers.cloudflare.com/workers/static-assets/headers/), [Static Assets binding](https://developers.cloudflare.com/workers/static-assets/binding/), [Static Assets billing and limits](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/), [migrating from Pages](https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/), [Workers Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/), [Version URLs](https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/), [Wrangler environments](https://developers.cloudflare.com/workers/wrangler/environments/), [Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/), [Workers secrets](https://developers.cloudflare.com/workers/configuration/secrets/), [Workers Previews](https://developers.cloudflare.com/workers/previews/).

## 12. Decision log

| # | Decision | Alternatives considered | Rationale |
|---|---|---|---|
| D1 | Single origin (proxy in dev, Caddy in prod). *Production proxy updated by D26 (a Cloudflare Pages Function instead of Caddy) and by D27 (a Cloudflare Worker); the single origin itself is unchanged* | Separate API domain with CORS | No CORS, simple cookie auth, Unity needs no URL |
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
| D12 | Dev builds for integration; compression unchanged for now. *Compression resolved by D26: Brotli is approved for production builds. Still open: delivery of `Content-Encoding: br` and the MIME types through Cloudflare (Workers Static Assets since D27), until the preview Worker is tested (section 13); the M7 preflight tested the headers only on a temporary local server. The preview Worker showed that `_headers` alone double-compresses the files; the Worker now sends them with `encodeBody: "manual"` (section 11), to be verified on the preview Worker* | Change compression now | User decision: compression and headers decided at deployment |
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
| D26 | *Cloudflare platform part (Pages, Pages Function, `_routes.json`, CNAME at an external DNS provider) superseded by D27, and the public domain changed to `https://reflextest.canyalcin.work` by D27; everything else stands.* Deployment architecture (user decision, M7; accepted 2026-12-02; supersedes D14 and D16, updates D1, D11 and D12): one public origin `https://reflexlab.canyalcin.work`. **Cloudflare Pages** serves the React build and the Unity production build; a **Pages Function** proxies only `/api/*` (`_routes.json`) to **FastAPI on Render Free** (existing Dockerfile, Frankfurt) with a fixed upstream from a server-side variable, `Cookie`/`Origin` forwarding, every `Set-Cookie` preserved, no caching and no open proxy; **Neon Free** PostgreSQL 17 (Frankfurt, direct endpoint, TLS). The cookie, SameSite, Path, Secure and Origin model is unchanged and no CORS is added. **Unity delivery:** local production builds published as GitHub Release assets, pinned by tag and SHA-256 in the repository; GitHub Actions verifies checksums and the 25 MiB per-file limit, assembles and deploys with Wrangler. Unity settings unchanged (Brotli, no decompression fallback, unhashed names, splash on); delivery of `Content-Encoding: br` and the MIME types through Cloudflare Pages stays open until the preview deployment is tested. **Migrations:** `alembic upgrade head` before the app starts (proposed; subject to implementation review), backward-compatible changes only, a Neon snapshot before migration deploys, rollbacks never reverse migrations. **Requirements at acceptance:** a proxy secret header and rate limiting so the public Render URL cannot bypass Cloudflare-side controls, a database-free liveness endpoint, an Argon2 concurrency limit (backend side implemented in M7.2; the Pages Function side in M7.3, not deployed; section 11). Production starts with an empty database; no local data is migrated. No paid resource, payment method or automatic upgrade without approval. Free-tier limits as of 2026-12-02 and the open implementation items: section 11 | D14/D16 (EC2 + Caddy + RDS, GHCR); a separate `api.` subdomain with CORS; committing Unity builds to Git; Pages' Git integration; R2 for Unity files; Koyeb, Cloud Run, Railway, Fly.io; Supabase | Keeps D1 and the whole cookie and Origin model without CORS. The site and the game load from a CDN without cold starts; only the API sleeps. Neon keeps data within its limits instead of expiring it. Git history stays free of binaries, and every deploy runs after CI with a verified, pinned Unity build. Standard pieces (a Docker image, Postgres, static files) keep a later move to another provider a configuration change. $0 per month |
| D27 | *Routing extended in M7.5: the Worker also runs first for the three exact paths of the pre-compressed Unity files and sends them with `encodeBody: "manual"`, because Workers Static Assets compresses them a second time (section 11).* Cloudflare Workers Static Assets (user decision, M7; accepted 2026-12-02; supersedes **only** D26's Cloudflare Pages and Pages Functions part; Render, Neon, the single origin, Unity Release distribution, migrations, the cost policy and the data policy of D26 stand). **Platform:** one Worker, `reflextest`, serves `dist/` through Workers Static Assets (React build, Unity production build, `_headers`, SPA fallback) and runs code only for `/api` and `/api/*` (`run_worker_first`), where the existing proxy (`edge/apiProxy.ts`) forwards to FastAPI on Render with the proxy secret and the client IP; asset responses the Worker returns get the same security headers as `_headers` (`edge/staticHeaders.ts`). **Configuration:** `frontend/wrangler.jsonc`, `API_ORIGIN` as a variable, `PROXY_AUTH_SECRET` as a Worker secret, never in a file; production without workers.dev and without Version URLs (they use production secrets and resources). **Preview (approved 2026-12-02):** a temporary, fully isolated full-stack preview: the Worker `reflextest-preview` (Wrangler environment) with its own `API_ORIGIN` and `PROXY_AUTH_SECRET`, a separate Render Free service with its own `JWT_SECRET`, and a separate Neon schema-only root branch `preview` (source schema without rows, no parent, no shared history; Beta in Neon's documentation as of 2026-12-02) with its own dedicated Postgres role and password, never production's credentials; it never inherits production secrets, never connects to the production database, and its data is never migrated. Lifecycle: created at the preview stage, accepted, then production is set up and smoke-tested (a short overlap is accepted), and only then are the preview Worker, service and branch deleted; the repository keeps the configuration to recreate it. It shares Neon's project compute and storage quota, Render's workspace instance hours and the account's Workers quota with production. **Domain:** `canyalcin.work` is registered through Cloudflare Registrar and its zone is in the existing Cloudflare account, so `reflextest.canyalcin.work` becomes a Workers Custom Domain (Cloudflare creates the DNS record and certificate) without moving nameservers; to be confirmed before M7.4. **Naming:** the public product is **ReflexTest** (`reflextest.canyalcin.work`); the repository, codebase, Unity project and internal identifiers stay **ReflexLab**. **Limits:** the Workers Free snapshot of 2026-12-02 (section 11) is checked again before deployment. Nothing is created yet: no Worker, domain, DNS record or secret | Keep D26's Pages + Pages Functions; Workers Previews instead of a preview Worker; Version URLs for previews; moving DNS elsewhere | Cloudflare recommends Workers with Static Assets for new full-stack applications, and Pages offers nothing ReflexTest needs that Workers lacks. Free-tier cost is the same (static requests free; Worker requests in the same 100,000-per-day quota). The one blocker found in the comparison, Workers Custom Domains requiring an active Cloudflare zone, does not apply: the domain is already a Cloudflare zone. The migration was small because the proxy logic was already separate from the Pages route: a Worker entry, `wrangler.jsonc` and adapted checks; `_headers`, the CSP and the proxy carried over. Workers adds richer rollbacks (versions, gradual deployments) and logs. The preview Worker keeps preview traffic and secrets away from production by construction |

## 13. Open items

| Item | Resolve by |
|---|---|
| ~~WebGL input timestamp accuracy~~ | Resolved in the M1 spike: `InputAction.CallbackContext.time` matches the browser event's `timeStamp` within about 2 ms, uses the same clock as `Time.realtimeSinceStartupAsDouble`, and has 1 ms granularity. This is internal consistency only; physical display and input latency were not measured. |
| ~~Development build compression vs. Vite dev server~~ | Resolved in the M1 spike: Development Builds are written uncompressed despite the Brotli setting, so Vite serves them as is. Production compression was decided in D26 (Brotli). |
| ~~Unity instance memory retained after `Quit()`~~ | Resolved by D19 (persistent instance) |
| ~~Unused `com.unity.feature.2d` members~~ | Kept intentionally (D21) |
| ~~Unity package audit~~ | Done; removals in D20 |
| ~~AWS account eligibility and acceptable monthly cost; RDS vs. Postgres container~~ | Resolved by D26: no AWS; Render Free and Neon Free at $0 |
| ~~Production compression format and Caddy headers~~ | Compression resolved by D26: Brotli production builds; no Caddy. Header delivery on Cloudflare (Workers Static Assets, D27) is the separate open item below |
| Workers Static Assets (D27) delivers `Content-Encoding: br` and the right `Content-Type` for the Unity `.br` files (from `_headers`, or the Worker fallback). `_headers` alone failed on the preview Worker (double Brotli); the Worker fallback (`encodeBody: "manual"`) is implemented and passes in Wrangler's local runtime. Open: verification on Cloudflare's edge | M7 preview Worker after redeployment (section 11) |
| ~~Unity's "Made with Unity" splash screen (Player Setting): keep or disable~~ | Decided for the initial deployment (D26): kept enabled. Input and `ready` already wait for it. Revisiting it after launch is optional and does not block deployment |
| The remaining M7 implementation items: the first Unity release and pin, the GitHub and Cloudflare deployment settings, migrations at startup, the preview Worker and backend, preview verification of the Unity headers, the CSP, `CF-Connecting-IP` and SPA deep links, Render measurements, backups, privacy notice, the Workers Custom Domain (stages 2 and 3 are implemented; section 11) | M7 (section 11) |
| ~~Is the GitHub repository public?~~ | Yes. Standard `ubuntu-latest` runners at no cost |
