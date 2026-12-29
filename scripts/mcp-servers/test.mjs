// Starts each bundled server and uses one of its tools:
//   node test.mjs [the node to run them with]
import { spawn } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const node = process.argv[2] ?? process.execPath
const servers = join(dirname(fileURLToPath(import.meta.url)), '../../src-tauri/resources/mcp')
const folder = realpathSync(mkdtempSync(join(tmpdir(), 'jan-mcp-')))
writeFileSync(join(folder, 'note.txt'), 'hello from a file')

async function use(file, { args = [], env = {}, call, expect }) {
  const child = spawn(node, [join(servers, file), ...args], {
    env: { ...process.env, ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  let stderr = ''
  child.stderr.on('data', (data) => (stderr += data))
  const waiting = new Map()
  createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line)
    waiting.get(message.id)?.(message)
  })
  let id = 0
  const send = (message) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
  const request = (method, params) =>
    new Promise((resolve, reject) => {
      waiting.set(++id, resolve)
      setTimeout(() => reject(new Error(`${file}: no answer to ${method}\n${stderr}`)), 15000).unref()
      child.on('exit', (code) => reject(new Error(`${file} exited with ${code}\n${stderr}`)))
      send({ id, method, params })
    })
  try {
    const started = await request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    })
    send({ method: 'notifications/initialized' })
    const { result } = await request('tools/list', {})
    const answer = JSON.stringify(await request('tools/call', call))
    if (!expect.test(answer)) throw new Error(`${file}: ${call.name} answered ${answer}\n${stderr}`)
    const { name, version } = started.result.serverInfo
    console.log(`ok  ${file}: ${name} ${version}, ${result.tools.length} tools, ${call.name} works`)
  } finally {
    child.kill()
  }
}

try {
  await use('server-filesystem.cjs', {
    args: [folder],
    call: { name: 'read_text_file', arguments: { path: join(folder, 'note.txt') } },
    expect: /hello from a file/,
  })
  await use('server-sequential-thinking.cjs', {
    call: {
      name: 'sequentialthinking',
      arguments: { thought: 'one', nextThoughtNeeded: false, thoughtNumber: 1, totalThoughts: 1 },
    },
    expect: /thoughtHistoryLength/,
  })
  // Without an extension and without a key, the answer is why it cannot work.
  await use('search-mcp-server.cjs', {
    env: { BRIDGE_HOST: '127.0.0.1', BRIDGE_PORT: '17399' },
    call: { name: 'browser_snapshot', arguments: {} },
    expect: /not connected|not responding|connect/i,
  })
  await use('serper-search-scrape-mcp-server.cjs', {
    env: { SERPER_API_KEY: 'none' },
    call: { name: 'google_search', arguments: { q: 'x', gl: 'us', hl: 'en' } },
    expect: /error|failed|403|fetch/i,
  })
} finally {
  rmSync(folder, { recursive: true, force: true })
}
