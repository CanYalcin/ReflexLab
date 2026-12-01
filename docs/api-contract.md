# Reflex Lab: API and Bridge Contract

Status: **approved draft**, contract version 1.

This document is the source of truth for:

- the REST API between React and FastAPI (sections 1–5);
- the message bridge between Unity WebGL and React (section 6).

Changes to either must update this document in the same change.

## 1. Conventions

| Aspect | Rule |
|---|---|
| Base path | `/api`, same origin as the frontend |
| Format | JSON, `Content-Type: application/json`. Field names are **camelCase** |
| Timestamps | ISO 8601 UTC, e.g. `"2026-12-01T12:34:56.789Z"` |
| IDs | UUID strings |
| Milliseconds | Integers. Averages and medians are numbers rounded to 1 decimal |
| Auth | HttpOnly cookie `reflexlab_token`, set by register and login (section 2) |
| Origin check | Every `POST`, `PUT`, `PATCH` and `DELETE` must carry an `Origin` header matching the configured frontend origin, or the response is `403` |
| Pagination | `limit` (1–100, default 20) and `offset` (≥ 0, default 0) query parameters |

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
| 400 | Request is well formed but violates a business rule that cannot be expressed in the schema |
| 401 | Missing, invalid or expired auth cookie |
| 403 | Origin check failed |
| 404 | Resource not found **or not owned by the caller** (not distinguished) |
| 409 | Conflict (email taken; session id owned by another user) |
| 422 | Schema validation failed |
| 503 | Not ready: database unreachable (`/api/health` readiness check) |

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

### `POST /api/auth/login`

Public, origin-checked. Same body as register.

| Status | Body | Notes |
|---|---|---|
| 200 | `User` | Sets the auth cookie |
| 401 | `{ "detail": "Invalid email or password" }` | Same message for an unknown email and a wrong password |
| 422 | validation error | |

### `POST /api/auth/logout`

Public, origin-checked, no body. Idempotent: it succeeds whether or not the caller is logged in.

| Status | Notes |
|---|---|
| 204 | Clears the auth cookie (`Max-Age=0`) |

### `GET /api/auth/me`

Requires auth.

| Status | Body |
|---|---|
| 200 | `User` |
| 401 | `{ "detail": "Not authenticated" }` |

### `POST /api/sessions`

Requires auth, origin-checked. Saves a completed session. This call is **idempotent per session id**.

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

| Status | Body | Notes |
|---|---|---|
| 201 | `SessionDetail` | Created |
| 200 | `SessionDetail` | The id already exists for this user. The stored session is returned unchanged and the request body is ignored. Safe retry. |
| 409 | `{ "detail": "Session id conflict" }` | The id belongs to another user |
| 401 / 403 / 422 | | |

### `GET /api/sessions?limit=20&offset=0`

Requires auth. Returns the caller's sessions, newest first.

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
| 404 | `{ "detail": "Session not found" }`. Also returned when the session belongs to another user |
| 422 | The id is not a UUID |

### `GET /api/stats/me`

Requires auth. Aggregates over all of the caller's sessions. Reaction statistics use `valid` attempts only.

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

## 5. Endpoint summary

| Method | Path | Auth | Origin check | Implemented |
|---|---|---|---|---|
| GET | `/api/health` | — | — | ✅ M1 |
| POST | `/api/auth/register` | — | ✓ | ✅ M2 |
| POST | `/api/auth/login` | — | ✓ | ✅ M2 |
| POST | `/api/auth/logout` | — | ✓ | ✅ M2 |
| GET | `/api/auth/me` | ✓ | — | ✅ M2 |
| POST | `/api/sessions` | ✓ | ✓ | M4 |
| GET | `/api/sessions` | ✓ | — | M4, or M5 (open question in the M4 handoff) |
| GET | `/api/sessions/{id}` | ✓ | — | M4, or M5 (open question in the M4 handoff) |
| GET | `/api/stats/me` | ✓ | — | M5 |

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

There are no other events. The M1 spike's diagnostic events (`probeSample`, `attemptDiscarded`, `attemptRestarted`) were removed in M3. Development builds log state transitions to the browser console instead; those logs are not part of this contract.

### 6.3 React responsibilities on `sessionCompleted`

1. Parse and validate the payload against the schema version 1 rules. If it is invalid, show an error and log the payload; don't submit.
2. Generate `id = crypto.randomUUID()` and keep `{ id, ...payload }` as the *pending submission*.
3. `POST /api/sessions`. On a network error or `5xx`, retry with the **same** id. `200` and `201` both mean the session is saved.
4. Show the saved result and offer "Play again". That button sends `StartNewSession` and clears the pending submission.

**Implementation status:** M3 implements step 1 (`frontend/src/game/sessionResult.ts`) and the "Play again" part of step 4 (`game/playSession.ts`), without saving. Steps 2–3 and the saved-result display are M4; their open details are listed in the [M4 handoff](development-plan.md#m4-sessions-end-to-end-next).

### 6.4 Versioning

- `schemaVersion` is bumped whenever the payload shape or game rules change.
- The API accepts only versions it knows. Unity, React and the API are updated together in one change.
