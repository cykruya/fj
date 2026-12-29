// What the servers use and Node.js 12 does not have. build.mjs puts this at the
// start of each of them.
import 'core-js/stable'
import 'abort-controller/polyfill'
import nodeFetch, { Headers, Request, Response } from 'node-fetch'

if (!AbortSignal.prototype.throwIfAborted) {
  AbortSignal.prototype.throwIfAborted = function () {
    if (!this.aborted) return
    const error = new Error('This operation was aborted')
    error.name = 'AbortError'
    throw error
  }
}
if (!globalThis.fetch) {
  Object.assign(globalThis, { fetch: nodeFetch, Headers, Request, Response })
}
