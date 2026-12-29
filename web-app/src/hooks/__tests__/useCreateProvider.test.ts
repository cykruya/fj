import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  navigate: vi.fn(),
  error: vi.fn(),
  addProvider: vi.fn(),
  providers: [] as Array<{ provider: string }>,
}))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => h.navigate }))
vi.mock('sonner', () => ({ toast: { error: h.error } }))
vi.mock('@/hooks/useModelProvider', () => ({
  useModelProvider: () => ({
    providers: h.providers,
    addProvider: h.addProvider,
  }),
}))
vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({
    t: (key: string, values?: { name: string }) => `${key} ${values?.name}`,
  }),
}))

import { useCreateProvider } from '../useCreateProvider'

const create = (...args: Parameters<ReturnType<typeof useCreateProvider>>) => {
  const { result } = renderHook(() => useCreateProvider())
  act(() => {
    result.current(...args)
    vi.runAllTimers()
  })
}

describe('useCreateProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    h.providers = [{ provider: 'llamacpp' }]
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('adds exactly what it was given, as a custom provider, and opens it', () => {
    create('Anthropic', 'https://proxy.example/v1', 'k', 'anthropic')

    expect(h.addProvider).toHaveBeenCalledTimes(1)
    const [added] = h.addProvider.mock.calls[0]
    expect(added).toMatchObject({
      provider: 'Anthropic',
      active: true,
      base_url: 'https://proxy.example/v1',
      api_key: 'k',
      api_type: 'anthropic',
      models: [],
    })
    expect(
      added.settings.map((s: ProviderSetting) => [
        s.key,
        s.controller_props.value,
      ])
    ).toEqual([
      ['api-key', 'k'],
      ['base-url', 'https://proxy.example/v1'],
    ])
    expect(h.navigate).toHaveBeenCalledWith({
      to: '/settings/providers/$providerName',
      params: { providerName: 'Anthropic' },
    })
  })

  it('refuses a name that is taken, in any case', () => {
    h.providers = [{ provider: 'OpenAI' }]
    create('openai', 'https://x/v1', '', 'openai')
    expect(h.error).toHaveBeenCalledWith('common:providerAlreadyExists openai')
    expect(h.addProvider).not.toHaveBeenCalled()
    expect(h.navigate).not.toHaveBeenCalled()
  })
})
