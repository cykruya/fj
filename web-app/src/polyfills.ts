/**
 * What the WebView2 96 in the installer lacks and the app or a package uses.
 * A chunk of its own that main.tsx imports first (see vite.config.ts), so it
 * runs before any module that needs it.
 */
import 'core-js/stable'

if (!('timeout' in AbortSignal)) {
  Object.assign(AbortSignal, {
    timeout(ms: number) {
      const controller = new AbortController()
      setTimeout(
        () =>
          abort(controller, new DOMException('signal timed out', 'TimeoutError')),
        ms
      )
      return controller.signal
    },
  })
}

if (!('any' in AbortSignal)) {
  Object.assign(AbortSignal, {
    any(signals: Iterable<AbortSignal>) {
      const controller = new AbortController()
      for (const signal of signals) {
        const follow = () => abort(controller, signal.reason)
        if (signal.aborted) {
          follow()
          break
        }
        signal.addEventListener('abort', follow, {
          once: true,
          signal: controller.signal,
        })
      }
      return controller.signal
    },
  })
}

/** `abort(reason)` and `signal.reason` are from Chromium 98. */
function abort(controller: AbortController, reason: unknown) {
  controller.abort(reason)
  if (controller.signal.reason === undefined) {
    Object.defineProperty(controller.signal, 'reason', { value: reason })
  }
}

if (!(Symbol.asyncIterator in ReadableStream.prototype)) {
  Object.defineProperty(ReadableStream.prototype, Symbol.asyncIterator, {
    configurable: true,
    writable: true,
    async *value(this: ReadableStream) {
      const reader = this.getReader()
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) return
          yield value
        }
      } finally {
        await reader.cancel().catch(() => {})
        reader.releaseLock()
      }
    },
  })
}
