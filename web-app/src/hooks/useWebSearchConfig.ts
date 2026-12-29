import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import type {
  WebSearchConfig,
  WebSearchPreset,
} from '@janhq/tauri-plugin-websearch-api'
import presets from '@janhq/tauri-plugin-websearch-api/presets.json'
import { localStorageKey } from '@/constants/localStorage'
import { backendStorage } from '@/lib/backendStorage'
import { getServiceHub } from '@/hooks/useServiceHub'

/** The search site as the settings form edits it. The key is kept apart. */
export type WebSearchSite = Omit<WebSearchConfig, 'api_key'>

/**
 * Ready-made form values. They are only ever copied into the form: nothing
 * remembers which preset was used, and nothing behaves differently for one.
 */
export const WEB_SEARCH_PRESETS = presets as WebSearchPreset[]

export const EMPTY_SITE: WebSearchSite = {
  name: '',
  url: '',
  method: 'GET',
  headers: '',
  body: '',
  format: 'json',
  results: '',
  title: '',
  link: '',
  snippet: '',
  date: '',
}

/** Keyring record of the API key, shared with the `jan` CLI. */
const SECRET_KEY = 'web-search-api-key'

type WebSearchConfigState = {
  webSearchEnabled: boolean
  site: WebSearchSite
  apiKey: string
  setWebSearchEnabled: (value: boolean) => void
  setSite: (values: Partial<WebSearchSite>) => void
  setApiKey: (value: string) => void
  applyPreset: (preset: WebSearchPreset) => void
}

export const isSiteConfigured = (state: { site: WebSearchSite }): boolean =>
  state.site.url.trim() !== ''

/** Whether models are offered the web tools: switched on, with a site to use. */
export const isWebSearchActive = (
  state: Pick<WebSearchConfigState, 'webSearchEnabled' | 'site'>
): boolean => state.webSearchEnabled && isSiteConfigured(state)

export const useWebSearchConfig = create<WebSearchConfigState>()(
  persist(
    (set, get) => ({
      // On, but inert until the user enters a site: none is built in.
      webSearchEnabled: true,
      site: EMPTY_SITE,
      apiKey: '',
      setWebSearchEnabled: (webSearchEnabled) => set({ webSearchEnabled }),
      setSite: (values) => set({ site: { ...get().site, ...values } }),
      setApiKey: (apiKey) => {
        set({ apiKey })
        // Canonical secret store is the OS keyring, not settings.json.
        getServiceHub()
          .core()
          .invoke('set_secret', { key: SECRET_KEY, value: apiKey })
          .catch((err) =>
            console.warn('Failed to persist web search API key to keyring:', err)
          )
      },
      applyPreset: ({ config }) => {
        // A key belongs to the site it was entered for, so it goes too rather
        // than being sent to another one.
        if (get().apiKey) get().setApiKey('')
        set({ site: { ...EMPTY_SITE, ...config } })
      },
    }),
    {
      name: localStorageKey.settingWebSearch,
      storage: createJSONStorage(() => backendStorage),
      skipHydration: true,
      // Never write the API key to plaintext settings.json; it lives in the keyring.
      partialize: ({ webSearchEnabled, site }) => ({ webSearchEnabled, site }),
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<WebSearchConfigState>
        return {
          ...current,
          webSearchEnabled: saved.webSearchEnabled ?? current.webSearchEnabled,
          site: { ...EMPTY_SITE, ...saved.site },
        }
      },
      onRehydrateStorage: () => (state) => {
        if (!state) return
        getServiceHub()
          .core()
          .invoke<string | null>('get_secret', { key: SECRET_KEY })
          .then((value) => {
            if (value) useWebSearchConfig.setState({ apiKey: value })
          })
          .catch(() => {})
      },
    }
  )
)
