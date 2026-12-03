# Reflex Lab: API and Bridge Contract

Status: **approved draft**, contract version 1.

This document is the source of truth for:

- the REST API between React and FastAPI (sections 1–5);
- the message bridge between Unity WebGL and React (section 6).

Changes to either must update this document in the same change.

## 1. Conventions

| Aspect | Rule |
|---|---|
| Base path | `/api`, same origin as the frontend. In production (D26, D27) the browser calls `https://reflextest.canyalcin.work/api/...` (ReflexTest is the public product name), and a Cloudflare Worker forwards it to the API ([Worker](#worker-production-proxy-d27); implemented in M7.3, not deployed yet); the API's own Render address is not used by browsers |
| Format | JSON, `Content-Type: application/json`. Field names are **camelCase** |
| Timestamps | ISO 8601 UTC, e.g. `"2026-12-01T12:34:56.789Z"` |
| IDs | UUID strings |
| Milliseconds | Integers. Averages and medians are numbers rounded half up to 1 decimal |
| Auth | HttpOnly cookie `reflexlab_token`, set by register and login (section 2) |
| Origin check | Every `POST`, `PUT`, `PATCH` and `DELETE` must carry an `Origin` header matching the configured frontend origin, or the response is `403` |
| Pagination | `limit` (1–100, default 20) and `offset` (≥ 0, default 0) query parameters |
| API docs | `/api/docs` and `/api/openapi.json` in development; off by default in production (`API_DOCS_ENABLED`), where both return `404` |
| Proxy headers (production) | Internal, between the Cloudflare Worker and the API; never sent by the frontend's own code. See [Internal proxy headers](#internal-proxy-headers-production-d26) |

### Errors

The FastAPI default error format is used:

```json
{ "detail": "Invalid email or password" }
```

Validation errors (`422`) use FastAPI's list form, limited to `loc`, `msg` and `type`. The submitted value (`input`) is never echoed, so a rejected password cannot leak through a response:

```json
{ "detail": [ { "loc": ["body", "attempts", 0, "reactionMs"], "msg": "…", "type": "…" } ] }
```

| Status | Meaning |
|---|---|
| 400 | Request is well formed but violates a business rule that cannot be expressed in the schema; in production also a missing or invalid `X-ReflexLab-Client-IP` on login and registration (`{ "detail": "Bad request" }`) |
| 401 | Missing, invalid or expired auth cookie |
| 403 | Origin check failed; in production also a missing or wrong proxy secret (`{ "detail": "Forbidden" }`) |
| 404 | Resource not found **or not owned by the caller** (not distinguished) |
| 409 | Conflict (email taken; session id owned by another user) |
| 422 | Schema validation failed |
| 429 | Too many login or registration attempts from this client (`Retry-After` header) |
| 503 | Not ready: database unreachable (`/api/health` readiness check); or the password-hashing capacity is busy on login or registration (`Retry-After` header); in production also the Worker when its configuration is missing or invalid (no `Retry-After`) |
| 502 | Production only, from the Worker: the API could not be reached, or answered something that is not an API response (a redirect off the API, or a non-JSON success body) |
| 405, 413 | Production only, from the Worker: an unusual method (not `GET`, `HEAD`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`), or a request body over 64 KiB |

### Internal proxy headers (production, D26)

Implemented in the backend in M7.2 and in the Cloudflare Worker in M7.3 (next section; first written as a Pages Function, moved to the Worker by D27); neither is deployed yet.

| Header | Set by | Backend behaviour |
|---|---|---|
| `X-ReflexLab-Proxy-Secret` | The Worker, from its secret `PROXY_AUTH_SECRET` (the same value as on its Render backend) | Required on every request except `GET /api/health/live` when the secret is configured (always in production). Exactly one header; constant-time comparison; `403 { "detail": "Forbidden" }` otherwise. Removed before the application sees the request |
| `X-ReflexLab-Client-IP` | The Worker, from Cloudflare's connection data (`CF-Connecting-IP`) | Trusted only after the proxy secret is verified. Used as the rate-limit key for login and registration: it must be a single IPv4 or IPv6 address; IPv6 counts per `/64`. Missing or invalid on those endpoints: `400` |

- **The Worker must replace, not append:** it overwrites both headers on every forwarded request, so values sent by a browser never reach the API.
- **Never trusted:** `X-Forwarded-For`, `X-Real-IP` and other forwarded headers. Uvicorn trusts forwarded headers only from `127.0.0.1` (its default), so they cannot change the client address or scheme behind Render's proxy.
- **Local development:** no proxy secret is configured, so neither header is required and `X-ReflexLab-Client-IP` is ignored; the socket peer address is the rate-limit key.

### Worker (production proxy, D27)

Implemented and unit-tested in M7.3; **not deployed**. The Cloudflare Worker `reflextest` (`frontend/wrangler.jsonc`, entry `frontend/edge/worker.ts`) runs first only for `/api` and `/api/*` (`assets.run_worker_first`) and hands them to the proxy logic in `frontend/edge/apiProxy.ts`. Every other path is served by Workers Static Assets: files directly, React routes through the SPA fallback (`index.html`). If such a request does reach the Worker (an SPA deep link), it is answered through the assets binding with the static security headers, never by the proxy.

**Bindings** (per Worker: production `reflextest`, preview `reflextest-preview`; never in frontend code):

| Binding | Rule | Invalid or missing |
|---|---|---|
| `API_ORIGIN` (Worker variable; empty in `wrangler.jsonc`, injected by the deploy workflow with `--var` from its GitHub Environment) | Exactly the Render service's `https://` origin, no path, query or credentials (a trailing `/` is allowed). The preview Worker points at the preview backend, never at production | `503`, nothing is forwarded |
| `PROXY_AUTH_SECRET` (Worker secret, uploaded with each deployment with `--secrets-file` from its GitHub Environment) | The same value as its backend's `PROXY_AUTH_SECRET`; at least 32 visible ASCII characters; different for production and preview | `503`, nothing is forwarded |

**Request** (browser → Worker → API):

- **Target:** always `API_ORIGIN` + the incoming path + query. The path must be `/api` or start with `/api/` (checked again after URL normalisation), so no request can choose the host: the Worker is not an open proxy. Other paths: `404`.
- **Method and body:** passed through; the body is read in full and limited to 64 KiB (`413`).
- **Headers:** only `Accept`, `Content-Type`, `Cookie` and `Origin` are copied from the browser. The Worker then sets `X-ReflexLab-Proxy-Secret` from its secret and `X-ReflexLab-Client-IP` from `CF-Connecting-IP`, replacing anything the browser sent. `X-Forwarded-*`, `X-Real-IP`, `Authorization` and hop-by-hop headers are never forwarded.
- **Client IP:** `CF-Connecting-IP` must be one IPv4 or IPv6 address (no list, no zone, no leading zeros); otherwise `400 { "detail": "Bad request" }` and nothing is forwarded.
- **Redirects:** never followed (`redirect: "manual"`), so the secret and the cookie cannot reach another host.

**Response** (API → Worker → browser):

- **Passed through:** the status, the JSON body, `Content-Type`, a valid `Retry-After` (delay-seconds or any of the three HTTP-date forms; the same strict parser as the frontend, `src/api/retryAfter.ts`) and every `Set-Cookie` as its own header, attributes unchanged (`getSetCookie()`, or Workers' `getAll()`). No other upstream header is passed on.
- **Always added:** `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`. `_headers` rules do not apply to Worker responses.
- **Redirects:** a `Location` on the API's own host (FastAPI's trailing-slash redirect says `http://<render-host>/api/...`) or a relative one becomes a path on the public origin, such as `/api/sessions`. A redirect anywhere else, or off `/api`, becomes `502`.
- **Non-API answers:** an error status with a non-JSON body (an error page from Render's edge) keeps its status and `Retry-After` but gets the generic JSON body `{ "detail": "The service is temporarily unavailable. Try again in a moment." }` (`5xx`) or `{ "detail": "Request failed" }` (`4xx`). A `2xx` with a non-JSON body (for example a wake-up page) becomes `502`, so it can never look like a saved result.
- **Upstream unreachable** (DNS, TLS or connection failure): `502` with the generic body. An HTTP error that the API itself answers (for example `429`, `503`, `401`) is not an unreachable upstream: it passes through unchanged.
- **Logs** name the problem (which setting is invalid, that the upstream failed) and never a secret, a URL or the upstream host.

**Client handling (M6, D25).** The status codes and bodies above are unchanged; this describes only how the React client presents them.

- The client never displays a server `detail` string verbatim. It maps statuses to its own messages; for `422` it reads only the field name from `loc`.
- A `401` on a request made while the user was logged in is shown as an expired session on the login page. A `401` from the startup `GET /api/auth/me` is shown as a normal logged-out state.
- Network errors, timeouts and `5xx` never log the user out on the client: `GET /api/auth/me` leads to the "can't reach the server" state, and data requests to an error with Retry.
- **M7.3:**
  - login and registration show `429` as "Too many attempts" with the wait from `Retry-After` (the same text whether or not the account exists), `503` as "busy or briefly unavailable" with the wait, `502`/`504`, network errors and timeouts as "can't reach the server" with an explanation that the API may be waking up after inactivity (about a minute), and other statuses as a generic server error. Nothing is retried automatically;
  - `GET /api/auth/me` has a 60 s client timeout (every other request keeps 10 s), because it is usually the request that wakes a sleeping API. After 5 s of waiting, the page explains the possible cold start; the dashboard also offers Play, since the game needs no server;
  - the play flow's submission and retry rules (§6.3) are unchanged; only its messages mention the possible cold start, and a `429` on `POST /api/sessions` gets its own text with a manual Retry.

## 2. Authentication cookie

```text
Set-Cookie: reflexlab_token=<jwt>; HttpOnly; SameSite=Strict; Path=/api; Max-Age=86400[; Secure]
```

- `Secure` is set in production (`COOKIE_SECURE=true`) and not set in local HTTP development.
- The JWT is HS256 with claims `sub` (user id), `iat` and `exp` (24 h).
- Logout clears the cookie. Tokens cannot be revoked server-side (see [architecture.md §6](architecture.md#6-authentication-and-security)).

## 3. Resources

```ts
type User = {
  id: string;
  email: string;
  createdAt: string;
};

type Outcome = "valid" | "false_start" | "timeout";

type Attempt = {
  index: number;       // 1..5
  outcome: Outcome;
  reactionMs: number | null; // non-null only when outcome === "valid"
  delayMs: number;     // 1000..3500
};

type SessionSummary = {
  id: string;
  createdAt: string;
  validCount: number;
  falseStartCount: number;
  timeoutCount: number;
  bestMs: number | null;    // null when validCount === 0
  averageMs: number | null; // null when validCount === 0
};

type SessionDetail = SessionSummary & {
  schemaVersion: number;
  attempts: Attempt[];      // ordered by index
};
```

## 4. Endpoints

### `GET /api/health`

Public. **Application and database readiness check.** It reports `ok` only when the API process is serving requests **and** a test query against PostgreSQL succeeds.

This is not a pure liveness probe: a database outage makes it fail even though the API process is still running. Container restart policies should therefore not treat a `503` here as "restart the API".

| Status | Body |
|---|---|
| 200 | `{ "status": "ok", "database": "ok" }` |
| 503 | `{ "status": "degraded", "database": "unreachable" }` |

Use it for manual readiness checks and deployment smoke tests. In production (D26) it must **not** be polled continuously: every call wakes the Neon database, and a database kept awake around the clock exhausts Neon's free compute quota (architecture §11).

### `GET /api/health/live`

Public (M7.2, D26). A **liveness check**: it reports that the API process is serving requests. It creates no database session and runs no query, so it can be polled without waking Neon. It reveals no configuration or infrastructure details.

| Status | Body |
|---|---|
| 200 | `{ "status": "ok" }` |

- **Callers:** Render's health check and any uptime monitor. `/api/health` stays the readiness check that includes the database; use that one only manually or in deployment smoke tests.
- **Proxy secret:** the exact `GET /api/health/live` is the only request exempt from the proxy secret check, because Render's health check reaches the service directly rather than through the Worker.

### `POST /api/auth/register`

Public, origin-checked.

```json
{ "email": "ada@example.com", "password": "correct horse battery" }
```

- `email`: valid address. It is trimmed and lowercased before storage.
- `password`: 8–128 characters.

| Status | Body | Notes |
|---|---|---|
| 201 | `User` | Sets the auth cookie (registration logs the user in) |
| 409 | `{ "detail": "Email already registered" }` | |
| 422 | validation error | |
| 429 | `{ "detail": "Too many attempts. Try again later." }` | More than 5 attempts per client per hour (configurable); `Retry-After` in seconds (M7.2) |
| 503 | `{ "detail": "The service is busy. Try again in a moment." }` | No password-hashing slot free within 10 s; `Retry-After: 5` (M7.2) |

### `POST /api/auth/login`

Public, origin-checked. Same body as register.

| Status | Body | Notes |
|---|---|---|
| 200 | `User` | Sets the auth cookie |
| 401 | `{ "detail": "Invalid email or password" }` | Same message for an unknown email and a wrong password |
| 422 | validation error | |
| 429 | `{ "detail": "Too many attempts. Try again later." }` | More than 10 attempts per client per 15 minutes (configurable), successful or not; the same response whether or not the account exists; `Retry-After` in seconds (M7.2) |
| 503 | `{ "detail": "The service is busy. Try again in a moment." }` | No password-hashing slot free within 10 s; `Retry-After: 5` (M7.2) |

### `POST /api/auth/logout`

Public, origin-checked, no body. Idempotent: it succeeds whether or not the caller is logged in.

| Status | Notes |
|---|---|
| 204 | Clears the auth cookie (`Max-Age=0`) |

### `GET /api/auth/me`

Requires auth. The client allows it 60 s (M7.3), because after inactivity it is usually the request that wakes the production API.

| Status | Body |
|---|---|
| 200 | `User` |
| 401 | `{ "detail": "Not authenticated" }` |

### `POST /api/sessions`

Requires auth, origin-checked. Saves a completed session permanently, owned by the authenticated user (taken from the auth cookie; the body has no user field). This call is **idempotent per session id**.

```json
{
  "id": "7f1c2b9e-4a7d-4e38-9b6a-2f3c1d0e5a11",
  "schemaVersion": 1,
  "attempts": [
    { "index": 1, "outcome": "valid",       "reactionMs": 241,  "delayMs": 2310 },
    { "index": 2, "outcome": "false_start", "reactionMs": null, "delayMs": 1875 },
    { "index": 3, "outcome": "valid",       "reactionMs": 263,  "delayMs": 3120 },
    { "index": 4, "outcome": "timeout",     "reactionMs": null, "delayMs": 1450 },
    { "index": 5, "outcome": "valid",       "reactionMs": 228,  "delayMs": 2790 }
  ]
}
```

**Validation, schema version 1**

- `id` is a UUID, generated by the client.
- `schemaVersion` must be `1`. Unknown versions return `422`.
- `attempts` has **exactly 5** items. The `index` values are exactly `{1, 2, 3, 4, 5}`, in any order; the server stores them by index.
- `outcome` is one of `valid`, `false_start` or `timeout`.
- For `valid`: `reactionMs` is an integer in **[100, 1999]**.
- For `false_start` and `timeout`: `reactionMs` must be `null`.
- `delayMs` is an integer in **[1000, 3500]**.
- **Strict types:** every number must be a JSON integer. Strings (`"241"`), floats (including `241.0`) and booleans are rejected. Unknown fields are rejected. All of these return `422`.

| Status | Body | Notes |
|---|---|---|
| 201 | `SessionDetail` | Created |
| 200 | `SessionDetail` | The id already exists for this user. The stored session is returned unchanged and the request body is ignored. Safe retry. |
| 409 | `{ "detail": "Session id conflict" }` | The id belongs to another user |
| 401 / 403 / 422 | | |

Concurrent requests with the same id follow the same rules: exactly one creates the session (`201`); the others get `200` for the same user or `409` for another user.

### `GET /api/sessions?limit=20&offset=0`

Requires auth. Returns only the caller's sessions, newest first.

- **Ordering** is deterministic: `created_at` descending, then `id` descending, so pages are stable even when two sessions share a timestamp.
- `limit` (1–100, default 20) and `offset` (≥ 0, default 0); values outside these ranges return `422`.
- `total` is the number of the caller's sessions. An `offset` past the end returns `items: []` with the real `total`.
- Each item is a `SessionSummary`, computed from the stored attempts when read (nothing is stored precomputed).

```json
{
  "items": [ /* SessionSummary[] */ ],
  "total": 42,
  "limit": 20,
  "offset": 0
}
```

### `GET /api/sessions/{id}`

Requires auth.

| Status | Body |
|---|---|
| 200 | `SessionDetail` |
| 404 | `{ "detail": "Session not found" }`. Returned identically (status and body) for a missing session and for another user's session, so the two cannot be told apart |
| 422 | The id is not a UUID |

### `GET /api/stats/me`

Requires auth. Aggregates over all of the caller's sessions, and only theirs, computed when read (nothing is stored precomputed). Reaction statistics use `valid` attempts only.

```json
{
  "sessionCount": 12,
  "attemptCount": 60,
  "validCount": 51,
  "falseStartCount": 6,
  "timeoutCount": 3,
  "bestMs": 198,
  "averageMs": 247.3,
  "medianMs": 244.0,
  "recentSessions": [
    { "id": "…", "createdAt": "…", "averageMs": 251.4 }
  ]
}
```

- `recentSessions` holds up to the 20 most recent sessions, ordered **oldest → newest** so the chart can plot it directly. `averageMs` is `null` for a session with no valid attempts.
- A user with no sessions gets all counts `0`, all `*Ms` fields `null`, and `recentSessions: []`.
- **Definitions:**
  - `attemptCount`, `validCount`, `falseStartCount` and `timeoutCount` count all of the caller's attempts;
  - `bestMs` is the minimum reaction time over all valid attempts;
  - `averageMs` is the mean of **all valid attempts across all sessions** (weighted by attempt, not an average of session averages);
  - `medianMs` is the median of all valid attempts;
  - averages and medians are rounded half up to 1 decimal (section 1); a session's `averageMs` in `recentSessions` equals its `averageMs` in the list and the detail.

## 5. Endpoint summary

| Method | Path | Auth | Origin check | Implemented |
|---|---|---|---|---|
| GET | `/api/health` | — | — | ✅ M1 |
| GET | `/api/health/live` | — | — | ✅ M7.2 |
| POST | `/api/auth/register` | — | ✓ | ✅ M2 |
| POST | `/api/auth/login` | — | ✓ | ✅ M2 |
| POST | `/api/auth/logout` | — | ✓ | ✅ M2 |
| GET | `/api/auth/me` | ✓ | — | ✅ M2 |
| POST | `/api/sessions` | ✓ | ✓ | ✅ M4 |
| GET | `/api/sessions` | ✓ | — | ✅ M5 |
| GET | `/api/sessions/{id}` | ✓ | — | ✅ M5 |
| GET | `/api/stats/me` | ✓ | — | ✅ M5 |

## 6. Unity ↔ React bridge contract

Unity knows nothing about the API, authentication or URLs. Communication is limited to the messages below.

### 6.1 Unity → React: events

Unity calls the jslib function `ReflexBridge_Emit(type, payloadJson)`. That function dispatches an event on the Unity canvas element:

```js
canvas.dispatchEvent(new CustomEvent("reflexlab", {
  detail: { type: "<eventType>", payload: "<json string or empty string>" }
}));
```

| `type` | Payload | When |
|---|---|---|
| `ready` | none (`""`) | The scene is initialised and accepting input, which is after Unity's startup splash screen has finished. Emitted once per Unity instance. |
| `sessionCompleted` | `SessionResult` JSON (below) | After the 5th attempt's outcome. Unity then ignores input until `StartNewSession`. |

**`SessionResult` (schemaVersion 1)**

```json
{
  "schemaVersion": 1,
  "attempts": [
    { "index": 1, "outcome": "valid", "reactionMs": 241, "delayMs": 2310 },
    { "index": 2, "outcome": "false_start", "reactionMs": null, "delayMs": 1875 },
    { "index": 3, "outcome": "valid", "reactionMs": 263, "delayMs": 3120 },
    { "index": 4, "outcome": "timeout", "reactionMs": null, "delayMs": 1450 },
    { "index": 5, "outcome": "valid", "reactionMs": 228, "delayMs": 2790 }
  ]
}
```

- The attempt shape and rules are identical to `POST /api/sessions` (section 4). The payload has no `id`.
- Unity serialises this payload with a small hand-written serializer. `JsonUtility` cannot emit `null` for value types, and this avoids adding a Newtonsoft dependency.

### 6.2 React → Unity: messages

| Call | Effect |
|---|---|
| `unityInstance.SendMessage("GameBridge", "StartNewSession")` | Resets the game to `Idle` for a new session. Not needed for the first session: Unity starts in `Idle`. |
| `unityInstance.SendMessage("GameBridge", "PauseGame")` | The game is hidden (the user left `/play`). Unity stops accepting input, throttles its frame rate, and discards an active attempt; a discarded attempt is never recorded. Idempotent. |
| `unityInstance.SendMessage("GameBridge", "ResumeGame")` | The game is shown again. Unity restores input and frame rate and restarts the discarded attempt with a new delay. Idempotent. |

React sends `PauseGame` and `ResumeGame` from the page-lifetime host only; page components never call them directly (architecture §4, item 7).

M6 adds no message or event. The game container's responsive shape (D25) is set by React; Unity's canvas follows its container size, so the contract and the persistent instance (D19) are unchanged.

There are no other events. The M1 spike's diagnostic events (`probeSample`, `attemptDiscarded`, `attemptRestarted`) were removed in M3. Development builds log state transitions to the browser console instead; those logs are not part of this contract.

### 6.3 React responsibilities on `sessionCompleted`

Design decisions: D22 (play flow, pending submission and storage) and D23 (client auth state) in [architecture §12](architecture.md#12-decision-log). PostgreSQL is the permanent store of saved sessions; `sessionStorage` holds only an unconfirmed *pending submission* ([architecture §9](architecture.md#9-frontend)).

1. **Validate.** Parse and validate the payload against the schema version 1 rules. If it is invalid, show an error and log the payload; don't submit.
2. **Create the pending submission.** Generate `id = crypto.randomUUID()`. Keep `{ id, ...payload }` in the in-memory play state, and write the pending submission (id, payload, owner user id, state `pending`) to `sessionStorage` before any request is sent. The owner is the authenticated user, or none for a guest or while the auth state is `unknown` or `unavailable`. The id is generated once and never replaced.
3. **Submit.**
   - An authenticated user's pending submission is sent automatically with `POST /api/sessions`; there is no manual save.
   - A guest's is not sent while the user is unauthenticated. After login or registration it is bound to that user (owner set) before its first request, then sent the same way.
   - Nothing is sent while the auth state is `unknown` or `unavailable`. Once it resolves to `authenticated`, an unbound submission is bound to that user, then sent; `anonymous` keeps it pending. `unavailable` is never treated as `anonymous`; the client offers a retry of `/api/auth/me`.
   - A pending submission with an owner is only ever sent while that owner is authenticated. Every attempt sends the stored `{ id, ...payload }`, one request at a time.
   - The server takes ownership from the auth cookie only; the body has no user field. The stored owner id is local metadata.
4. **Handle the response:**

   | Response | Client action |
   |---|---|
   | `201` or `200` | Saved in PostgreSQL. `200` also covers a lost response to an earlier request with the same id. **Remove the pending submission from `sessionStorage`**; the summary stays in memory, marked saved |
   | Network error, 10-second timeout, or `5xx` | Keep the pending submission. Retry with the same id and body after 1, 2 and 4 seconds (3 retries). Then store the state `failed` and show "could not save" with a manual Retry that runs the same schedule |
   | `401` | No automatic retry. The user is now anonymous; the pending submission is kept and resubmitted with the same id when its owner logs in again |
   | `409` or `422` | Terminal. Store the state `rejected` with the status code and keep the pending submission with an explanation. Discard only |
   | `403`, or any other status (for example `400`, `404`, `413`, or a `2xx` other than `200`/`201`) | Not retried automatically (never treated like a `5xx`). Store the state `rejected` with the status code and show an explanation, generic for unexpected statuses. Manual Retry (same id and body) or Discard |

5. **Show the state, then resolve it.** Show the result summary with its persistence state. A new session starts only after the result is resolved:
   - **"Play again"** (saved) clears the in-memory summary; **"Discard and play again"** (unsaved) removes the pending submission from `sessionStorage` and memory. Either one then sends `StartNewSession` if the game is running;
   - after a page reload, only an unconfirmed pending submission is restored (a saved result is not shown again; it is in PostgreSQL). A restored pending submission is shown **without the game**; the game is mounted, and the Unity instance created, only after the user saves or discards it, because a fresh instance starts in `Idle` and would accept input.
   - what a restored submission does depends on its stored state: `pending` (never sent, waiting for login, or interrupted with an unknown outcome) is sent again with the same id once its owner is authenticated, which idempotency makes safe; `failed` waits for Retry; `rejected` shows its explanation and sends nothing.

**Logout and discard never delete saved data.** Logout only clears the auth cookie; saved sessions and their attempts stay in PostgreSQL under their account. On logout the client clears a saved result's summary from memory, so the next person in the tab does not see it (display only, no request), and sends `StartNewSession` so Unity returns to `Idle` (a new game still starts only when the player presses). It keeps an unresolved pending submission exactly as it was, without resetting Unity, so no new result can replace it. A pending submission stays bound to its owner if it has one; another account never submits it. Discarding removes only the local pending data and sends no request; a session the server had already committed before a timeout stays saved. `sessionStorage` holds only the pending submission and its minimal state (`pending`, `failed`, or `rejected` with the status code), never a token, other credential or server response body.

**Implementation status:** implemented in M4: step 1 in `frontend/src/game/sessionResult.ts`, steps 2–5 in `game/playSession.ts` and `game/pendingSubmission.ts`, the UI in `pages/PlayPage.tsx` ([plan](development-plan.md#m4-sessions-end-to-end-days-67)).

### 6.4 Versioning

- `schemaVersion` is bumped whenever the payload shape or game rules change.
- The API accepts only versions it knows. Unity, React and the API are updated together in one change.
