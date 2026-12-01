# Reflex Lab

Minimal browser-based reaction time test. A Unity WebGL game is embedded in a React app, backed by a FastAPI REST API and PostgreSQL. Portfolio project, single developer, 1–2 week MVP.

Read before working on a feature:

- [docs/architecture.md](docs/architecture.md): decisions, component boundaries, security model, data model.
- [docs/api-contract.md](docs/api-contract.md): REST endpoints and the Unity ↔ React bridge contract.
- [docs/development-plan.md](docs/development-plan.md): milestones, scope, current status.

## Repository layout

```text
backend/          FastAPI app, SQLAlchemy models, Alembic migrations, pytest
frontend/         React + TypeScript + Vite; Unity build is served from public/unity/Build/
ReflexLabUnity/   Unity 6.3 LTS project (2D, Built-in RP), WebGL target
infrastructure/   Local Postgres init script; later the production compose file and Caddyfile
docs/             Architecture, API contract, development plan
docker-compose.yml  Local development services
```

## Commands

Commands are added here as each component lands. Only listed commands are known to work.

### Local services (Docker)

```bash
cp .env.example .env              # optional: compose has working defaults
docker compose up -d --build      # db + api; api migrates, then serves with reload on 127.0.0.1:8000
docker compose up -d db           # Postgres 17 only (127.0.0.1:5432; dbs reflexlab, reflexlab_test)
docker compose ps                 # db should report "healthy"
docker compose logs -f api
docker compose down               # stop; data persists in the pgdata volume
docker compose down -v            # stop and DELETE local data (re-runs init script next start)
```

### Backend (`cd backend`; needs `docker compose up -d db`)

```bash
uv sync                                    # Python 3.13 venv from uv.lock
uv run pytest                              # tests against reflexlab_test (rolled back per test)
uv run ruff check . && uv run ruff format --check .
uv run alembic upgrade head                # migrate the dev database
uv run alembic revision --autogenerate -m "..."   # new migration (ruff hooks format it)
uv run uvicorn app.main:create_app --factory --reload   # host run; stop the compose api first (port 8000)
```

### Unity (Editor open; `cd ReflexLabUnity`)

```bash
unity status                                  # Editor connected and "ready"
unity command test run --mode EditMode --caller plugin --skill unity-cli   # EditMode tests (Core rules)
```

WebGL Development Builds are made from the Editor (Build Profiles, or `BuildPipeline` through MCP) into `ReflexLabUnity/Builds/ReflexLab`. Copy only its `Build/` folder to `frontend/public/unity/Build/`, then re-save project settings (see the gotcha below).

### Frontend (`cd frontend`)

```bash
npm ci
npm run dev                       # http://localhost:5173, proxies /api to 127.0.0.1:8000
npm run lint                      # oxlint, warnings fail
npm run typecheck                 # tsc -b (TypeScript 7)
npm test                          # vitest run
npm run build
```

### Local gotchas (Windows)

- Use `127.0.0.1`, not `localhost`, for local Postgres and API URLs. `localhost` resolves to `::1` first, and the IPv4-only port mappings then stall until timeout.
- **After every Unity WebGL build**, `ProjectSettings.asset` gains a stale `preloadedAssets` entry for `InputSystem_Actions`: the Input System adds it for the build, Unity saves it, and the removal happens only in memory. Never commit it; run File › Save Project (or `AssetDatabase.SaveAssets()`) to write back `preloadedAssets: []`.
- **Auth locally:** `JWT_SECRET` is optional in development. Without it the API uses a random per-process secret, so sessions end whenever the API reloads; set it in `.env` to keep them. Production refuses to start without a 32+ character secret and `COOKIE_SECURE=true`.
- **Manual API calls** (curl and the like) must send `Origin: http://localhost:5173` on POST requests, or they get 403.
- Open the app at `http://localhost:5173`. That is the origin the API allows; `127.0.0.1:5173` would fail the Origin check on POSTs.
- **Claude Code's internal shell only.** If Vitest reports "failed to find the current suite", the shell inherited a lowercase drive letter (`c:\`) from the VS Code extension host, and Vitest loads itself twice. Run `cd "$(pwd -W)"` first.
  - Real terminals are not affected. Git Bash (login, non-login or interactive) and PowerShell all normalize to `C:\`, even when started in `c:\` (verified 2026-12-01).

## Working agreement

- The user is a senior developer. Don't explain basic concepts unless asked.
- For any significant feature: inspect the existing code, explain the approach, list affected components, implement, run the relevant tests, summarize.
- Do not modify unrelated files. Do not add a dependency without stating why it is needed.
- Stay within the MVP scope in the development plan. Challenge unnecessary complexity.
- Commit only when asked. Use conventional commit messages.

## Hard constraints

- **Zero cost.** Never purchase anything or create billable cloud resources. Any AWS or other external resource requires the user's explicit approval first. Deployment work is deferred until the app works fully locally.
  - If a free service's pricing or usage policy changes (for example GHCR, the preferred container registry, see D16 in the architecture doc), stop and ask.
  - Never switch automatically to ECR or any other potentially paid alternative.
- **Unity packages.** Do not add, remove or modify packages without explicit approval and a dependency audit. Keep `com.unity.ai.assistant` (MCP), `com.unity.pipeline` (CLI) and the whole `com.unity.feature.2d` bundle (D21). Inventory: [architecture.md §3](docs/architecture.md#3-unity-game-reflexlabunity).
- **Unity WebGL settings.** Do not change compression settings. Use Development Builds for integration work until production compression is decided.
- **Never commit** Unity `Library/`, `Temp/`, `Obj/`, `Logs/` or `UserSettings/`. The WebGL `Build/` output stays git-ignored until the user approves committing a production build.
- **Unity is a pure game client.** It never handles auth, tokens, URLs, API calls or persistence. It emits results to React through the bridge.
- No microservices, Kubernetes, NoSQL, external graphics, 3D models or paid assets. Unity visuals are 2D shapes and text only.

## Conventions

- **Python:** 3.13, pinned with uv. Sync SQLAlchemy 2.0 with psycopg 3. Every schema change goes through an Alembic migration; never `create_all`.
- **API wire format:** camelCase JSON, produced by a Pydantic alias generator. Python code stays snake_case.
- **TypeScript:** strict mode. Plain `fetch` wrapper, no data-fetching or form libraries.
- **C#:** game rules live in plain C# classes with an injected clock. MonoBehaviours stay thin. Browser-only code is guarded with `#if UNITY_WEBGL && !UNITY_EDITOR`.
- **Tests:**
  - Backend: pytest against real Postgres (`reflexlab_test`), each test rolled back.
  - Frontend: Vitest.
  - Unity: Unity Test Framework, EditMode.
- **Line endings:** LF everywhere, enforced by `.gitattributes`. Windows scripts (`.bat`, `.cmd`, `.ps1`) use CRLF.
- **Whitespace:** `git diff --cached --check` must be clean before every commit. The only exception is Unity-serialized YAML under `ReflexLabUnity/` (`.meta`, `.unity`, `.asset`, `.prefab`, `.mat`, `.anim`, `.controller`; `whitespace=-blank-at-eol`), because Unity writes empty fields with a trailing space. Use `--cached` after staging: plain `git diff --check` does not cover new untracked files.

## Unity MCP

The `unity-mcp` tools are available while the Unity Editor is open. Use them for editor inspection, scene and asset work, and console checks. Read the console after any Unity change.
