/**
 * Remote providers through the real AI SDK: what goes over the wire for each
 * API format, and what is recovered from the answers. Only `fetch` is faked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  convertToModelMessages,
  jsonSchema,
  readUIMessageStream,
  streamText,
  tool,
  type LanguageModel,
  type ModelMessage,
  type UIMessage,
} from 'ai'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('@/lib/platform/utils', () => ({ isPlatformTauri: () => false }))

import { ModelFactory } from '../model-factory'
import { buildReasoningProviderOptions } from '../reasoningProviderOptions'

const BASE = 'https://api.example.com/v1'

const provider = (overrides: Partial<ProviderObject> = {}): ProviderObject => ({
  provider: 'my gateway',
  active: true,
  api_key: 'k-1',
  base_url: BASE,
  settings: [],
  models: [],
  ...overrides,
})

const fetchMock = vi.fn<typeof fetch>()

const request = (i: number) => {
  const [url, init] = fetchMock.mock.calls[i]
  return {
    url: String(url),
    headers: new Headers(init?.headers),
    body: JSON.parse(init?.body as string),
  }
}

const sse = (chunks: unknown[]) =>
  new Response(
    [...chunks.map((c) => JSON.stringify(c)), '[DONE]']
      .map((data) => `data: ${data}\n\n`)
      .join(''),
    { headers: { 'content-type': 'text/event-stream' } }
  )

const openAIDelta = (delta: unknown, finish_reason: string | null = null) => ({
  id: 'c',
  created: 1,
  model: 'm',
  object: 'chat.completion.chunk',
  choices: [{ index: 0, delta, finish_reason }],
})

const openAIAnswer = (text = 'hi') =>
  sse([openAIDelta({ content: text }), openAIDelta({}, 'stop')])

const refusal = (status: number, message: string) =>
  new Response(JSON.stringify({ error: { message } }), {
    status,
    headers: { 'content-type': 'application/json' },
  })

const ask = (
  model: LanguageModel,
  options: Partial<Parameters<typeof streamText>[0]> = {}
) =>
  streamText({
    model,
    messages: [{ role: 'user', content: 'hello' }],
    maxRetries: 0,
    onError: () => {},
    ...options,
  } as Parameters<typeof streamText>[0])

beforeEach(() => {
  fetchMock.mockReset()
  fetchMock.mockImplementation(async () => openAIAnswer())
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('dispatch', () => {
  it.each(['OpenAI', 'Hugging Face', 'gemini', 'mistral', 'anthropic'])(
    'sends chat completions for %s, which names no API format',
    async (name) => {
      const model = await ModelFactory.createModel(
        'm',
        provider({ provider: name })
      )
      expect(await ask(model).text).toBe('hi')

      const sent = request(0)
      expect(sent.url).toBe(`${BASE}/chat/completions`)
      expect(sent.headers.get('authorization')).toBe('Bearer k-1')
      expect(sent.headers.has('anthropic-version')).toBe(false)
    }
  )

  it.each(['Anthropic', 'OpenAI'])(
    'sends Anthropic messages for %s when that is its API format',
    async (name) => {
      const model = await ModelFactory.createModel(
        'm',
        provider({ provider: name, api_type: 'anthropic' })
      )
      await ask(model).consumeStream()

      const sent = request(0)
      expect(sent.url).toBe(`${BASE}/messages`)
      expect(sent.headers.get('x-api-key')).toBe('k-1')
      expect(sent.headers.get('anthropic-version')).toBe('2023-06-01')
    }
  )

  it.each([undefined, 'anthropic'] as const)(
    'refuses a provider without an address (api_type %s)',
    async (api_type) => {
      await expect(
        ModelFactory.createModel('m', provider({ base_url: '', api_type }))
      ).rejects.toThrow('No base URL configured for my gateway')
      expect(fetchMock).not.toHaveBeenCalled()
    }
  )

  it.each([undefined, 'anthropic'] as const)(
    'sends the custom headers (api_type %s)',
    async (api_type) => {
      const model = await ModelFactory.createModel(
        'm',
        provider({ api_type, custom_header: [{ header: 'X-Org', value: 'o' }] })
      )
      await ask(model).consumeStream()
      expect(request(0).headers.get('x-org')).toBe('o')
    }
  )

  it.each([
    [undefined, 'authorization', 'Bearer '],
    ['anthropic', 'x-api-key', ''],
  ] as const)(
    'moves to the next key when one is refused (api_type %s)',
    async (api_type, header, prefix) => {
      fetchMock.mockResolvedValueOnce(refusal(429, 'slow down'))
      const model = await ModelFactory.createModel(
        'm',
        provider({ api_type, api_key_fallbacks: ['k-2'] })
      )
      await ask(model).consumeStream()
      expect(request(0).headers.get(header)).toBe(`${prefix}k-1`)
      expect(request(1).headers.get(header)).toBe(`${prefix}k-2`)
    }
  )
})

describe('reasoning', () => {
  const history: ModelMessage[] = [
    { role: 'user', content: 'a' },
    {
      role: 'assistant',
      content: [
        { type: 'reasoning', text: 'thinking' },
        { type: 'text', text: 'b' },
      ],
    },
    { role: 'user', content: 'c' },
  ]

  it('resends without past reasoning when the API refuses the field', async () => {
    fetchMock.mockResolvedValueOnce(
      refusal(
        400,
        "'messages.1' : for 'role:assistant' the following must be satisfied[('messages.1' : property 'reasoning_content' is unsupported)]"
      )
    )
    const model = await ModelFactory.createModel('m', provider(), {
      temperature: 0.5,
    })
    expect(await ask(model, { messages: history }).text).toBe('hi')

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(request(0).body.messages[1].reasoning_content).toBe('thinking')
    expect(request(1).body.messages[1]).toEqual({
      role: 'assistant',
      content: 'b',
    })
    // Only the reasoning goes; the user's parameters stay.
    expect(request(1).body.temperature).toBe(0.5)
  })

  it('does not resend on an unrelated refusal', async () => {
    fetchMock.mockResolvedValueOnce(refusal(400, 'model not found'))
    const model = await ModelFactory.createModel('m', provider())
    await expect(ask(model, { messages: history }).text).rejects.toThrow()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each(['OpenAI', 'Hugging Face', 'acme.ai'])(
    'sends the chosen effort to %s',
    async (name) => {
      const target = provider({ provider: name })
      const model = await ModelFactory.createModel('m', target)
      await ask(model, {
        providerOptions: buildReasoningProviderOptions(target, {
          id: 'm',
          settings: {
            thinking_budget_tokens: { controller_props: { value: 'high' } },
          },
        } as unknown as Model),
      }).consumeStream()
      expect(request(0).body.reasoning_effort).toBe('high')
    }
  )

  it('reads an answer whose content comes as a list of parts', async () => {
    fetchMock.mockResolvedValueOnce(
      sse([
        openAIDelta({
          content: [
            { type: 'thinking', thinking: [{ type: 'text', text: 'hmm' }] },
          ],
        }),
        openAIDelta({ content: [{ type: 'text', text: 'yes' }] }),
        openAIDelta({}, 'stop'),
      ])
    )
    const result = ask(await ModelFactory.createModel('m', provider()))
    expect(await result.text).toBe('yes')
    expect(await result.reasoningText).toBe('hmm')
  })
})

describe('Gemini thought signatures', () => {
  const tools = {
    look: tool({ inputSchema: jsonSchema({ type: 'object', properties: {} }) }),
  }

  // Gemini 3 answers 400 to a resent tool call that lacks its signature.
  it.each(['Gemini', 'my gateway', 'google', 'acme.ai'])(
    'returns the signature with the tool call it came with (%s)',
    async (name) => {
      fetchMock.mockResolvedValueOnce(
        sse([
          openAIDelta({
            tool_calls: [
              {
                index: 0,
                id: 'call-1',
                type: 'function',
                function: { name: 'look', arguments: '{}' },
                extra_content: { google: { thought_signature: 'sig-1' } },
              },
            ],
          }),
          openAIDelta({}, 'tool_calls'),
        ])
      )
      const model = await ModelFactory.createModel(
        'models/gemini-3-pro-preview',
        provider({ provider: name })
      )

      // The way a thread stores the turn: as a UI message.
      let answer: UIMessage | undefined
      for await (const message of readUIMessageStream({
        stream: ask(model, { tools }).toUIMessageStream(),
      })) {
        answer = message
      }
      const parts = answer!.parts.map((part) =>
        part.type === 'tool-look'
          ? { ...part, state: 'output-available', output: 'seen' }
          : part
      )
      const messages = await convertToModelMessages([
        { role: 'user', parts: [{ type: 'text', text: 'hello' }] },
        { role: 'assistant', parts: parts as UIMessage['parts'] },
      ])
      await ask(model, { messages, tools }).consumeStream()

      expect(request(1).body.messages[1].tool_calls[0]).toMatchObject({
        id: 'call-1',
        extra_content: { google: { thought_signature: 'sig-1' } },
      })
    }
  )

  it('adds nothing to a tool call that came without one', async () => {
    const model = await ModelFactory.createModel('m', provider())
    await ask(model, {
      messages: [
        { role: 'user', content: 'a' },
        {
          role: 'assistant',
          content: [
            { type: 'tool-call', toolCallId: 'c', toolName: 'look', input: {} },
          ],
        },
        {
          role: 'tool',
          content: [
            {
              type: 'tool-result',
              toolCallId: 'c',
              toolName: 'look',
              output: { type: 'text', value: 'seen' },
            },
          ],
        },
      ],
      tools,
    }).consumeStream()
    expect(request(0).body.messages[1].tool_calls[0]).not.toHaveProperty(
      'extra_content'
    )
  })
})
