// Drives the running app through the DevTools protocol, the way a first-time
// user goes through it: the setup guide to its end, the flashing Import button,
// the presets, the settings pages. Needs Node 22 for its WebSocket.
//
//   node test-app.mjs <webSocketDebuggerUrl> <folder for screenshots>
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [url, output = 'report'] = process.argv.slice(2)
mkdirSync(output, { recursive: true })

// --- the protocol -------------------------------------------------------------
const socket = new WebSocket(url)
await new Promise((resolve, reject) => {
  socket.onopen = resolve
  socket.onerror = () => reject(new Error(`Cannot connect to ${url}`))
})
let lastId = 0
const replies = new Map()
const errors = []
const outside = new Set()
socket.onmessage = ({ data }) => {
  const { id, result, error, method, params } = JSON.parse(data)
  if (id) {
    const { resolve, reject } = replies.get(id)
    replies.delete(id)
    if (error) reject(new Error(error.message))
    else resolve(result)
  } else if (method === 'Runtime.exceptionThrown') {
    const { exception, text } = params.exceptionDetails
    errors.push(exception?.description ?? text)
  } else if (method === 'Network.requestWillBeSent') {
    const { protocol, hostname, href } = new URL(params.request.url)
    const local = /^(localhost|127\.0\.0\.1|(.+\.)?localhost)$/.test(hostname)
    if (/^(https?|wss?):$/.test(protocol) && !local) outside.add(href)
  }
}
function send(method, params = {}) {
  const id = ++lastId
  socket.send(JSON.stringify({ id, method, params }))
  return new Promise((resolve, reject) => replies.set(id, { resolve, reject }))
}

/** Runs `fn` in the page and returns its result. */
async function inPage(fn, ...args) {
  const { result, exceptionDetails } = await send('Runtime.evaluate', {
    expression: `(${fn})(${args.map((a) => JSON.stringify(a)).join(',')})`,
    awaitPromise: true,
    returnByValue: true,
  })
  if (exceptionDetails) {
    throw new Error(
      exceptionDetails.exception?.description ?? exceptionDetails.text
    )
  }
  return result.value
}

// --- acting and looking ---------------------------------------------------------
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Waits until `fn` returns something, and returns it. */
async function until(what, seconds, fn, ...args) {
  const end = Date.now() + seconds * 1000
  for (;;) {
    const value = await inPage(fn, ...args)
    if (value) return value
    if (Date.now() > end) throw new Error(`Waited ${seconds} s for ${what}`)
    await sleep(200)
  }
}

let shots = 0
async function screenshot(name) {
  const { data } = await send('Page.captureScreenshot', { format: 'png' })
  const file = `${String(++shots).padStart(2, '0')}-${name}.png`
  writeFileSync(join(output, file), Buffer.from(data, 'base64'))
}

const at = (testId) => `[data-testid="${testId}"]`

/** A real mouse click, so that it fails where a user's would. */
async function click(selector, text = '') {
  const box = await until(
    `${selector} ${text}`,
    20,
    (selector, text) => {
      const element = [...document.querySelectorAll(selector)].find(
        (e) => e.offsetParent && e.textContent.includes(text)
      )
      if (!element || element.disabled) return null
      element.scrollIntoView({ block: 'center' })
      const { x, y, width, height } = element.getBoundingClientRect()
      const [cx, cy] = [x + width / 2, y + height / 2]
      const hit = document.elementFromPoint(cx, cy)
      return element.contains(hit) ? { cx, cy } : null
    },
    selector,
    text
  )
  const mouse = { x: box.cx, y: box.cy, button: 'left', clickCount: 1 }
  await send('Input.dispatchMouseEvent', { ...mouse, type: 'mouseMoved' })
  await send('Input.dispatchMouseEvent', { ...mouse, type: 'mousePressed' })
  await send('Input.dispatchMouseEvent', { ...mouse, type: 'mouseReleased' })
  await sleep(400)
}

async function press(key) {
  const event = { key, code: key, windowsVirtualKeyCode: key === 'Escape' ? 27 : 0 }
  await send('Input.dispatchKeyEvent', { ...event, type: 'keyDown' })
  await send('Input.dispatchKeyEvent', { ...event, type: 'keyUp' })
  await sleep(400)
}

const valueOf = (testId) =>
  inPage((s) => document.querySelector(s)?.value, at(testId))

async function open(path) {
  await inPage((path) => {
    history.pushState({}, '', path)
    dispatchEvent(new PopStateEvent('popstate'))
  }, path)
  await sleep(1200)
}

// --- the checks -----------------------------------------------------------------
let failed = 0
function check(what, ok) {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${what}`)
  if (!ok) failed++
}
/** One part of the walk; the rest goes on when it fails. */
async function part(name, run) {
  try {
    await run()
  } catch (error) {
    check(`${name}: ${error.message}`, false)
    await screenshot(`failed-${name.replace(/\W+/g, '-')}`).catch(() => {})
  }
}

await send('Runtime.enable')
await send('Network.enable')
await send('Page.enable')

await part('setup guide', async () => {
  const wizard = at('setup-wizard')
  await until('the setup guide', 60, (s) => !!document.querySelector(s), wizard)
  await sleep(500)
  await screenshot('setup-welcome')
  await click(`${wizard} button`)

  // Starts the engine and embeds a sentence with the bundled model.
  const status = await until(
    'the engine to be set up',
    180,
    (s) => {
      const status = document.querySelector(s)?.dataset.status
      return ['ok', 'warning'].includes(status) && status
    },
    wizard
  )
  await screenshot('setup-engine')
  const text = await inPage((s) => document.querySelector(s).innerText, wizard)
  check(
    `the engine and the bundled model work (${text.replace(/\s+/g, ' ')})`,
    status === 'ok'
  )
  await click(`${wizard} button.flex-1`)
  await screenshot('setup-import')
  await click(at('setup-import-model'))

  const button = await until(
    'the Import button',
    20,
    (s) => {
      const button = document.querySelector(s)
      if (!button) return null
      const { right, top } = button.getBoundingClientRect()
      return {
        path: location.pathname,
        flashing: button.getAnimations().map((a) => a.animationName),
        visible: right <= innerWidth && top >= 0 && top <= innerHeight,
      }
    },
    at('import-model')
  )
  check(
    `it ends at the llama.cpp settings (${button.path})`,
    button.path === '/settings/providers/llamacpp'
  )
  check('the Import button is in view', button.visible)
  check(
    `the Import button flashes (${button.flashing})`,
    button.flashing.includes('flash-highlight')
  )
  await sleep(300)
  await screenshot('import-flashing')
})

await part('provider presets', async () => {
  await open('/settings/providers')
  await screenshot('providers')
  await click(at('add-provider-trigger'))
  const centred = await inPage((s) => {
    const box = document.querySelector(s).getBoundingClientRect()
    return (
      Math.abs(box.left + box.width / 2 - innerWidth / 2) < 3 &&
      Math.abs(box.top + box.height / 2 - innerHeight / 2) < 3
    )
  }, at('add-provider-dialog'))
  check('dialogs are centred', centred)
  await click(at('provider-preset-trigger'))
  await screenshot('provider-presets')
  await click('[role="menuitem"]', 'OpenRouter')
  check(
    'a provider preset fills in the form',
    /openrouter\.ai/.test(await valueOf('provider-base-url-input'))
  )
  await click(at('provider-base-url-input'))
  await send('Input.insertText', { text: 'x' })
  check(
    'and the form stays editable',
    /x/.test((await valueOf('provider-base-url-input')).replace('openrouter', ''))
  )
  await screenshot('provider-preset-applied')
  await press('Escape')
})

await part('web search presets', async () => {
  await open('/settings/web-search')
  await screenshot('web-search')
  await click(at('web-search-preset'))
  await screenshot('web-search-presets')
  const names = await inPage(() =>
    [...document.querySelectorAll('[role="option"],[role="menuitem"]')].map((e) =>
      e.textContent.trim()
    )
  )
  for (const name of ['YaCy', 'DuckDuckGo', 'Bing', 'Yandex']) {
    check(
      `web search preset: ${name}`,
      names.some((n) => n.replace(/\s/g, '').includes(name))
    )
  }
  await click('[role="option"],[role="menuitem"]', 'YaCy')
  await screenshot('web-search-yacy')
})

for (const page of [
  'general',
  'interface',
  'local-api-server',
  'mcp-servers',
  'hardware',
  'extensions',
]) {
  await part(page, async () => {
    await open(`/settings/${page}`)
    // An error replaces the whole page, menu included.
    const text = await inPage(
      () => document.querySelector('.bg-red-50 pre')?.innerText ?? ''
    )
    check(`the page opens: ${page} ${text}`, !text)
    await screenshot(page)
  })
}

await part('local API server', async () => {
  // Its Start button first loads a chat model, and this machine has none.
  const port = await inPage(() =>
    window.core.api.startServer({
      host: '127.0.0.1',
      port: 1337,
      prefix: '/v1',
      apiKey: 'test-key',
      trustedHosts: [],
      isCorsEnabled: true,
      isVerboseEnabled: true,
      proxyTimeout: 600,
      enableServerToolExecution: false,
    })
  )
  const models = `http://127.0.0.1:${port}/v1/models`
  const headers = { Authorization: 'Bearer test-key' }
  const answer = await fetch(models, { headers })
  const text = await answer.text()
  check(
    `the local API server answers (${answer.status} ${text.slice(0, 200)})`,
    answer.ok && Array.isArray(JSON.parse(text).data)
  )
  check('and asks for its key', (await fetch(models)).status === 401)
  await inPage(() => window.core.api.stopServer())
})

await part('MCP servers', async () => {
  // The network is blocked, so a server that starts came with the installer.
  for (const name of ['Jan Browser MCP', 'sequential-thinking']) {
    const tools = await inPage(async (name) => {
      const { invoke } = window.__TAURI_INTERNALS__
      const { mcpServers } = JSON.parse(await invoke('get_mcp_configs'))
      await invoke('activate_mcp_server', { name, config: mcpServers[name] })
      const all = await invoke('get_tools')
      await invoke('deactivate_mcp_server', { name })
      return all.filter((tool) => tool.server === name).length
    }, name)
    check(`the MCP server ${name} starts (${tools} tools)`, tools > 0)
  }
  const folder = await inPage(() =>
    window.__TAURI_INTERNALS__.invoke('browser_extension_folder')
  )
  check(`the browser extension is there: ${folder}`, /unpacked$/.test(folder))
})

await part('help', async () => {
  await open('/settings/general')
  // test-installer.ps1 looks for the window this opens.
  await click(at('open-help'))
})

await part('themes', async () => {
  for (const theme of ['Light', 'Dark']) {
    await open('/settings/interface')
    await click('button[aria-haspopup="menu"]')
    await click('[role="menuitem"]', theme)
    await sleep(600)
    const dark = await inPage(() =>
      document.documentElement.classList.contains('dark')
    )
    check(`the ${theme} theme`, dark === (theme === 'Dark'))
    await open('/settings/providers/llamacpp')
    await screenshot(`theme-${theme}`)
  }
  await open('/')
  await screenshot('home')
})

check(`no script errors${errors.map((e) => `\n      ${e}`).join('')}`, !errors.length)
check(
  `no page request leaves the machine${[...outside].map((u) => `\n      ${u}`).join('')}`,
  !outside.size
)
socket.close()
process.exitCode = failed ? 1 : 0
