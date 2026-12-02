import { describe, expect, it } from 'vitest'

import { resolveUnityBuildProfile, unityBuildFiles, unityBuildFor } from './unityBuild'
import { unityBuild, unityBuildProfile } from './unityLoader'

describe('resolveUnityBuildProfile', () => {
  it('defaults to the development build when VITE_UNITY_BUILD is unset or empty', () => {
    expect(resolveUnityBuildProfile(undefined)).toBe('development')
    expect(resolveUnityBuildProfile('')).toBe('development')
  })

  it('accepts exactly "development" and "production"', () => {
    expect(resolveUnityBuildProfile('development')).toBe('development')
    expect(resolveUnityBuildProfile('production')).toBe('production')
  })

  it.each(['prod', 'Production', ' production', 'true', 'release'])('rejects %j instead of guessing', (value) => {
    expect(() => resolveUnityBuildProfile(value)).toThrow(/VITE_UNITY_BUILD must be "development" or "production"/)
  })
})

describe('unityBuildFor', () => {
  it('loads the uncompressed Development Build in development', () => {
    expect(unityBuildFor('development')).toEqual({
      loaderUrl: '/unity/Build/ReflexLab.loader.js',
      config: expect.objectContaining({
        dataUrl: '/unity/Build/ReflexLab.data',
        frameworkUrl: '/unity/Build/ReflexLab.framework.js',
        codeUrl: '/unity/Build/ReflexLab.wasm',
      }),
    })
  })

  it('loads the Brotli-compressed production build in production; the loader itself is not compressed', () => {
    expect(unityBuildFor('production')).toEqual({
      loaderUrl: '/unity/Build/ReflexLab.loader.js',
      config: expect.objectContaining({
        dataUrl: '/unity/Build/ReflexLab.data.br',
        frameworkUrl: '/unity/Build/ReflexLab.framework.js.br',
        codeUrl: '/unity/Build/ReflexLab.wasm.br',
      }),
    })
  })

  it('keeps the cache namespace and product identity the same for both builds', () => {
    const { config: dev } = unityBuildFor('development')
    const { config: prod } = unityBuildFor('production')
    for (const key of ['companyName', 'productName', 'productVersion', 'streamingAssetsUrl'] as const) {
      expect(prod[key]).toBe(dev[key])
    }
  })

  it('names exactly the four files of a Unity WebGL build', () => {
    expect(Object.values(unityBuildFiles('production'))).toEqual([
      'ReflexLab.loader.js',
      'ReflexLab.data.br',
      'ReflexLab.framework.js.br',
      'ReflexLab.wasm.br',
    ])
  })
})

describe('the app configuration', () => {
  it('uses the development build when VITE_UNITY_BUILD is not set (npm run dev, npm test)', () => {
    expect(unityBuildProfile).toBe('development')
    expect(unityBuild).toEqual(unityBuildFor('development'))
  })
})
