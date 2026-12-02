// Which Unity WebGL build the frontend loads, and its file names (docs/architecture.md, section 4).
//
// The single place that knows the Unity file names. Pure (no import.meta, no DOM), so the Vite
// config's build check and the future deployment workflow (M7.4) can import it too.
//
// - `development` (the default): the local Development Build, which Unity writes uncompressed.
//   `npm run dev` and `npm test` use it; copy the build's Build/ folder to public/unity/Build/.
// - `production`: the Brotli-compressed production build (D26). Selected explicitly at build time
//   with VITE_UNITY_BUILD=production; served with Content-Encoding: br (public/_headers).
//
// Unity names the files after the build's output folder, so production builds are made into a
// folder named `ReflexLab` (architecture section 11).

export type UnityBuildProfile = 'development' | 'production'

/** Minimal typing of the config passed to Unity's createUnityInstance. */
export type UnityConfig = {
  dataUrl: string
  frameworkUrl: string
  codeUrl: string
  streamingAssetsUrl?: string
  companyName?: string
  productName?: string
  productVersion?: string
}

export const UNITY_BUILD_ENV = 'VITE_UNITY_BUILD'
export const UNITY_BUILD_DIR = 'unity/Build'
export const UNITY_BUILD_NAME = 'ReflexLab'

/** VITE_UNITY_BUILD: unset or empty means `development`; anything unknown is an error. */
export function resolveUnityBuildProfile(value: string | undefined): UnityBuildProfile {
  if (value === undefined || value === '') return 'development'
  if (value === 'development' || value === 'production') return value
  throw new Error(`${UNITY_BUILD_ENV} must be "development" or "production" (got "${value}")`)
}

/** The build's file names inside unity/Build. Only production files carry the .br suffix. */
export function unityBuildFiles(profile: UnityBuildProfile) {
  const compressed = profile === 'production' ? '.br' : ''
  return {
    loader: `${UNITY_BUILD_NAME}.loader.js`, // never compressed: the page loads it directly
    data: `${UNITY_BUILD_NAME}.data${compressed}`,
    framework: `${UNITY_BUILD_NAME}.framework.js${compressed}`,
    code: `${UNITY_BUILD_NAME}.wasm${compressed}`,
  }
}

/** The loader URL and createUnityInstance config for a profile. */
export function unityBuildFor(profile: UnityBuildProfile): { loaderUrl: string; config: UnityConfig } {
  const files = unityBuildFiles(profile)
  const url = (file: string) => `/${UNITY_BUILD_DIR}/${file}`
  return {
    loaderUrl: url(files.loader),
    config: {
      dataUrl: url(files.data),
      frameworkUrl: url(files.framework),
      codeUrl: url(files.code),
      streamingAssetsUrl: 'StreamingAssets',
      // Used by Unity for its IndexedDB cache namespace.
      companyName: 'ReflexLab',
      productName: 'ReflexLab',
      productVersion: '0.1.0',
    },
  }
}
