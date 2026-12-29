/**
 * The controller props for settings
 */
type ControllerProps = {
  value?: string | boolean | number
  placeholder?: string
  type?: string
  options?: Array<{ value: number | string; name: string }>
  input_actions?: string[]
  recommended?: string
  min?: number
  max?: number
  step?: number
}

/**
 * The setting item for a provider
 */
type ProviderSetting = {
  key: string
  title: string
  description: string
  controller_type: 'input' | 'checkbox' | 'dropdown' | 'slider' | string
  controller_props: ControllerProps
}

/**
 * A chat-template kwarg the model's embedded jinja template accepts,
 * detected from the GGUF (e.g. `preserve_thinking`).
 */
type TemplateKwarg = {
  name: string
  type: 'boolean' | 'number' | 'string'
  default: boolean | number | string
}

/**
 * The model object structure
 */
type Model = {
  id: string
  model?: string
  name?: string
  displayName?: string
  version?: number | string
  description?: string
  format?: string
  capabilities?: string[]
  /** Chat-template kwargs the model's template accepts (llamacpp only). */
  template_kwargs?: TemplateKwarg[]
  settings?: Record<string, ProviderSetting>
  /** Whether this model is an embedding model (e.g., BERT-based) */
  embedding?: boolean
  /** Whether this model was imported from a user-supplied local file
   *  (path lives outside the provider's managed models directory). */
  imported?: boolean
}

/**
 * The provider object structure
 */
type ProviderApiType = 'openai' | 'anthropic'

type ProviderObject = {
  active: boolean
  provider: string
  api_key?: string
  /** Extra keys used after `api_key` when the API returns 401, 403, or 429. */
  api_key_fallbacks?: string[]
  base_url?: string
  settings: ProviderSetting[]
  models: Model[]
  persist?: boolean
  custom_header?: ProviderCustomHeader[] | null
  /** Wire format of the provider's HTTP API. Missing = 'openai' (default). */
  api_type?: ProviderApiType
  /**
   * Set on a provider that was built in before presets replaced it, until the
   * next start finds whether it has a key; one without is dropped.
   */
  was_builtin?: boolean
  /**
   * What the UI calls the provider when its id is not meant for people, such
   * as the namespaced id of an extension's provider. `getProviderTitle`
   * prefers it.
   */
  display_name?: string
  /**
   * Set when an extension contributed the provider. Such providers live only
   * while the extension runs and are never persisted; the extension owns
   * their key and base URL, so the provider page does not edit them.
   */
  source?: { extensionId: string; extensionName: string }
}

/**
 * The model provider type
 */
type ModelProvider = ProviderObject

type ProviderCustomHeader = {
  header: string
  value: string
}