import {
  paramsSettings,
  type ParamDef,
  type SamplerCap,
} from '@/lib/predefinedParams'

/**
 * Sampler capabilities. The local engine's are known, and so are those of the
 * Anthropic API. An OpenAI-compatible endpoint can be anything, so it gets a
 * permissive set, and a request it rejects is retried without the samplers
 * (see `createCustomFetch`).
 */

export type CapabilitySupport = 'supported' | 'maybe'

export interface ProviderCaps {
  /** Forwarded as-is; UI control rendered without warning. */
  supported: ReadonlySet<SamplerCap>
  /** Forwarded; UI control marked with "may be ignored by this endpoint". */
  maybe: ReadonlySet<SamplerCap>
}

const CORE_ONLY = new Set<SamplerCap>(['core', 'client_only'])

const set = (...c: SamplerCap[]) =>
  new Set<SamplerCap>([...CORE_ONLY, ...c])

const ANTHROPIC: ProviderCaps = {
  supported: set('top_k'),
  maybe: new Set(),
}

const LLAMACPP: ProviderCaps = {
  supported: set(
    'penalties',
    'top_k',
    'min_p',
    'repetition',
    'mirostat',
    'dry',
    'xtc',
    'dynatemp',
    'typical_p',
    'top_n_sigma',
    'grammar',
    'json_schema',
    'ignore_eos',
    'sampler_order',
    'backend_sampling',
    'thinking_budget'
  ),
  maybe: new Set(),
}

/**
 * The user pointed at an OpenAI-compatible endpoint of unknown shape, so
 * showing all common samplers (marked "may be ignored") is more useful than
 * hiding them.
 */
const OPENAI_COMPATIBLE: ProviderCaps = {
  supported: set(),
  maybe: new Set([
    'penalties',
    'top_k',
    'min_p',
    'repetition',
    'mirostat',
    'dry',
    'xtc',
    'dynatemp',
    'typical_p',
    'top_n_sigma',
    'grammar',
    'json_schema',
    'ignore_eos',
    'sampler_order',
    'backend_sampling',
    'thinking_budget',
  ]),
}

export function resolveProviderCaps(
  provider: Pick<ProviderObject, 'provider' | 'api_type'> | string
): ProviderCaps {
  const id = typeof provider === 'string' ? provider : provider.provider
  if (id === 'llamacpp') return LLAMACPP
  return getProviderApiType(provider) === 'anthropic'
    ? ANTHROPIC
    : OPENAI_COMPATIBLE
}

/** Wire format the provider speaks. Defaults to 'openai' when unset. */
export function getProviderApiType(
  provider: Pick<ProviderObject, 'api_type'> | string | undefined | null
): ProviderApiType {
  return (typeof provider === 'object' && provider?.api_type) || 'openai'
}

/**
 * True when the provider's AI SDK builds its own request shape, so the request
 * fetch cannot decode a tool image sentinel and the SDK must be handed the
 * image as structured tool output. Mirrors the dispatch in
 * `ModelFactory.createModel`.
 */
export function buildsOwnToolImageRequest(
  provider: Pick<ProviderObject, 'api_type'>
): boolean {
  return getProviderApiType(provider) === 'anthropic'
}

/**
 * Sampler keys that some model families reject outright even when the
 * provider's API surface accepts them. Matched on the model: who serves it
 * makes no difference.
 *
 * Sources:
 * - OpenAI reasoning families (o1, o3, o4, gpt-5*) hard-reject
 *   temperature, top_p, frequency_penalty, presence_penalty.
 * - xAI grok-3-mini rejects temperature/top_p; grok-3 and grok-4 reject
 *   penalties.
 */
const REASONING_MODEL_RE = /^(o[1-9](-|$)|gpt-?[5-9])/i
const GROK_NO_TEMP_RE = /^grok-3-mini/i
const GROK_NO_PENALTY_RE = /^grok-[3-9]/i

/**
 * Sampler keys some model families reject even when the provider's API
 * accepts them generally. Operates on param key (not capability) because
 * reasoning models reject `temperature`/`top_p` but still accept
 * `max_output_tokens` and `stream` — all four share capability='core'.
 */
/**
 * Cross-param conflicts the provider rejects (vs single-param rejections).
 * Returns the set of keys to drop from `parameters` to satisfy the rule.
 * Currently:
 *   - Anthropic forbids sending `temperature` and `top_p` together. We keep
 *     `temperature` (the more commonly tuned of the two) and drop `top_p`.
 */
export function getMutualExclusionDrops(
  parameters: Record<string, unknown>,
  apiType: ProviderApiType
): Set<string> {
  const drops = new Set<string>()
  if (apiType === 'anthropic') {
    if ('temperature' in parameters && 'top_p' in parameters) {
      drops.add('top_p')
    }
  }
  return drops
}

export function isModelLevelRejected(
  paramKey: string,
  modelId: string
): boolean {
  // `openai/gpt-5` names the same model as `gpt-5`.
  const model = modelId.split('/').pop() ?? modelId
  const isTemperature = paramKey === 'temperature' || paramKey === 'top_p'
  const isPenalty =
    paramKey === 'frequency_penalty' || paramKey === 'presence_penalty'
  return (
    (REASONING_MODEL_RE.test(model) && (isTemperature || isPenalty)) ||
    (GROK_NO_TEMP_RE.test(model) && isTemperature) ||
    (GROK_NO_PENALTY_RE.test(model) && isPenalty)
  )
}

export interface ParamSupportEntry {
  def: ParamDef
  /** Providers (by ID) that fully support this param. */
  supportedBy: string[]
  /** Providers (by ID) that may silently ignore it. */
  maybeBy: string[]
}

/**
 * Union of params across the given providers. Each entry records which
 * providers support vs. may-ignore the param so the UI can render a tooltip.
 * A param is included iff at least one provider lists it as supported or maybe.
 */
export function paramsForProviders(
  providers: Array<Pick<ProviderObject, 'provider' | 'api_type'>>
): ParamSupportEntry[] {
  const entries: ParamSupportEntry[] = []
  for (const def of Object.values(paramsSettings)) {
    if (def.capability === 'client_only') {
      entries.push({ def, supportedBy: providers.map((p) => p.provider), maybeBy: [] })
      continue
    }
    const supportedBy: string[] = []
    const maybeBy: string[] = []
    for (const p of providers) {
      const caps = resolveProviderCaps(p)
      if (caps.supported.has(def.capability)) supportedBy.push(p.provider)
      else if (caps.maybe.has(def.capability)) maybeBy.push(p.provider)
    }
    if (supportedBy.length + maybeBy.length === 0) continue
    entries.push({ def, supportedBy, maybeBy })
  }
  return entries
}
