import { describe, expect, it } from 'vitest'
import { buildReasoningProviderOptions } from '../reasoningProviderOptions'

const modelWith = (settings: Record<string, unknown>, id?: string) =>
  ({ id, settings }) as unknown as Model

const reasoning = (value: string) => ({
  reasoning: { controller_props: { value } },
})
const budget = (value: string) => ({
  thinking_budget_tokens: { controller_props: { value } },
})

const anthropic = { provider: 'my gateway', api_type: 'anthropic' as const }
const openai = { provider: 'my gateway' }

describe('buildReasoningProviderOptions', () => {
  it('returns undefined for the local engine', () => {
    expect(
      buildReasoningProviderOptions(
        { provider: 'llamacpp' },
        modelWith({ ...reasoning('on'), ...budget('high') })
      )
    ).toBeUndefined()
  })

  it('goes by the API format, not by the name', () => {
    const model = modelWith(budget('high'), 'claude-opus-4-8')
    expect(
      buildReasoningProviderOptions({ provider: 'anthropic' }, model)
    ).toEqual({ openaiCompatible: { reasoningEffort: 'high' } })
    expect(
      buildReasoningProviderOptions(
        { provider: 'openai', api_type: 'anthropic' },
        model
      )
    ).toHaveProperty('anthropic')
  })

  describe('anthropic', () => {
    it('maps reasoning off to disabled thinking', () => {
      expect(
        buildReasoningProviderOptions(anthropic, modelWith(reasoning('off')))
      ).toEqual({ anthropic: { thinking: { type: 'disabled' } } })
    })

    it('maps reasoning on to adaptive thinking (no token guess)', () => {
      expect(
        buildReasoningProviderOptions(anthropic, modelWith(reasoning('on')))
      ).toEqual({
        anthropic: { thinking: { type: 'adaptive', display: 'summarized' } },
      })
    })

    it('returns undefined at provider default', () => {
      expect(
        buildReasoningProviderOptions(anthropic, modelWith({}))
      ).toBeUndefined()
    })

    it('sends adaptive thinking with summarized display on 4.7+ models', () => {
      expect(
        buildReasoningProviderOptions(
          anthropic,
          modelWith(reasoning('on'), 'claude-opus-4-8')
        )
      ).toEqual({
        anthropic: { thinking: { type: 'adaptive', display: 'summarized' } },
      })
    })

    it('omits display on 4.6 models (display shipped with 4.7)', () => {
      expect(
        buildReasoningProviderOptions(
          anthropic,
          modelWith(reasoning('on'), 'claude-sonnet-4-6')
        )
      ).toEqual({ anthropic: { thinking: { type: 'adaptive' } } })
    })

    it('uses enabled + budget_tokens on pre-4.6 models (adaptive 400s there)', () => {
      expect(
        buildReasoningProviderOptions(
          anthropic,
          modelWith(reasoning('on'), 'claude-sonnet-4-5')
        )
      ).toEqual({
        anthropic: { thinking: { type: 'enabled', budgetTokens: 8192 } },
      })
      expect(
        buildReasoningProviderOptions(
          anthropic,
          modelWith({ ...budget('high') }, 'claude-haiku-4-5-20251001')
        )
      ).toEqual({
        anthropic: { thinking: { type: 'enabled', budgetTokens: 16384 } },
      })
    })
  })

  describe('OpenAI-compatible', () => {
    it('maps each concrete budget level to a reasoning effort', () => {
      const cases: Array<[string, string]> = [
        ['low', 'low'],
        ['medium', 'medium'],
        ['high', 'high'],
        ['xhigh', 'xhigh'],
      ]
      for (const [level, effort] of cases) {
        expect(
          buildReasoningProviderOptions(openai, modelWith(budget(level)))
        ).toEqual({
          openaiCompatible: { reasoningEffort: effort },
        })
      }
    })

    it('treats unlimited as no explicit effort (model default)', () => {
      expect(
        buildReasoningProviderOptions(openai, modelWith(budget('unlimited')))
      ).toBeUndefined()
    })

    it('returns undefined when no level is chosen (reasoning off has no effort)', () => {
      expect(
        buildReasoningProviderOptions(openai, modelWith(reasoning('off')))
      ).toBeUndefined()
      expect(buildReasoningProviderOptions(openai, modelWith({}))).toBeUndefined()
    })
  })
})
