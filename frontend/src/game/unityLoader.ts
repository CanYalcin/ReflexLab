/** Minimal typing of the Unity WebGL loader API (Build/<name>.loader.js). */
export type UnityConfig = {
  dataUrl: string
  frameworkUrl: string
  codeUrl: string
  streamingAssetsUrl?: string
  companyName?: string
  productName?: string
  productVersion?: string
}

export type UnityInstance = {
  SendMessage(gameObject: string, method: string, value?: string | number): void
  Quit(): Promise<void>
}

type CreateUnityInstance = (
  canvas: HTMLCanvasElement,
  config: UnityConfig,
  onProgress?: (progress: number) => void,
) => Promise<UnityInstance>

declare global {
  interface Window {
    createUnityInstance?: CreateUnityInstance
  }
}

// The build's Build/ folder is copied to public/unity/Build (docs/architecture.md, section 4).
const BUILD_URL = '/unity/Build'
const BUILD_NAME = 'ReflexLab'

export const unityBuild = {
  loaderUrl: `${BUILD_URL}/${BUILD_NAME}.loader.js`,
  config: {
    dataUrl: `${BUILD_URL}/${BUILD_NAME}.data`,
    frameworkUrl: `${BUILD_URL}/${BUILD_NAME}.framework.js`,
    codeUrl: `${BUILD_URL}/${BUILD_NAME}.wasm`,
    streamingAssetsUrl: 'StreamingAssets',
    // Used by Unity for its IndexedDB cache namespace.
    companyName: 'ReflexLab',
    productName: 'ReflexLab',
    productVersion: '0.1.0',
  } satisfies UnityConfig,
}

const scripts = new Map<string, Promise<void>>()

/** Inject a script tag once per URL; concurrent callers share the same promise. */
function loadScriptOnce(src: string): Promise<void> {
  const existing = scripts.get(src)
  if (existing) return existing

  const promise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = src
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => {
      scripts.delete(src)
      script.remove()
      reject(new Error(`Failed to load ${src}`))
    }
    document.body.appendChild(script)
  })
  scripts.set(src, promise)
  return promise
}

/** Load the Unity loader (once) and create an instance on the given canvas. */
export async function createUnity(
  canvas: HTMLCanvasElement,
  onProgress?: (progress: number) => void,
): Promise<UnityInstance> {
  await loadScriptOnce(unityBuild.loaderUrl)
  if (!window.createUnityInstance) {
    throw new Error('Unity loader did not define createUnityInstance')
  }
  return window.createUnityInstance(canvas, unityBuild.config, onProgress)
}
