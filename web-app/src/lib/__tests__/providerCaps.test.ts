import { describe, expect, it } from 'vitest'
import {
  buildsOwnToolImageRequest,
  getMutualExclusionDrops,
  getProviderApiType,
  isModelLevelRejected,
  paramsForProviders,
  resolveProviderCaps,
} from '../providerCaps'

describe('getProviderApiType', () => {
  it('is what the user chose, OpenAI-compatible when they chose nothing', () => {
    expect(getProviderApiType({ api_type: 'anthropic' })).toBe('anthropic')
    expect(getProviderApiType({ api_type: 'openai' })).toBe('openai')
    expect(getProviderApiType({})).toBe('openai')
    expect(getProviderApiType(undefined)).toBe('openai')
  })

  it('does not read anything into a name', () => {
    expect(getProviderApiType('anthropic')).toBe('openai')
  })
})

describe('resolveProviderCaps', () => {
  it('supports every sampler on the local engine', () => {
    const caps = resolveProviderCaps({ provider: 'llamacpp' })
    expect(caps.supported.has('mirostat')).toBe(true)
    expect(caps.maybe.size).toBe(0)
  })

  it('limits an Anthropic-compatible API to what that API has', () => {
    const caps = resolveProviderCaps({
      provider: 'my gateway',
      api_type: 'anthropic',
    })
    expect(caps.supported.has('top_k')).toBe(true)
    expect(caps.supported.has('min_p')).toBe(false)
    expect(caps.maybe.has('min_p')).toBe(false)
  })

  it.each(['OpenAI', 'groq', 'anthropic', 'my gateway'])(
    'offers %s every sampler, without promising any',
    (provider) => {
      const caps = resolveProviderCaps({ provider })
      expect(caps.maybe.has('top_k')).toBe(true)
      expect(caps.maybe.has('min_p')).toBe(true)
      expect(caps.supported.has('top_k')).toBe(false)
      expect(caps.supported.has('core')).toBe(true)
    }
  )
})

describe('isModelLevelRejected', () => {
  it.each(['o1', 'o3-mini', 'gpt-5', 'gpt-5-mini', 'openai/gpt-5', 'GPT-5'])(
    'drops temperature and penalties for %s',
    (model) => {
      expect(isModelLevelRejected('temperature', model)).toBe(true)
      expect(isModelLevelRejected('top_p', model)).toBe(true)
      expect(isModelLevelRejected('presence_penalty', model)).toBe(true)
      expect(isModelLevelRejected('max_output_tokens', model)).toBe(false)
    }
  )

  it('knows which Grok models refuse what', () => {
    expect(isModelLevelRejected('temperature', 'x-ai/grok-3-mini')).toBe(true)
    expect(isModelLevelRejected('temperature', 'grok-4')).toBe(false)
    expect(isModelLevelRejected('frequency_penalty', 'grok-4')).toBe(true)
  })

  it.each(['gpt-4o', 'olmo-2', 'o1x', 'llama-3', 'gpt-5/llama-3'])(
    'drops nothing for %s',
    (model) => {
      expect(isModelLevelRejected('temperature', model)).toBe(false)
      expect(isModelLevelRejected('presence_penalty', model)).toBe(false)
    }
  )
})

describe('getMutualExclusionDrops', () => {
  const both = { temperature: 0.5, top_p: 0.9 }

  it('keeps only temperature where Anthropic takes one of the two', () => {
    expect([...getMutualExclusionDrops(both, 'anthropic')]).toEqual(['top_p'])
    expect(getMutualExclusionDrops({ top_p: 0.9 }, 'anthropic').size).toBe(0)
    expect(getMutualExclusionDrops(both, 'openai').size).toBe(0)
  })
})

describe('buildsOwnToolImageRequest', () => {
  it('is true for the Anthropic format alone', () => {
    expect(buildsOwnToolImageRequest({ api_type: 'anthropic' })).toBe(true)
    expect(buildsOwnToolImageRequest({ api_type: 'openai' })).toBe(false)
    expect(buildsOwnToolImageRequest({})).toBe(false)
  })
})

describe('paramsForProviders', () => {
  it('says which provider supports a sampler and which may ignore it', () => {
    const minP = paramsForProviders([
      { provider: 'llamacpp' },
      { provider: 'my gateway' },
      { provider: 'Anthropic', api_type: 'anthropic' },
    ]).find(({ def }) => def.key === 'min_p')
    expect(minP).toMatchObject({
      supportedBy: ['llamacpp'],
      maybeBy: ['my gateway'],
    })
  })

  it('leaves out a sampler nobody takes', () => {
    const keys = paramsForProviders([
      { provider: 'Anthropic', api_type: 'anthropic' },
    ]).map(({ def }) => def.key)
    expect(keys).toContain('top_k')
    expect(keys).not.toContain('min_p')
  })
})
