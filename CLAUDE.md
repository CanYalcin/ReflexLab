# Reflex Lab

Minimal browser-based reaction time test. A Unity WebGL game is embedded in a React app, backed by a FastAPI REST API and PostgreSQL. Portfolio project, single developer, 1–2 week MVP.

Read before working on a feature:

- [docs/architecture.md](docs/architecture.md): decisions (decision log D1–D26), component boundaries, Unity lifecycle, game rules and timing, security model, data model.
- [docs/api-contract.md](docs/api-contract.md): REST endpoints and the Unity ↔ React bridge contract (SessionResult v1).
- [docs/development-plan.md](docs/development-plan.md): milestones, scope, current status, the agreed design and delivery of each milestone (M4–M6), and the staged M7 deployment plan.

## Project status

| Milestone | State |
|---|---|
| M0 Foundations | ✅ Done |
| M1 Walking skeleton + Unity integration spike | ✅ Merged (PR #1) |
| M2 Backend authentication | ✅ Merged (PR #2) |
| M3 Reaction game (Unity + minimal React result view) | ✅ Merged (PR #3) |
| M4 Sessions end to end | ✅ Merged (PR #5 design, PR #6 code) |
| M5 Statistics and history | ✅ Merged (PR #7 design, PR #8 code) |
| M6 Visual polish, UX and error handling | ✅ Merged (PR #9 design, PR #10 code) |
| **M7 Deployment** | **Stages 1–4 merged (PR #11, #12, #13, #14; Unity Product Name PR #15; Unity pin `unity-build-v1` PR #16; Unity Brotli fix PR #17); preview deployed and passed the M7.5 acceptance tests; production backend Live on Render, production database migrated to `0003`; production Worker `reflextest` still serves its placeholder (application not deployed, custom domain not attached); preview deployment enabled, production deployment disabled pending launch approval** ([plan](docs/development-plan.md#m7-deployment-day-10)) |

## Essentials (details in the linked docs)

- **Single origin:** React, `/api` and the Unity build are served from one origin (Vite proxy in development). No CORS; Unity never sees a URL (D1, D2).
- **Unity is a pure game client.** It emits `ready` and `sessionCompleted` (SessionResult v1 JSON) on its canvas. React sends `StartNewSession`, `PauseGame`, `ResumeGame` via `SendMessage("GameBridge", ...)` ([contract §6](docs/api-contract.md#6-unity--react-bridge-contract)).
- **One persistent Unity instance per page load** (D19). It is created lazily on the first `/play` visit, hidden and paused when leaving, and resumed on return; it is never recreated, because Unity's `Quit()` leaks about 67 MB of WebAssembly memory ([architecture §4](docs/architecture.md#4-unity--react-integration)).
- **Game rules:** 5 attempts; delay 1000–3500 ms; input before the signal or under 100 ms is `false_start`; no input within 2000 ms is `timeout`; ~1.2 s feedback; every outcome counts. Pausing or focus loss discards and restarts the active attempt. Input and `ready` wait for Unity's splash screen ([architecture §5](docs/architecture.md#5-game-rules-and-timing)).
- **Timing:** the signal time comes from `Time.realtimeSinceStartupAsDouble` in the frame that shows it; the input time from `InputAction.CallbackContext.time`; the result is integer milliseconds. Internal consistency only, no lab-grade accuracy claims.
- **Auth (M2):**
  - Argon2id (`pwdlib`); HS256-only JWT (`sub`, `iat`, `exp` = 24 h) in an HttpOnly, SameSite=Strict cookie on `Path=/api`.
  - Origin check on every state-changing request; identical 401 for unknown user and wrong password.
  - Stateless: no revocation, no refresh tokens, no rate limiting (accepted MVP limits) ([architecture §6](docs/architecture.md#6-authentication-and-security)).
- **M4 play flow and auth state (agreed design, D22 and D23):**
  - **PostgreSQL is the only permanent store of saved sessions.** `sessionStorage` holds only one unconfirmed pending submission per tab (UUID, payload, owner user id, and a minimal state: `pending`, `failed`, or `rejected` with its status; never credentials) and is cleared once `201`/`200` confirms the save. After a reload only `pending` is sent again. The in-memory play state holds the current summary.
  - Logged-in results are saved automatically; guests can play and save after logging in. Same UUID on every retry; a pending submission is bound to its owner before its first request and never sent under another account, and it is never silently replaced: a new game starts only after it is saved or discarded.
  - Logout and discard never delete saved sessions; logout only clears the auth cookie and the saved summary on screen. Nothing is submitted while auth is `unknown` or `unavailable`, and `unavailable` is never treated as `anonymous`.
  - React auth state is a module-level store (`unknown`, `anonymous`, `authenticated`, `unavailable`) fed by `/api/auth/me` ([plan](docs/development-plan.md#m4-sessions-end-to-end-days-67), [contract §6.3](docs/api-contract.md#63-react-responsibilities-on-sessioncompleted)).
- **M5 history and statistics (agreed design, D24):**
  - The dashboard (`/`) is public: guests see an introduction and Play, logged-in users their statistics and a hand-written SVG trend chart. `/history` and `/history/:id` require login (`RequireAuth`: waits while `unknown`, shows an error with Retry while `unavailable`, redirects `anonymous` users to `/login` and back).
  - History is ordered `created_at DESC, id DESC`, 20 per page (`?page=N`); another user's session and a missing one return the same `404`. Statistics cover only the caller's data, are computed at read time (never stored), and the average is weighted by valid attempt, rounded half up as in M4.
  - [Plan](docs/development-plan.md#m5-statistics-and-history-day-8), [contract §4](docs/api-contract.md#4-endpoints).
- **M6 visual polish, UX and error handling (D25):**
  - Plain CSS on design tokens (custom properties). The identity comes from the game: slate surfaces, signal green as the single accent, and green/red/amber outcome colours always with a text label. Tabular figures, WCAG AA in both themes. No CSS framework, UI library or other new dependency.
  - Themes follow `prefers-color-scheme`. A header control (System, Light, Dark) overrides it; the choice is the only `localStorage` entry (`reflexlab-theme`) and is applied before the first paint.
  - One 640 px breakpoint: a two-row header; a 4:5 game container on narrow portrait screens, capped to the viewport height (16:9 otherwise); a compact history table. The page never scrolls horizontally. Skip link, labelled nav, focus rings and a title per route.
  - An error boundary with a generic fallback (`src/shell/`); Unity's real download progress and a load-failure Retry; a timing disclaimer on the play page; static loading placeholders that reserve the content's space.
  - An `expired` reason on `anonymous` after a `401` to a request made while logged in, explained on the login page. Never after logout or a startup `401`; network errors and `5xx` never log out.
  - Unity, the bridge, D19, D22, D23 (apart from that reason) and D24 are unchanged. The portfolio README links its screenshots from `docs/screenshots/` ([plan](docs/development-plan.md#m6-visual-polish-ux-and-error-handling-day-9)).
- **Naming (D27):** the public product is **ReflexTest** (`https://reflextest.canyalcin.work`, Worker `reflextest`). The repository, codebase, Unity project and Product Name, and internal identifiers (storage keys, the `reflexlab` bridge event, `X-ReflexLab-*` headers, the `reflexlab_token` cookie, Unity file names and cache namespace) stay **ReflexLab**. Never rename them globally; only user-facing branding says ReflexTest.
- **M7 deployment architecture (D26 with D27, accepted; stages 2–4 implemented; preview deployed, production application not deployed yet):**
  - One public origin, `https://reflextest.canyalcin.work`: one Cloudflare Worker with Workers Static Assets serves React and the Unity production build, and runs code only for `/api` and `/api/*`, proxying them to FastAPI on Render Free, and for exactly the three pre-compressed Unity files (`/unity/Build/ReflexLab.framework.js.br`, `.data.br`, `.wasm.br`; exact paths, no glob), which it sends unchanged from the assets binding with `encodeBody: "manual"` (Static Assets alone compressed them a second time, found on the preview) (existing Dockerfile, Frankfurt); Neon Free PostgreSQL (Frankfurt, direct endpoint, TLS). The cookie, SameSite, Path, Secure and Origin model stays as it is; no `api.` subdomain, no CORS. D27 replaced D26's Cloudflare Pages part; the domain is a Workers Custom Domain on the existing Cloudflare zone (registered through Cloudflare Registrar).
  - Unity production builds are made locally, published as GitHub Release assets and pinned in the repository (tag, SHA-256); a GitHub Actions workflow verifies them and deploys with Wrangler. Unity binaries are never committed.
  - Backend side done in stage 2 (tested; running on the preview and production Render services): the container listens on `${PORT:-8000}`; `GET /api/health/live` without database access; API docs off in production by default (`API_DOCS_ENABLED`); a 10 s Neon connect timeout; at most 2 Argon2 operations at once (`503` + `Retry-After` when busy); the proxy secret (`PROXY_AUTH_SECRET`, header `X-ReflexLab-Proxy-Secret`, required in production) and rate limiting for login and registration keyed by `X-ReflexLab-Client-IP`, trusted only after the secret check ([architecture §6](docs/architecture.md#6-authentication-and-security)).
  - Frontend and edge side done in stage 3 (tested; deployed on the preview Worker, the production Worker not deployed yet):
    - the Worker `frontend/edge/worker.ts` with the proxy `frontend/edge/apiProxy.ts`: fixed upstream `API_ORIGIN` (empty in `wrangler.jsonc`; the deployment workflow supplies it with `wrangler deploy --var`), secret `PROXY_AUTH_SECRET` (a Worker secret, never in a file), both proxy headers set by the proxy, every `Set-Cookie` kept, manual redirects, `no-store`, generic errors;
    - `frontend/wrangler.jsonc`: Static Assets from `dist/`, SPA fallback, `run_worker_first` `/api`, `/api/*` and the three exact Unity `.br` paths, production without workers.dev and Version URLs, a separate preview Worker `reflextest-preview` (own variables, secrets and backend);
    - `public/_headers` (security headers, a hash-based CSP, caching, Unity Brotli), mirrored for Worker responses by `edge/staticHeaders.ts`; `wrangler.jsonc`, the headers, the CSP hash, Unity names and output leaks are checked after every `vite build` by `frontend/deploy/workerConfig.ts`;
    - `VITE_UNITY_BUILD` (`development` default, `production` = `.br` names) in `src/game/unityBuild.ts`;
    - cold-start, `429` and `503` messages, a 60 s login check.
  - Deployment tooling done in stage 4 (tested; used for the preview deployments, the production job not run yet): Wrangler **4.170.0** pinned exactly; the Unity release pin `frontend/unity-release.json` (pins the public GitHub Release `unity-build-v1`, Unity 6000.3.11f1; each later Unity release gets a new tag and updates the pin through the same verified release procedure) and its procedure [docs/unity-release.md](docs/unity-release.md); packaging, verified download and assembly scripts in `frontend/deploy/`; the production job `deploy-production` in `ci.yml` (after all CI jobs on `main`) and the manual `deploy-preview.yml`, each disabled unless the repository variable `ENABLE_PRODUCTION_DEPLOYMENT` / `ENABLE_PREVIEW_DEPLOYMENT` is exactly `true`. `API_ORIGIN` comes from a **variable** and `PROXY_AUTH_SECRET` from a **secret** of the GitHub Environments `production` / `preview`, a **separate** `CLOUDFLARE_API_TOKEN` per GitHub Environment (two distinct tokens, each with Editor on its own existing Worker; the Workers are created first in the dashboard, since Editor cannot create a Worker; never a repository-level or long-lived Admin token), and the account ID from a repository secret; `wrangler.jsonc` keeps `API_ORIGIN` empty. `frontend/package.json` overrides Miniflare's `ws` to 8.23.1 (GHSA-37g9-w4hg-h9qr; local tooling only); drop the override once Miniflare requires `ws` 8.23 or later.
  - Still open: the first production deployment (`ENABLE_PRODUCTION_DEPLOYMENT` after launch approval, then a push to `main`), the custom domain, the production smoke tests and then the preview teardown; migrations at startup (`alembic upgrade head`, proposed; not in the container command), Render measurements. Migrations stay backward-compatible only, with a Neon snapshot first.
  - Preview (D27, approved 2026-12-02): **temporary and fully isolated**. The Worker `reflextest-preview`, a separate Render Free service and a Neon **schema-only root branch** `preview` (Beta in Neon's docs as of 2026-12-02: source schema, no rows, no parent, no shared history; Free: at most 3 root branches and 1 GB per project, compute shared project-wide), each with its own `API_ORIGIN`, `PROXY_AUTH_SECRET`, `JWT_SECRET` and `DATABASE_URL`. **The preview uses its own dedicated Postgres role and password**, created on the `preview` branch: new branches take over the source's roles and passwords, so never reuse production credentials, and never change production's roles or passwords. In the Neon Console, turn off the pre-selected 1-day branch auto-delete. Never let it read production secrets or the production database; never migrate preview data. Lifecycle: create at the preview stage, run the acceptance tests, set up production and smoke-test it, then delete the preview Worker, service and branch and reset `env.preview.vars.API_ORIGIN` to empty. **Never delete a preview resource before its acceptance tests are done and production has passed its initial smoke tests.** Quotas are shared: Neon's 100 CU-hours and 1 GB per project (a branch has no own quota; exhaustion may suspend production), Render's 750 instance hours per workspace, the account's Workers requests ([architecture §11](docs/architecture.md#11-deployment-d26-and-d27-accepted-2026-12-02-implementation-in-m7)).
  - Production starts with an empty database; local data and Docker volumes are never migrated or touched. Free-tier limits (snapshot of 2026-12-02) and open items: [architecture §11](docs/architecture.md#11-deployment-d26-and-d27-accepted-2026-12-02-implementation-in-m7).

## Technology stack (exact versions in the lockfiles)

| Area | Stack |
|---|---|
| Unity | 6.3 LTS `6000.3.11f1`, Built-in RP, Input System 1.19, uGUI/TextMeshPro 2.0, Test Framework 1.6, WebGL target |
| Frontend | React 19.3, react-router 8.5, Vite 8.4, TypeScript 7.0 (native compiler), Vitest 5.1, Testing Library, oxlint 1.96; Node 24 |
| Backend | Python 3.13 (uv 0.11.2), FastAPI 0.165 / Starlette 1.10, Pydantic 2.14, SQLAlchemy 2.1 (sync) + psycopg 3.3, Alembic 1.20, PyJWT 2.15, pwdlib 0.4 (Argon2), pytest 9.2, ruff 0.17 |
| Data and infra | PostgreSQL 17 (Docker Compose locally), GitHub Actions CI on `ubuntu-latest`; planned deployment (D26, D27, M7): Cloudflare Workers + Static Assets, Render Free, Neon Free |

## Repository layout

```text
backend/          FastAPI app (app/), Alembic migrations (alembic/versions 0001–0003), pytest (tests/)
frontend/         React + TypeScript + Vite; src/game/ holds the Unity host, loader, bridge, play state and
                  pending submission; src/auth/ the auth store and RequireAuth; src/api/ the fetch wrapper,
                  endpoints and data-loading hook; src/pages/ dashboard, history, detail, play, auth;
                  src/components/ shared UI; src/shell/ error boundary, page titles, scroll reset;
                  src/theme/ the theme store; src/index.css the design tokens and all styles;
                  Unity build is served from public/unity/Build/ (git-ignored);
                  edge/ the Cloudflare Worker, its API proxy and their tests; wrangler.jsonc its
                  configuration; deploy/ the build checks and deployment scripts; unity-release.json
                  the Unity release pin; public/_headers the static headers
ReflexLabUnity/   Unity project: Assets/_Project/{Scripts/Core, Scripts/Runtime, Scripts/Tests/EditMode,
                  Scenes/Game.unity, Plugins/WebGL}; Assets/TextMesh Pro/ (vendor resources)
infrastructure/   Local Postgres init script
docs/             Architecture, API contract, development plan; screenshots/ for the README
README.md                  Portfolio introduction: features, stack, architecture diagram, local setup
.github/workflows/deploy-preview.yml   Manual preview deployment (disabled by default)
.github/workflows/ci.yml   Backend (ruff, pytest) and frontend (oxlint, tsc, vitest, build) jobs; production deployment (disabled by default)
docker-compose.yml         Local development services (db, api)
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
                                  # (loads the Development Build; VITE_UNITY_BUILD unset)
npm run lint                      # oxlint, warnings fail
npm run typecheck                 # tsc -b (TypeScript 7)
npm test                          # vitest run
npm run build
npm run unity:package -- ../ReflexLabUnity/Builds/ReflexLab --tag unity-build-vN   # check a production build, print its pin
npm run deploy:dry-run           # Wrangler dry run, production Worker (needs a dist/ without the Development Build)
npm run deploy:dry-run:preview   # the same for the preview Worker
```

### Manual play test

`docker compose up -d --build` (the api service runs `alembic upgrade head` first), then `cd frontend && npm run dev`, then open **http://localhost:5173/play**. The first load of the ~87 MB Development Build takes a few seconds, followed by the Unity splash screen (input is ignored until it finishes).

### Local gotchas (Windows)

- Use `127.0.0.1`, not `localhost`, for local Postgres and API URLs. `localhost` resolves to `::1` first, and the IPv4-only port mappings then stall until timeout.
- **After every Unity WebGL build**, `ProjectSettings.asset` gains a stale `preloadedAssets` entry for `InputSystem_Actions`: the Input System adds it for the build, Unity saves it, and the removal happens only in memory. Never commit it; run File › Save Project (or `AssetDatabase.SaveAssets()`) to write back `preloadedAssets: []`.
- **Proxy secret locally:** leave `PROXY_AUTH_SECRET` unset. When it is set, every request except `GET /api/health/live` needs the `X-ReflexLab-Proxy-Secret` header, which the Vite dev proxy does not send.
- **Auth locally:** `JWT_SECRET` is optional in development. Without it the API uses a random per-process secret, so sessions end whenever the API reloads; set it in `.env` to keep them. Production refuses to start without a 32+ character secret and `COOKIE_SECURE=true`.
- **Manual API calls** (curl and the like) must send `Origin: http://localhost:5173` on POST requests, or they get 403.
- Open the app at `http://localhost:5173`. That is the origin the API allows; `127.0.0.1:5173` would fail the Origin check on POSTs.
- **`VITE_UNITY_BUILD=production npm run build` fails locally on purpose** while `public/unity/Build/` holds only the Development Build: the build check refuses output whose Unity files do not match the selected build. Production files come from the pinned GitHub Release (M7.4); never copy them into `public/unity/Build/`.
- **Wrangler dry runs locally:** `npm run deploy:dry-run` fails with "Asset too large" while `dist/` holds the copied Development Build (its `.wasm` is about 74 MiB, above the 25 MiB limit). Dry-run against a production-style output instead, for example `npx wrangler deploy --dry-run --env="" --assets <dir>`. Set `WRANGLER_SEND_METRICS=false`. Never run `wrangler deploy` without `--dry-run`, `wrangler secret put` or `wrangler login` locally: deployments run only from GitHub Actions.
- **Claude Code's internal shell only.** If Vitest reports "failed to find the current suite", the shell inherited a lowercase drive letter (`c:\`) from the VS Code extension host, and Vitest loads itself twice. Run `cd "$(pwd -W)"` first.
  - Real terminals are not affected. Git Bash (login, non-login or interactive) and PowerShell all normalize to `C:\`, even when started in `c:\` (verified 2026-12-01).
- **Unity MCP drops during domain reloads** (after script changes, asset refreshes or entering Play Mode). Wait with `unity status --until-ready`, then retry. MCP refuses APIs that can open dialogs (e.g. `AssetDatabase.DeleteAsset`); use the CLI's `unity command asset delete --confirm true` instead.

## Validation (run all before asking to commit a milestone)

| Suite | Command | Expected (current `main`, after PR #17) |
|---|---|---|
| Backend | `cd backend && uv run ruff check . && uv run ruff format --check . && uv run pytest` | ruff clean, **265 passed** |
| Frontend | `cd frontend && npm run lint && npm run typecheck && npm test && npm run build` | clean, **701 passed** (36 files); the build ends with `[worker-checks] OK` |
| Unity | `unity command test run --mode EditMode ...` (Editor open) | **37 passed** (ReactionTest 32, serializer 5) |
| WebGL | Development Build of `Assets/_Project/Scenes/Game.unity` | succeeds with 0 warnings |
| Git | `git diff --cached --check` after staging | clean |

CI (`.github/workflows/ci.yml`) runs the backend and frontend suites on every push. Unity is not built or tested in CI (D11).

## Git workflow

- **One branch per milestone**, created from an up-to-date `main` (`git switch main && git pull --ff-only`), named `m<N>/<short-name>` (e.g. `m3/reaction-game`). Never commit directly to `main`.
- **Non-milestone documentation work** uses a `docs/<name>` branch (e.g. `docs/project-documentation`), created the same way, and follows the same rules: explicit approval before committing and pushing, and the user reviews and merges the PR manually.
- **Commit and push only when the user explicitly approves**, using the commit message the user specifies (conventional commits).
- Before committing:
  - Stage by explicit paths.
  - Run `git diff --cached --check`.
  - Confirm no secrets, `.env`, generated files, Unity `Library/`/`Temp/`/`Builds/` or WebGL output are staged.
  - Confirm Unity packages and settings changes are intentional.
- After pushing, watch GitHub Actions to completion and fix failures within the milestone's scope.
- **Never open, merge or close pull requests.** The user creates and merges them.
- **Every milestone ends with a review gate:** report, then stop. Never start the next milestone without explicit approval.

## Working agreement

- The user is a senior developer. Don't explain basic concepts unless asked.
- For any significant feature: inspect the existing code, explain the approach, list affected components, implement, run the relevant tests, summarize.
- Do not modify unrelated files. Do not add a dependency without stating why it is needed.
- Stay within the MVP scope in the development plan. Challenge unnecessary complexity.
- Report repository discrepancies (branch, sync state, missing merges) before acting on them; don't assume.

## Hard constraints

- **Zero cost.** Never purchase anything or create billable cloud resources. Any provider account, service, DNS record or other external resource (Cloudflare, Render, Neon, AWS or any other) requires the user's explicit approval first.
  - No payment method on any provider and no plan upgrade without approval (D26).
  - If a free service's pricing or usage policy changes (Cloudflare Workers, Render, Neon, GitHub Releases or Actions), or a deployment would incur a cost, stop and ask.
  - Never switch automatically to a potentially paid alternative. (D16's GHCR rule is superseded by D26, but this principle stays.)
- **Unity packages.** Do not add, remove or modify packages without explicit approval and a dependency audit. Keep `com.unity.ai.assistant` (MCP), `com.unity.pipeline` (CLI) and the whole `com.unity.feature.2d` bundle (D21). Inventory: [architecture.md §3](docs/architecture.md#3-unity-game-reflexlabunity).
- **Unity WebGL settings.** Do not change compression, decompression fallback, file-name hashing, splash screen or other Player/Project Settings without approval. Development Builds for local integration work; production builds (Brotli, saved settings) only for deployment (D26).
- **Never commit** Unity `Library/`, `Temp/`, `Obj/`, `Logs/` or `UserSettings/`. The WebGL `Build/` output (development and production) stays git-ignored; production builds are distributed as GitHub Release assets (D26).
- **Unity is a pure game client.** It never handles auth, tokens, URLs, API calls or persistence. It emits results to React through the bridge.
- No microservices, Kubernetes, NoSQL, external graphics, 3D models or paid assets. Unity visuals are 2D shapes and text only.

## Conventions

- **Python:** 3.13, pinned with uv. Sync SQLAlchemy 2.x (2.0-style API) with psycopg 3. Every schema change goes through an Alembic migration; never `create_all`.
- **API wire format:** camelCase JSON, produced by a Pydantic alias generator. Python code stays snake_case.
- **TypeScript:** strict mode. Plain `fetch` wrapper, no data-fetching or form libraries.
- **C#:** game rules live in plain C# classes with an injected clock (`ReflexLab.Core`, no UnityEngine references). MonoBehaviours stay thin. Browser-only code is guarded with `#if UNITY_WEBGL && !UNITY_EDITOR`.
- **Tests:**
  - Backend: pytest against real Postgres (`reflexlab_test`), each test rolled back. Never SQLite.
  - Frontend: Vitest.
  - Unity: Unity Test Framework, EditMode, with fake clock and random source.
- **Line endings:** LF everywhere, enforced by `.gitattributes`. Windows scripts (`.bat`, `.cmd`, `.ps1`) use CRLF.
- **Whitespace:** `git diff --cached --check` must be clean before every commit. Use `--cached` after staging: plain `git diff --check` does not cover new untracked files. Exactly two `.gitattributes` exceptions exist; all project-owned source files keep full checks:
  - Unity-serialized YAML under `ReflexLabUnity/` (`.meta`, `.unity`, `.asset`, `.prefab`, `.mat`, `.anim`, `.controller`): `whitespace=-blank-at-eol`, because Unity writes empty fields with a trailing space.
  - TextMeshPro vendor resources (`ReflexLabUnity/Assets/TextMesh Pro/**`): `-whitespace linguist-vendored`. They are kept exactly as imported and never edited.

## Unity MCP

The `unity-mcp` tools are available while the Unity Editor is open. Use them for editor inspection, scene and asset work, and console checks. Read the console after any Unity change. The Unity CLI (`unity status`, `unity command ...`, through `com.unity.pipeline`) also drives the open Editor; prefer it for package operations, asset deletion and running tests.
