// Build-time variables read by the app (Vite exposes only VITE_*). See src/game/unityBuild.ts.
interface ImportMetaEnv {
  /** `development` (default) or `production`: which Unity build's file names to load. */
  readonly VITE_UNITY_BUILD?: string
}
