import * as React from "react"
import {
  pluginsApi,
  USER_PLUGINS_CHANGED_EVENT,
  type PluginView,
} from "@/lib/plugins-api"
import {
  DESKTOP_SYSTEM_APP,
  extractMatchingExtension,
  extractPluginFileLinks,
  getDefaultViewerPreference,
  getNormalizedFileExtension,
  isLikelyTextFile,
  matchFileViewers,
  resolvePreferredViewer,
  resolvePreferredFileAction,
  setDefaultViewerPreference,
  subscribeDefaultViewerPreference,
  type ExtractedPluginFileLink,
  type FileViewerMatchResult,
  type MatchedFileViewer,
} from "@/lib/file-viewer-matcher"
import { subscribeRemoteNodeSelection } from "@/lib/remote-node-selection"

export {
  DESKTOP_SYSTEM_APP,
  extractMatchingExtension,
  extractPluginFileLinks,
  getDefaultViewerPreference,
  getNormalizedFileExtension,
  isLikelyTextFile,
  matchFileViewers,
  resolvePreferredViewer,
  resolvePreferredFileAction,
  setDefaultViewerPreference,
  type ExtractedPluginFileLink,
  type FileViewerMatchResult,
  type MatchedFileViewer,
}

export function useDefaultViewerPreference(extension: string): string | null {
  return React.useSyncExternalStore(
    subscribeDefaultViewerPreference,
    () => getDefaultViewerPreference(extension),
    () => null,
  )
}

let cachedPlugins: PluginView[] = []
let hasLoadedOnce = false
let inFlightPromise: Promise<PluginView[]> | null = null
const subscribers = new Set<(plugins: PluginView[]) => void>()

function emitSnapshot(next: PluginView[]): void {
  cachedPlugins = next
  hasLoadedOnce = true
  for (const listener of subscribers) {
    listener(next)
  }
}

export async function refreshPluginFileViewers(force = false): Promise<PluginView[]> {
  if (!force && hasLoadedOnce) {
    return cachedPlugins
  }
  if (inFlightPromise) {
    return inFlightPromise
  }
  inFlightPromise = pluginsApi
    .list()
    .then((resp) => {
      const list = Array.isArray(resp.plugins) ? resp.plugins : []
      emitSnapshot(list)
      return list
    })
    .catch(() => cachedPlugins)
    .finally(() => {
      inFlightPromise = null
    })
  return inFlightPromise
}

if (typeof window !== "undefined") {
  window.addEventListener(USER_PLUGINS_CHANGED_EVENT, () => {
    void refreshPluginFileViewers(true)
  })
  subscribeRemoteNodeSelection(() => {
    hasLoadedOnce = false
    emitSnapshot([])
    void refreshPluginFileViewers(true)
  })
}

export function usePluginFileViewers(): {
  plugins: PluginView[]
  loading: boolean
  refresh: () => Promise<PluginView[]>
} {
  const [plugins, setPlugins] = React.useState<PluginView[]>(cachedPlugins)
  const [loading, setLoading] = React.useState(!hasLoadedOnce)

  React.useEffect(() => {
    const listener = (next: PluginView[]) => {
      setPlugins(next)
      setLoading(false)
    }
    subscribers.add(listener)
    if (!hasLoadedOnce) {
      void refreshPluginFileViewers(false).finally(() => setLoading(false))
    } else {
      setPlugins(cachedPlugins)
      setLoading(false)
    }
    return () => {
      subscribers.delete(listener)
    }
  }, [])

  const refresh = React.useCallback(() => refreshPluginFileViewers(true), [])
  return { plugins, loading, refresh }
}
