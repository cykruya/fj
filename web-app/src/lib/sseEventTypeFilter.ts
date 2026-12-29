/**
 * W3C-compliant SSE event-type filtering for OpenAI-compatible streams.
 *
 * The Vercel AI SDK's `parseJsonEventStream` destructures only the `data:`
 * field of each SSE event and discards the `event:` type, then validates every
 * payload against the `chat.completion.chunk` schema. Servers that interleave
 * custom named events (e.g. `event: hermes.tool.progress`) therefore trip a
 * fatal "Type validation failed" and the whole stream aborts.
 *
 * Per the SSE spec an event's type defaults to "message"; a client with no
 * handler for other types must ignore them. This filter drops every frame
 * whose event type is not the default before the SDK ever parses it.
 */

const FRAME_SEPARATOR = /\r\n\r\n|\n\n|\r\r/

/** Returns the frame's SSE event type, defaulting to "message". */
function eventTypeOf(frame: string): string {
  let type = 'message'
  for (const line of frame.split(/\r\n|\n|\r/)) {
    if (!line.startsWith('event:')) continue
    let value = line.slice('event:'.length)
    if (value.startsWith(' ')) value = value.slice(1)
    // An empty event field dispatches as "message" per spec.
    type = value === '' ? 'message' : value
  }
  return type
}

const textOf = (parts: unknown): string =>
  Array.isArray(parts)
    ? parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('')
    : ''

/**
 * Some servers (Mistral's reasoning models) stream `delta.content` as a list of
 * typed parts where the schema wants a string. Joins them: text into `content`,
 * thinking into `reasoning_content`. The line ends stay as they are, since the
 * blank line is what separates this frame from the next.
 */
function flattenContentParts(frame: string): string {
  if (!/"content"\s*:\s*\[/.test(frame)) return frame
  return frame.replace(/^data:[ \t]*(\{.*\})[ \t]*$/m, (line, json: string) => {
    try {
      const chunk = JSON.parse(json)
      for (const { delta } of chunk.choices ?? []) {
        if (!Array.isArray(delta?.content)) continue
        const parts = delta.content as { type?: string; thinking?: unknown }[]
        const thinking = parts.map((p) => textOf(p?.thinking)).join('')
        if (thinking) delta.reasoning_content = thinking
        delta.content = textOf(parts)
      }
      return `data: ${JSON.stringify(chunk)}`
    } catch {
      return line
    }
  })
}

/** The frame as the SDK can read it; empty when it is a named event. */
const readable = (frame: string): string =>
  eventTypeOf(frame) === 'message' ? flattenContentParts(frame) : ''

/**
 * Stateful, chunk-boundary-safe filter over the raw SSE text. Feed decoded
 * string chunks to `process()`; call `flush()` once at stream end to emit any
 * trailing frame that never received a terminating blank line.
 */
export class SseEventTypeFilter {
  private buffer = ''

  process(chunk: string): string {
    this.buffer += chunk
    let out = ''
    for (;;) {
      const match = FRAME_SEPARATOR.exec(this.buffer)
      if (!match) break
      const end = match.index + match[0].length
      const frame = this.buffer.slice(0, end)
      this.buffer = this.buffer.slice(end)
      out += readable(frame)
    }
    return out
  }

  flush(): string {
    if (!this.buffer) return ''
    const frame = this.buffer
    this.buffer = ''
    return readable(frame)
  }
}

/** Wraps an SSE byte stream, dropping any non-default (named) event frames. */
export function filterDefaultSseEvents(
  body: ReadableStream<Uint8Array>
): ReadableStream<Uint8Array> {
  const filter = new SseEventTypeFilter()
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  const emit = (text: string, controller: TransformStreamDefaultController<Uint8Array>) => {
    if (text) controller.enqueue(encoder.encode(text))
  }
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        emit(filter.process(decoder.decode(chunk, { stream: true })), controller)
      },
      flush(controller) {
        emit(filter.process(decoder.decode()), controller)
        emit(filter.flush(), controller)
      },
    })
  )
}
