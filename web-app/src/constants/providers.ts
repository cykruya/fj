/**
 * Starting values for the Add Provider form. Choosing one fills the form and
 * does nothing else: the user can still edit every field, and the provider it
 * creates is an ordinary custom one that nothing recognises by name.
 */
export type ProviderPreset = {
  name: string
  apiType: ProviderApiType
  baseUrl: string
  /** Shown next to the name. */
  logo: string
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    name: 'OpenAI',
    apiType: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    logo: '/images/model-provider/openai.svg',
  },
  {
    name: 'Azure OpenAI',
    apiType: 'openai',
    baseUrl: 'https://YOUR-RESOURCE-NAME.openai.azure.com/openai/v1',
    logo: '/images/model-provider/azure.svg',
  },
  {
    name: 'Anthropic',
    apiType: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    logo: '/images/model-provider/anthropic.svg',
  },
  {
    name: 'OpenRouter',
    apiType: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    logo: '/images/model-provider/open-router.svg',
  },
  {
    name: 'Mistral',
    apiType: 'openai',
    baseUrl: 'https://api.mistral.ai/v1',
    logo: '/images/model-provider/mistral.svg',
  },
  {
    name: 'Groq',
    apiType: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    logo: '/images/model-provider/groq.svg',
  },
  {
    name: 'xAI',
    apiType: 'openai',
    baseUrl: 'https://api.x.ai/v1',
    logo: '/images/model-provider/xai.svg',
  },
  {
    name: 'Gemini',
    apiType: 'openai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    logo: '/images/model-provider/gemini.svg',
  },
  {
    name: 'MiniMax',
    apiType: 'openai',
    baseUrl: 'https://api.minimax.io/v1',
    logo: '/images/model-provider/minimax.svg',
  },
  {
    name: 'Hugging Face',
    apiType: 'openai',
    baseUrl: 'https://router.huggingface.co/v1',
    logo: '/images/model-provider/huggingface.svg',
  },
  {
    name: 'NVIDIA NIM',
    apiType: 'openai',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    logo: '/images/model-provider/nvidia.svg',
  },
]

/** The provider the Add Provider form creates. There is no other kind. */
export function customProvider(
  name: string,
  baseUrl: string,
  apiKey: string,
  apiType: ProviderApiType
): ProviderObject {
  return {
    provider: name,
    active: true,
    models: [],
    settings: [
      {
        key: 'api-key',
        title: 'API Key',
        description: 'The key sent with every request.',
        controller_type: 'input',
        controller_props: {
          placeholder: 'Insert API Key',
          value: apiKey,
          type: 'password',
          input_actions: ['unobscure', 'copy'],
        },
      },
      baseUrlSetting(baseUrl),
    ],
    api_key: apiKey,
    base_url: baseUrl,
    api_type: apiType,
  }
}

export function baseUrlSetting(baseUrl: string): ProviderSetting {
  return {
    key: 'base-url',
    title: 'Base URL',
    description:
      'The address requests go to, including the version, e.g. `https://api.example.com/v1`.',
    controller_type: 'input',
    controller_props: {
      placeholder: 'https://api.example.com/v1',
      value: baseUrl,
    },
  }
}
