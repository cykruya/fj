import { invoke } from '@tauri-apps/api/core'
import type { SearchResult, FetchedPage, WebSearchConfig } from './types'

export type {
  SearchResult,
  FetchedPage,
  WebSearchConfig,
  WebSearchPreset,
} from './types'

export async function webSearch(
  query: string,
  count: number | undefined,
  config: WebSearchConfig
): Promise<SearchResult[]> {
  return await invoke('plugin:websearch|web_search', { query, count, config })
}

export async function webFetch(url: string): Promise<FetchedPage> {
  return await invoke('plugin:websearch|web_fetch', { url })
}
