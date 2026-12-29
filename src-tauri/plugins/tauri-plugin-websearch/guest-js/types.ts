export interface SearchResult {
  title: string
  url: string
  snippet: string
  published_at?: string
}

export interface FetchedPage {
  url: string
  title: string
  content: string
  truncated: boolean
}

/** The search site: where the query goes and how its answer is read. */
export interface WebSearchConfig {
  name: string
  url: string
  method: 'GET' | 'POST'
  /** One `Name: value` per line. */
  headers: string
  body: string
  format: 'json' | 'xml' | 'html'
  results: string
  title: string
  link: string
  snippet: string
  date: string
  api_key?: string
}

/** One entry of `presets.json`: values to fill the form with. */
export interface WebSearchPreset {
  id: string
  label: string
  /** Fields the user still has to complete. */
  todo?: string[]
  config: WebSearchConfig
}
