# Unity production build: release and pinning procedure

How the Unity WebGL production build of **ReflexLab** (the codebase behind the public product **ReflexTest**) gets from the Unity Editor to the Cloudflare Worker, without Unity binaries ever entering Git history (D26, D27; [architecture §11](architecture.md#11-deployment-d26-and-d27-accepted-2026-12-02-implementation-in-m7)).

**Status (M7.4):** the tooling below is implemented and tested. No production build has been released yet: `frontend/unity-release.json` is deliberately `"status": "unconfigured"`, so every deployment stops at its preflight until a release is pinned.

## Overview

```text
Unity Editor ──build──► ReflexLabUnity/Builds/ReflexLab/Build/   (git-ignored, local)
                         ReflexLab.loader.js  ReflexLab.data.br  ReflexLab.framework.js.br  ReflexLab.wasm.br
     │  npm run unity:package -- <folder> --tag unity-build-vN --write unity-release.json
     ▼
GitHub Release unity-build-vN (public assets: the four files)    frontend/unity-release.json (committed pin:
     │                                                            tag + size + SHA-256 of each file)
     ▼  GitHub Actions: deploy/assemble-unity-release.ts downloads the four assets, verifies size and
        SHA-256 against the pin, copies them into frontend/dist/unity/Build/, then Wrangler deploys
```

## 1. When a new production build is needed

- Before the first preview deployment (there is none yet).
- After any change to the Unity project that should reach players: game code, scenes, UI, Player settings that are approved to change.
- Not for frontend-only, backend-only or Worker-only changes: those redeploy with the same pinned release.

Each new build gets a new release tag; a published release is never edited or replaced.

## 2. Unity settings that must stay unchanged

Build `Assets/_Project/Scenes/Game.unity` for WebGL as a **production (non-development) build with the saved project settings** (D26). Do not change, for this or any build, without approval:

- Compression format: **Brotli**; decompression fallback: **off**.
- File-name hashing: **off** (`webGLNameFilesAsHashes: 0`): the names must stay `ReflexLab.*`.
- Splash screen: **on** (D26); Code Optimization: **BuildTimes**.
- Development Build: **off**.
- Packages and any other Player or Project setting (CLAUDE.md, hard constraints).

After the build, run **File › Save Project** so `ProjectSettings.asset` gets back `preloadedAssets: []` (the Input System's build-time entry; never commit it).

## 3. Output folder

Build into **`ReflexLabUnity/Builds/ReflexLab`**. Unity names the files after the output folder, so this name produces exactly:

| File | Content | Served with |
|---|---|---|
| `ReflexLab.loader.js` | Unity's loader, uncompressed | `Cache-Control: public, max-age=0, must-revalidate` |
| `ReflexLab.framework.js.br` | Framework, Brotli | `Content-Encoding: br`, `application/javascript` |
| `ReflexLab.wasm.br` | WebAssembly, Brotli | `Content-Encoding: br`, `application/wasm` |
| `ReflexLab.data.br` | Game data, Brotli | `Content-Encoding: br`, `application/octet-stream` |

`Builds/` is git-ignored. Never copy production files into `frontend/public/unity/Build/` (that folder holds the local Development Build).

## 4. Check the four files and compute the pin

From `frontend/`:

```bash
npm run unity:package -- ../ReflexLabUnity/Builds/ReflexLab --tag unity-build-v1 --unity-version 6000.3.11f1
```

`deploy/package-unity-release.ts` (read-only on the build):

- accepts the `ReflexLab` output folder or its `Build/` folder;
- requires **exactly** the four files above: a missing file, any other file (for example a Development Build's `ReflexLab.wasm`, or files named after another folder) fails;
- rejects an empty file and any file above **25 MiB** (26,214,400 bytes), the per-file limit of Workers Static Assets (Wrangler: "assets with sizes of up to 25 MiB");
- prints each file's exact size and **SHA-256** (Node's `crypto`), then the pin as JSON.

Add `--write unity-release.json` to write the pin file directly. The script never uploads, never runs Git and never modifies the build.

## 5. Create the GitHub Release (manual)

1. Open <https://github.com/CanYalcin/ReflexLab/releases> › **Draft a new release**.
2. **Tag:** `unity-build-v1` (then `unity-build-v2`, …), created on the commit that holds the Unity project state, normally `main`. Title, for example: `Unity production build v1 (6000.3.11f1)`.
3. **Assets:** upload exactly the four files from `ReflexLabUnity/Builds/ReflexLab/Build/`, unrenamed.
4. Publish as a normal release (not a draft or pre-release; the download must be public). If the repository offers **immutable releases**, enable it, so a published release's assets cannot be replaced.
5. Release assets are public, like the game files on the site. They contain no secrets.

## 6. Pin the release in the repository

Commit `frontend/unity-release.json` (the output of step 4) on a branch and merge it through a pull request:

```json
{
  "schemaVersion": 1,
  "status": "pinned",
  "repository": "CanYalcin/ReflexLab",
  "tag": "unity-build-v1",
  "unityVersion": "6000.3.11f1",
  "assets": [
    { "name": "ReflexLab.loader.js", "size": 26982, "sha256": "<64 hex digits>" },
    { "name": "ReflexLab.data.br", "size": 2279741, "sha256": "<64 hex digits>" },
    { "name": "ReflexLab.framework.js.br", "size": 71407, "sha256": "<64 hex digits>" },
    { "name": "ReflexLab.wasm.br", "size": 6867785, "sha256": "<64 hex digits>" }
  ]
}
```

(Sizes illustrative, from the M7 preflight build.) Schema, checked by `deploy/unityRelease.ts`:

| Key | Rule |
|---|---|
| `schemaVersion` | `1` |
| `status` | `"unconfigured"` (with `"tag": null`, `"assets": []`) or `"pinned"` |
| `repository` | `"CanYalcin/ReflexLab"` only |
| `tag` | `unity-build-v<N>`, N ≥ 1 |
| `unityVersion` | optional, informational |
| `assets` | exactly the four files, once each; `size` a positive integer ≤ 25 MiB; `sha256` 64 lowercase hex digits; no other keys |

The unconfigured state is explicit: no tag or checksum is ever invented, and a deployment with an unconfigured pin fails at its preflight with that reason.

## 7. How CI uses the pin

In both deployment workflows (production in `.github/workflows/ci.yml`, preview in `.github/workflows/deploy-preview.yml`):

1. `deploy/deploy-preflight.ts` fails if the pin is unconfigured or invalid.
2. `npm run build` with `VITE_UNITY_BUILD=production` (the app loads the `.br` names).
3. `deploy/assemble-unity-release.ts` downloads the four assets from `https://github.com/CanYalcin/ReflexLab/releases/download/<tag>/<file>` (public; no token, so no credential can leak), into a temporary folder:
   - an announced size different from the pin fails;
   - the download stops as soon as more bytes arrive than pinned;
   - the received size and SHA-256 must match the pin;
   - only when all four verified are they copied into `frontend/dist/unity/Build/`; the temporary folder is always removed;
   - it refuses an output without `index.html`, inside `public/`, or already holding other Unity files.
4. `deploy/verify-deploy-output.ts` re-checks `wrangler.jsonc`, `_headers`, the CSP hash, leaks, the production file names and each assembled file's size and SHA-256 against the pin.
5. Wrangler deploys.

## 8. Later Unity updates

Build again into `Builds/ReflexLab`, run step 4 with the next tag (`unity-build-v2`), publish that release, and commit the new pin. Git history only ever gains a ~1 KB JSON change; the binaries live in the releases. Old releases stay available for rollback: pinning an older tag again redeploys that build.
