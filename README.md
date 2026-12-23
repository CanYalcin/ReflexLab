# ReflexLab

**ReflexLab** is the codebase behind **ReflexTest**, a minimal browser reaction-time test: wait for the signal, then click, tap or press Space as fast as you can. A Unity WebGL game runs inside a React app, backed by a FastAPI REST API and PostgreSQL.

**Play it: [reflextest.canyalcin.work](https://reflextest.canyalcin.work)** (no account needed; the first save or login after a quiet period can take a while, because the free API host sleeps)

It's a portfolio project: a deliberately small product, built end to end the way production software is built, with documented decisions, an explicit API contract, tests at every layer and CI.

![A finished guest session on the live site: the Unity game, the timing note and the result card with five valid attempts](docs/screenshots/play-result-dark.png)

## Features

- **Reaction test.** Five attempts per session, with a random 1–3.5 s delay before each signal. Early presses (before the signal or under 100 ms) count as *too early*; no reaction within 2 s counts as *too slow*.
- **Play as a guest, save after logging in.** A result is never lost to a login, a page reload or a failed request: it waits in the tab until it is saved, then lives only in PostgreSQL.
- **Statistics and history.** Best, average and median reaction times, outcome counts, a trend of recent sessions, and a paginated history with a detail view for every session.
- **Responsive and accessible.**
  - Phone, tablet and desktop layouts; on portrait phones the game switches to a taller 4:5 shape.
  - Light and dark themes that follow the system, or a manual choice.
  - A skip link, visible keyboard focus, and colour never used as the only signal.
- **Honest about timing.** Times come from the browser's clock and include display and input latency. The app says so and claims no laboratory accuracy.

| Dashboard | Session detail |
|---|---|
| ![Dashboard with reaction-time tiles, outcome counts and the trend chart](docs/screenshots/dashboard-light.png) | ![Session detail with the summary figures and the five attempts](docs/screenshots/detail-light.png) |

| The game on a phone | History on a phone |
|---|---|
| ![The game in its 4:5 phone layout, ready to start](docs/screenshots/play-mobile-light.png) | ![The compact history table on a phone, dark theme](docs/screenshots/history-mobile-dark.png) |

## Technology

| Area | Stack |
|---|---|
| Game | Unity 6.3 LTS (WebGL), Input System, uGUI/TextMeshPro. 2D shapes and text only |
| Frontend | React 19, React Router, TypeScript, Vite, Vitest + Testing Library, oxlint. Plain CSS with design tokens; no UI, chart or data-fetching libraries |
| Backend | Python 3.13, FastAPI, Pydantic, SQLAlchemy 2 (sync) + psycopg 3, Alembic, PyJWT, Argon2 (pwdlib), pytest, ruff |
| Data and tooling | PostgreSQL 17, Docker Compose, GitHub Actions, uv |
| Hosting | Cloudflare Workers with Static Assets, Render (FastAPI), Neon (PostgreSQL) |

## Architecture

```mermaid
flowchart LR
  subgraph browser["Browser · one origin"]
    react["React app<br/>pages, auth state, play flow"]
    unity["Unity WebGL game<br/>rules and timing"]
    unity -- "ready, sessionCompleted<br/>(CustomEvent on its canvas)" --> react
    react -- "StartNewSession, PauseGame, ResumeGame<br/>(SendMessage)" --> unity
  end
  react -- "/api · JSON<br/>HttpOnly cookie" --> api["FastAPI<br/>auth, validation, statistics"]
  api --> db[("PostgreSQL<br/>users, sessions, attempts")]
```

- **Unity is a pure game client.** It measures reactions and emits a versioned result; it knows nothing about accounts, URLs or the API. React validates the result and saves it.
- **One origin.** The frontend, the API (`/api`) and the game are served together (a Vite proxy in development; in production, a Cloudflare Worker), so there is no CORS. Authentication is an HttpOnly, SameSite=Strict cookie with an Origin check on every write.
- **One persistent game instance per page load.** Unity is created on the first visit to the play page and then paused and resumed, never recreated, because its `Quit()` leaks WebAssembly memory.
- **Safe saving.** Each result gets a client-generated UUID, so retries are idempotent. Statistics are computed in SQL at read time, never stored.

The full reasoning, including a decision log, is in [docs/architecture.md](docs/architecture.md).

## Running it locally

**Prerequisites:** Docker, Node 24, and [uv](https://docs.astral.sh/uv/) (it installs Python 3.13). Building the game also needs Unity 6.3 LTS (`6000.3.11f1`).

```bash
# 1. Database and API (Postgres 17 on 127.0.0.1:5432; the API migrates, then serves on :8000)
cp .env.example .env              # optional: the compose file has working defaults
docker compose up -d --build

# 2. Frontend (http://localhost:5173, proxies /api to the API)
cd frontend
npm ci
npm run dev
```

Open **http://localhost:5173** (use `localhost`; the API's Origin check expects exactly that address).

**The game build.** The Unity WebGL output is not committed. Open `ReflexLabUnity/` in Unity 6.3, make a WebGL Development Build of `Assets/_Project/Scenes/Game.unity`, and copy its `Build/` folder to `frontend/public/unity/Build/`. Every other page works without it; the play page then shows its "couldn't be loaded" message with Retry.

**Sessions in development.** Without `JWT_SECRET` in `.env`, the API uses a random secret per process, so you are logged out whenever it restarts. Set one to stay logged in.

### Tests

```bash
cd backend && uv sync && uv run ruff check . && uv run pytest                       # API, against Postgres
cd frontend && npm run lint && npm run typecheck && npm test && npm run build       # React app
```

The game rules have Unity EditMode tests, run from the open Editor. CI runs the backend and frontend suites on every push.

## Project layout

```text
backend/          FastAPI app, Alembic migrations, pytest suite
frontend/         React + TypeScript app (src/), Vitest tests next to the code
ReflexLabUnity/   Unity project: game rules (no engine dependency), runtime, EditMode tests
docs/             Architecture, API contract, development plan, screenshots
infrastructure/   Local Postgres init script
```

## Documentation

- [Architecture](docs/architecture.md): components, the Unity ↔ React lifecycle, game rules and timing, security, data model, decision log.
- [API and bridge contract](docs/api-contract.md): REST endpoints and the Unity ↔ React messages.
- [Development plan](docs/development-plan.md): milestones, the agreed design of each one, and what was delivered.

## Deployment

Live since 3 December 2026 at **[reflextest.canyalcin.work](https://reflextest.canyalcin.work)**, on free plans:

- **Cloudflare Worker:** serves the React app and the Unity production build, and forwards `/api` to the API, so everything stays on one origin.
- **Render:** runs the FastAPI container. It accepts only requests that carry the Worker's secret.
- **Neon:** hosts PostgreSQL.

GitHub Actions deploys every push to `main` after the backend and frontend suites pass. The Unity build is made locally, published as a [release](https://github.com/CanYalcin/ReflexLab/releases) and pinned by SHA-256. Details: [architecture, section 11](docs/architecture.md#11-deployment-d26-and-d27-accepted-2026-12-02-implementation-in-m7).

## License

Copyright © 2026 Muhammed Can Yalçın. All rights reserved.

The source code is published for portfolio review only. No license is granted to use, copy, modify or distribute it. Third-party packages and assets, including the files in `ReflexLabUnity/Assets/TextMesh Pro`, keep their own licenses.
