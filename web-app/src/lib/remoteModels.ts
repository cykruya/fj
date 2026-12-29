import { ModelCapabilities } from '@/types/models'

/** One row of a provider's `/models` answer. */
export type ListedModel = { id: string; capabilities: string[] }

const ANTHROPIC_VERSION_HEADER = 'anthropic-version'
const ANTHROPIC_VERSION = '2023-06-01'
const ANTHROPIC_BROWSER_ACCESS_HEADER =
  'anthropic-dangerous-direct-browser-access'

function setDefaultHeader(
  headers: Record<string, string>,
  name: string,
  value: string
): void {
  const present = Object.keys(headers).some(
    (h) => h.toLowerCase() === name.toLowerCase()
  )
  if (!present) headers[name] = value
}

/**
 * The Anthropic API rejects every request without `anthropic-version`, and any
 * request carrying an `Origin` (the webview is a browser context) without the
 * browser-access opt-in. Adds both unless the caller already set them.
 */
export function ensureAnthropicHeaders(
  provider: { api_type?: string },
  headers: Record<string, string>
): void {
  if (provider.api_type !== 'anthropic') return
  setDefaultHeader(headers, ANTHROPIC_VERSION_HEADER, ANTHROPIC_VERSION)
  setDefaultHeader(headers, ANTHROPIC_BROWSER_ACCESS_HEADER, 'true')
}

const { COMPLETION, TOOLS, VISION } = ModelCapabilities

/**
 * Model families whose abilities are public knowledge, for the many APIs that
 * list nothing but ids. Matched on the model, never on who serves it.
 */
const KNOWN_FAMILIES: [RegExp, string[]][] = [
  [/^(gpt-[5-9]|gpt-4o|gpt-4\.[1-9]|gpt-4-turbo|chatgpt-4o|o[134](-|$))/, [TOOLS, VISION]],
  [/^gpt-(4|3\.5|oss)/, [TOOLS]],
  [/^claude-(instant|2)/, [TOOLS]],
  [/^claude-/, [TOOLS, VISION]],
  [/^gemini-(?!embedding)/, [TOOLS, VISION]],
]

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v) => typeof v === 'string') : []

/** What the row itself says, in any of the shapes APIs in use answer with. */
function reportedCapabilities(row: Record<string, unknown>): string[] {
  const found: string[] = []
  const inputs = strings(
    (row.architecture as Record<string, unknown> | undefined)?.input_modalities
  )
  if (inputs.includes('image')) found.push(VISION)
  if (strings(row.supported_parameters).includes('tools')) found.push(TOOLS)
  if (Array.isArray(row.capabilities)) {
    const listed = strings(row.capabilities)
    if (listed.includes('tools')) found.push(TOOLS)
    if (listed.includes('vision')) found.push(VISION)
  } else if (row.capabilities && typeof row.capabilities === 'object') {
    const flags = row.capabilities as Record<string, unknown>
    if (flags.function_calling === true) found.push(TOOLS)
    if (flags.vision === true) found.push(VISION)
  }
  return found
}

export function capabilitiesOf(
  id: string,
  row: Record<string, unknown> = {}
): string[] {
  // `models/gemini-2.5-pro`, `openai/gpt-4o`: the family is the last part.
  const name = id.toLowerCase().split('/').pop() ?? ''
  const family = KNOWN_FAMILIES.find(([pattern]) => pattern.test(name))?.[1]
  return [
    ...new Set([COMPLETION, ...reportedCapabilities(row), ...(family ?? [])]),
  ]
}

/**
 * Reads a `/models` answer: `{data: [...]}`, `{models: [...]}` or a bare list,
 * of ids or of objects with an `id`. Undefined when it is none of these.
 */
export function parseModelList(body: unknown): ListedModel[] | undefined {
  const object = (body ?? {}) as { data?: unknown; models?: unknown }
  const rows = [object.data, object.models, body].find(Array.isArray) as
    | unknown[]
    | undefined
  return rows?.flatMap((row) => {
    if (typeof row === 'string') {
      return row ? [{ id: row, capabilities: capabilitiesOf(row) }] : []
    }
    const fields = (row ?? {}) as Record<string, unknown>
    const id = fields.id
    return typeof id === 'string' && id
      ? [{ id, capabilities: capabilitiesOf(id, fields) }]
      : []
  })
}
