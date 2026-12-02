import { resolveUnityBuildProfile, unityBuildFor, type UnityConfig } from './unityBuild'

export type { UnityConfig } from './unityBuild'

/** Minimal typing of the Unity WebGL loader API (Build/<name>.loader.js). */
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

// Development or production build, fixed at build time (unityBuild.ts; VITE_UNITY_BUILD).
export const unityBuildProfile = resolveUnityBuildProfile(import.meta.env.VITE_UNITY_BUILD)
export const unityBuild: { loaderUrl: string; config: UnityConfig } = unityBuildFor(unityBuildProfile)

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
