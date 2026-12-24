import * as React from "react"
import { pluginsApi, type PluginWidgetPetStateView } from "@/lib/plugins-api"

const MAX_PET_ASSET_BYTES = 2 * 1024 * 1024

async function decodeImageUrl(url: string): Promise<void> {
  const image = new Image()
  image.src = url
  if (typeof image.decode === "function") {
    await image.decode()
    return
  }
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve()
    image.onerror = () => reject(new Error("pet_asset_decode_failed"))
  })
}

export async function createStaticFrameUrl(blob: Blob): Promise<string | null> {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return null
  let bitmap: ImageBitmap | null = null
  try {
    bitmap = await createImageBitmap(blob)
    const canvas = document.createElement("canvas")
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext("2d")
    if (!context) return null
    context.drawImage(bitmap, 0, 0)
    const staticBlob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, "image/webp", 0.94)
    })
    return staticBlob ? URL.createObjectURL(staticBlob) : null
  } catch {
    return null
  } finally {
    bitmap?.close()
  }
}

export function usePluginPetAsset(input: {
  pluginId: string
  states: Record<string, PluginWidgetPetStateView>
  state: string
  enabled: boolean
  reducedMotion: boolean
  freezeStatic?: boolean
}): { src: string | null; failed: boolean } {
  const { pluginId, states, state, enabled, reducedMotion, freezeStatic = false } = input
  const staticMode = reducedMotion || freezeStatic
  const statesRef = React.useRef(states)
  React.useLayoutEffect(() => {
    statesRef.current = states
  })

  const objectUrlsRef = React.useRef(new Set<string>())
  const cacheRef = React.useRef(new Map<string, string>())
  const pendingRef = React.useRef(new Map<string, Promise<string | null>>())
  const warnedStatesRef = React.useRef(new Set<string>())
  const abortRef = React.useRef<AbortController | null>(null)
  const mountedRef = React.useRef(true)

  const [src, setSrc] = React.useState<string | null>(null)
  const [failed, setFailed] = React.useState(false)

  const loadAsset = React.useCallback(
    async (stateName: string): Promise<string | null> => {
      const stateDef = statesRef.current[stateName]
      if (!stateDef?.asset) return null
      const mode = staticMode ? "static" : "animated"
      const cacheKey = `${stateName}:${mode}`
      const cached = cacheRef.current.get(cacheKey)
      if (cached) return cached

      const pending = pendingRef.current.get(cacheKey)
      if (pending) return pending

      const task = (async () => {
        abortRef.current ??= new AbortController()
        const blob = await pluginsApi.getAssetBlob(pluginId, stateDef.asset, abortRef.current.signal)
        if (blob.size <= 0 || blob.size > MAX_PET_ASSET_BYTES) {
          throw new Error("pet_asset_size_invalid")
        }

        let url = URL.createObjectURL(blob)
        if (staticMode) {
          const staticUrl = await createStaticFrameUrl(blob)
          if (staticUrl) {
            URL.revokeObjectURL(url)
            url = staticUrl
          }
        }
        if (!mountedRef.current) {
          URL.revokeObjectURL(url)
          return null
        }
        await decodeImageUrl(url)
        objectUrlsRef.current.add(url)
        cacheRef.current.set(cacheKey, url)
        return url
      })()

      pendingRef.current.set(cacheKey, task)
      try {
        return await task
      } finally {
        pendingRef.current.delete(cacheKey)
      }
    },
    [pluginId, staticMode]
  )

  React.useEffect(() => {
    mountedRef.current = true
    const urls = objectUrlsRef.current
    const cache = cacheRef.current
    const pending = pendingRef.current
    return () => {
      mountedRef.current = false
      abortRef.current?.abort()
      abortRef.current = null
      for (const url of urls) URL.revokeObjectURL(url)
      urls.clear()
      cache.clear()
      pending.clear()
    }
  }, [])

  React.useEffect(() => {
    if (!enabled) {
      setSrc(null)
      setFailed(false)
      return
    }
    let active = true
    setFailed(false)

    void (async () => {
      let nextUrl: string | null = null
      try {
        nextUrl = await loadAsset(state)
      } catch (error) {
        if (!warnedStatesRef.current.has(`${state}:${staticMode ? "static" : "animated"}`)) {
          warnedStatesRef.current.add(`${state}:${staticMode ? "static" : "animated"}`)
          console.warn("[cowgirl-pet] state asset unavailable", error)
        }
      }

      if (!nextUrl && state !== "idle") {
        try {
          nextUrl = await loadAsset("idle")
        } catch {
          // 单态与 idle 都失败时进入内联徽章降级，不显示浏览器破图。
        }
      }
      if (!active) return
      setSrc(nextUrl)
      setFailed(!nextUrl)
    })()

    return () => {
      active = false
    }
  }, [enabled, loadAsset, staticMode, state])

  return { src, failed }
}
