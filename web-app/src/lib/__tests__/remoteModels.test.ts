import { describe, expect, it } from 'vitest'
import {
  capabilitiesOf,
  ensureAnthropicHeaders,
  parseModelList,
} from '../remoteModels'

describe('parseModelList', () => {
  const both = [
    { id: 'a', capabilities: ['completion'] },
    { id: 'b', capabilities: ['completion'] },
  ]

  it.each([
    ['a data list', { data: [{ id: 'a' }, { id: 'b' }] }],
    ['a models list', { models: [{ id: 'a' }, { id: 'b' }] }],
    ['a bare list', [{ id: 'a' }, { id: 'b' }]],
    ['a list of ids', { models: ['a', 'b'] }],
  ])('reads %s', (_, body) => {
    expect(parseModelList(body)).toEqual(both)
  })

  it('skips rows without an id', () => {
    expect(
      parseModelList({ data: [{ id: 'a' }, {}, null, '', { id: 7 }, 'b'] })
    ).toEqual(both)
  })

  it('tells an empty list from no list at all', () => {
    expect(parseModelList({ data: [] })).toEqual([])
    expect(parseModelList({ error: 'no' })).toBeUndefined()
    expect(parseModelList(null)).toBeUndefined()
  })
})

describe('capabilitiesOf', () => {
  it.each([
    ['OpenRouter', { architecture: { input_modalities: ['text', 'image'] }, supported_parameters: ['tools'] }],
    ['a list', { capabilities: ['tools', 'vision'] }],
    ['Mistral', { capabilities: { function_calling: true, vision: true } }],
  ])('believes what the row reports, as %s does', (_, row) => {
    expect([...capabilitiesOf('some-model', row)].sort()).toEqual([
      'completion',
      'tools',
      'vision',
    ])
  })

  it('takes nothing from a row that says no', () => {
    expect(
      capabilitiesOf('some-model', {
        architecture: { input_modalities: ['text'] },
        supported_parameters: ['temperature'],
        capabilities: { function_calling: false, vision: false },
      })
    ).toEqual(['completion'])
  })

  it.each([
    'gpt-4o-mini',
    'gpt-5',
    'o3-mini',
    'claude-3-5-sonnet-20240620',
    'models/gemini-2.5-pro',
    'openai/gpt-4o',
    'anthropic/Claude-Opus-4',
  ])('knows that %s calls tools and sees images', (id) => {
    expect(capabilitiesOf(id)).toEqual(['completion', 'tools', 'vision'])
  })

  it.each(['gpt-3.5-turbo', 'gpt-4', 'gpt-oss-120b', 'claude-2.1'])(
    'knows that %s calls tools but sees nothing',
    (id) => {
      expect(capabilitiesOf(id)).toEqual(['completion', 'tools'])
    }
  )

  it.each(['llama-3', 'o200k', 'models/gemini-embedding-001', 'not-gpt-4o'])(
    'claims nothing about %s',
    (id) => {
      expect(capabilitiesOf(id)).toEqual(['completion'])
    }
  )
})

describe('ensureAnthropicHeaders', () => {
  it('adds what the Anthropic API insists on', () => {
    const headers = {}
    ensureAnthropicHeaders({ api_type: 'anthropic' }, headers)
    expect(headers).toEqual({
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    })
  })

  it('keeps a header the user set, in any case', () => {
    const headers: Record<string, string> = { 'Anthropic-Version': '2099-01-01' }
    ensureAnthropicHeaders({ api_type: 'anthropic' }, headers)
    expect(headers).toEqual({
      'Anthropic-Version': '2099-01-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    })
  })

  it.each([undefined, 'openai'])('adds nothing for api_type %s', (api_type) => {
    const headers = {}
    ensureAnthropicHeaders({ api_type }, headers)
    expect(headers).toEqual({})
  })
})
