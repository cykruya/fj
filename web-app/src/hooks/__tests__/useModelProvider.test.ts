import { describe, it, expect, beforeEach, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useModelProvider } from '../useModelProvider'

// Mock getServiceHub
vi.mock('@/hooks/useServiceHub', () => ({
  getServiceHub: vi.fn(() => ({
    path: () => ({
      sep: () => '/',
    }),
  })),
}))

// Mock the localStorage key constants
vi.mock('@/constants/localStorage', () => ({
  localStorageKey: {
    modelProvider: 'jan-model-provider',
  },
}))

// Mock localStorage
const localStorageMock = {
  getItem: vi.fn(() => null),
  setItem: vi.fn(),
  removeItem: vi.fn(),
  clear: vi.fn(),
  length: 0,
  key: vi.fn(() => null),
}
Object.defineProperty(window, 'localStorage', {
  value: localStorageMock,
  writable: true,
})

describe('useModelProvider - displayName functionality', () => {
  beforeEach(() => {
    // Reset the mock implementations instead of clearing them
    localStorageMock.getItem.mockReturnValue(null)
    localStorageMock.setItem.mockClear()
    localStorageMock.removeItem.mockClear()
    localStorageMock.clear.mockClear()

    // Reset Zustand store to default state
    act(() => {
      useModelProvider.setState({
        providers: [],
        selectedProvider: 'llamacpp',
        selectedModel: null,
        deletedModels: [],
      })
    })
  })

  it('should handle models without displayName property', () => {
    const { result } = renderHook(() => useModelProvider())

    const provider = {
      provider: 'llamacpp',
      active: true,
      models: [
        {
          id: 'test-model.gguf',
          capabilities: ['completion'],
        },
      ],
      settings: [],
    } as any

    // First add the provider, then update it (since updateProvider only updates existing providers)
    act(() => {
      result.current.addProvider(provider)
    })

    const updatedProvider = result.current.getProviderByName('llamacpp')
    expect(updatedProvider?.models[0].displayName).toBeUndefined()
    expect(updatedProvider?.models[0].id).toBe('test-model.gguf')
  })

  it('should preserve displayName when merging providers in setProviders', () => {
    const { result } = renderHook(() => useModelProvider())

    // First, set up initial state with displayName via direct state manipulation
    // This simulates the scenario where a user has already customized a display name
    act(() => {
      useModelProvider.setState({
        providers: [
          {
            provider: 'llamacpp',
            active: true,
            models: [
              {
                id: 'test-model.gguf',
                displayName: 'My Custom Model',
                capabilities: ['completion'],
              },
            ],
            settings: [],
          },
        ] as any,
        selectedProvider: 'llamacpp',
        selectedModel: null,
        deletedModels: [],
      })
    })

    // Now simulate setProviders with fresh data (like from server refresh)
    const freshProviders = [
      {
        provider: 'llamacpp',
        active: true,
        persist: true,
        models: [
          {
            id: 'test-model.gguf',
            capabilities: ['completion'],
            // Note: no displayName in fresh data
          },
        ],
        settings: [],
      },
    ] as any

    act(() => {
      result.current.setProviders(freshProviders)
    })

    // The displayName should be preserved from existing state
    const provider = result.current.getProviderByName('llamacpp')
    expect(provider?.models[0].displayName).toBe('My Custom Model')
  })

  it('should preserve user-controlled capabilities but always pick up engine-owned ones (vision/audio/embeddings) on refresh', () => {
    const { result } = renderHook(() => useModelProvider())

    act(() => {
      useModelProvider.setState({
        providers: [
          {
            provider: 'llamacpp',
            active: true,
            models: [
              {
                id: 'test-model.gguf',
                capabilities: ['completion'],
                _userConfiguredCapabilities: true,
              },
            ],
            settings: [],
          },
        ] as any,
        selectedProvider: 'llamacpp',
        selectedModel: null,
        deletedModels: [],
      })
    })

    const freshProviders = [
      {
        provider: 'llamacpp',
        active: true,
        persist: true,
        models: [
          {
            id: 'test-model.gguf',
            capabilities: ['completion', 'vision', 'tools'],
          },
        ],
        settings: [],
      },
    ] as any

    act(() => {
      result.current.setProviders(freshProviders)
    })

    const provider = result.current.getProviderByName('llamacpp')
    expect(provider?.models[0].capabilities).toEqual(['completion', 'vision'])
    expect(
      (provider?.models[0] as { _userConfiguredCapabilities?: boolean })
        ._userConfiguredCapabilities
    ).toBe(true)
  })

  it('should provide basic functionality without breaking existing behavior', () => {
    const { result } = renderHook(() => useModelProvider())

    // Test that basic provider operations work
    expect(result.current.providers).toEqual([])
    expect(result.current.selectedProvider).toBe('llamacpp')
    expect(result.current.selectedModel).toBeNull()

    // Test addProvider functionality
    const provider = {
      provider: 'openai',
      active: true,
      models: [],
      settings: [],
    } as any

    act(() => {
      result.current.addProvider(provider)
    })

    expect(result.current.providers).toHaveLength(1)
    expect(result.current.getProviderByName('openai')).toBeDefined()
  })

  it('should handle provider operations with models that have displayName', () => {
    const { result } = renderHook(() => useModelProvider())

    // Test that we can at least get and set providers with displayName models
    const providerWithDisplayName = {
      provider: 'llamacpp',
      active: true,
      models: [
        {
          id: 'test-model.gguf',
          displayName: 'Custom Model Name',
          capabilities: ['completion'],
        },
      ],
      settings: [],
    } as any

    // Set the state directly (simulating what would happen in real usage)
    act(() => {
      useModelProvider.setState({
        providers: [providerWithDisplayName],
        selectedProvider: 'llamacpp',
        selectedModel: null,
        deletedModels: [],
      })
    })

    const provider = result.current.getProviderByName('llamacpp')
    expect(provider?.models[0].displayName).toBe('Custom Model Name')
    expect(provider?.models[0].id).toBe('test-model.gguf')
  })
})

describe('useModelProvider migrations', () => {
  it('migrates flash_attn setting to dropdown with default value', () => {
    const persistApi = (useModelProvider as any).persist
    const migrate = persistApi?.getOptions().migrate as
      | ((state: unknown, version: number) => any)
      | undefined

    expect(migrate).toBeDefined()

    const persistedState = {
      providers: [
        {
          provider: 'llamacpp',
          models: [],
          settings: [
            {
              key: 'flash_attn',
              controller_type: 'toggle',
              controller_props: {
                value: 'ON',
              },
            },
          ],
        },
      ],
      selectedProvider: 'llamacpp',
      selectedModel: null,
      deletedModels: [],
    }

    const migratedState = migrate!(persistedState, 5)
    const flashAttnSetting = migratedState.providers[0].settings.find(
      (setting: any) => setting.key === 'flash_attn'
    )

    expect(flashAttnSetting.controller_type).toBe('dropdown')
    expect(flashAttnSetting.controller_props.value).toBe('auto')
    expect(flashAttnSetting.controller_props.options).toEqual([
      { name: 'Auto', value: 'auto' },
      { name: 'On', value: 'on' },
      { name: 'Off', value: 'off' },
    ])
  })

  it('does not affect other providers during Mistral migration', () => {
    const persistApi = (useModelProvider as any).persist
    const migrate = persistApi?.getOptions().migrate as
      | ((state: unknown, version: number) => any)
      | undefined

    expect(migrate).toBeDefined()

    const persistedState = {
      providers: [
        {
          provider: 'mistral',
          models: [],
          base_url: 'https://api.mistral.ai',
          settings: [],
        },
        {
          provider: 'openai',
          models: [],
          base_url: 'https://api.openai.com/v1',
          settings: [],
        },
      ],
      selectedProvider: 'mistral',
      selectedModel: null,
      deletedModels: [],
    }

    const migratedState = migrate!(persistedState, 8)

    expect(migratedState.providers[0].base_url).toBe('https://api.mistral.ai/v1')
    expect(migratedState.providers[1].base_url).toBe('https://api.openai.com/v1')
  })

  it('backfills api_type on the built-in anthropic provider (v15 → v16)', () => {
    const persistApi = (useModelProvider as any).persist
    const migrate = persistApi?.getOptions().migrate as
      | ((state: unknown, version: number) => any)
      | undefined

    expect(migrate).toBeDefined()

    const persistedState = {
      providers: [
        {
          provider: 'anthropic',
          models: [],
          base_url: 'https://api.anthropic.com/v1',
          settings: [],
        },
        {
          provider: 'openai',
          models: [],
          base_url: 'https://api.openai.com/v1',
          settings: [],
        },
        {
          provider: 'my-anthropic-proxy',
          models: [],
          api_type: 'anthropic',
          base_url: 'https://proxy.example.com/v1',
          settings: [],
        },
      ],
      selectedProvider: 'anthropic',
      selectedModel: null,
      deletedModels: [],
    }

    const migratedState = migrate!(persistedState, 15)
    const [anthropic, openai, customAnthropic] = migratedState.providers

    expect(anthropic.api_type).toBe('anthropic')
    expect(openai.api_type).toBeUndefined()
    // Pre-set api_type must round-trip untouched.
    expect(customAnthropic.api_type).toBe('anthropic')
  })

  describe('online providers are no longer built in (v23 → v24)', () => {
    const migrate = (providers: unknown[], version = 23) =>
      (useModelProvider as any).persist
        .getOptions()
        .migrate({ providers, deletedModels: [] }, version)
        .providers as any[]

    it('drops the engines that are gone and keeps llama.cpp as it is', () => {
      const llamacpp = {
        provider: 'llamacpp',
        models: [{ id: 'm' }],
        settings: [{ key: 'llamacpp_backend' }],
      }
      expect(
        migrate([
          { provider: 'mlx', models: [], settings: [] },
          llamacpp,
          { provider: 'jan', models: [], settings: [] },
        ])
      ).toEqual([llamacpp])
    })

    it('turns a former built-in into a custom provider with its models', () => {
      const [migrated] = migrate([
        {
          provider: 'nvidia',
          active: true,
          base_url: 'https://integrate.api.nvidia.com/v1',
          explore_models_url: 'https://build.nvidia.com/models',
          models: [{ id: 'meta/llama' }],
          settings: [{ key: 'api-key', controller_props: { value: '' } }],
        },
      ])

      expect(migrated).toMatchObject({
        provider: 'nvidia',
        display_name: 'NVIDIA NIM',
        was_builtin: true,
        active: true,
        base_url: 'https://integrate.api.nvidia.com/v1',
        models: [{ id: 'meta/llama' }],
      })
      expect(migrated).not.toHaveProperty('explore_models_url')
      expect(migrated.settings.map((s: any) => s.key)).toEqual([
        'api-key',
        'base-url',
      ])
      expect(migrated.settings[1].controller_props.value).toBe(
        'https://integrate.api.nvidia.com/v1'
      )
    })

    it('keeps one base URL setting, showing the address in use', () => {
      const [migrated] = migrate([
        {
          provider: 'azure',
          base_url: 'https://mine.openai.azure.com/openai/v1',
          models: [],
          settings: [
            { key: 'base-url', controller_props: { value: 'https://old' } },
            { key: 'api-key', controller_props: { value: '' } },
          ],
        },
      ])
      const urls = migrated.settings.filter((s: any) => s.key === 'base-url')
      expect(urls).toHaveLength(1)
      expect(urls[0].controller_props.value).toBe(
        'https://mine.openai.azure.com/openai/v1'
      )
    })

    it('leaves the providers the user made alone', () => {
      const custom = {
        provider: 'my gateway',
        api_type: 'anthropic',
        base_url: 'https://example.com/v1',
        models: [],
        settings: [
          {
            key: 'base-url',
            controller_props: { value: 'https://example.com/v1' },
          },
        ],
      }
      expect(migrate([structuredClone(custom)])).toEqual([custom])
    })

    it('brings an old Anthropic entry all the way to its API format', () => {
      const [migrated] = migrate(
        [
          {
            provider: 'anthropic',
            base_url: 'https://api.anthropic.com/v1',
            models: [],
            settings: [],
          },
        ],
        8
      )
      expect(migrated).toMatchObject({
        api_type: 'anthropic',
        display_name: 'Anthropic',
        was_builtin: true,
      })
    })
  })
})
