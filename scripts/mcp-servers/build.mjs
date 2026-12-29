// Bundles the MCP servers of the default list into src-tauri/resources/mcp, one
// file each, so that Jan starts them without a download.
//
// They run on the Node.js 12.20.1 in the installer, the one that Visual Studio
// 2019 comes with. The servers are written for much newer versions: esbuild
// rewrites their syntax, and node12.js adds what the runtime lacks.
//
// Jan Browser MCP also needs its browser extension, which goes into
// src-tauri/resources/browser-extension.
//
// `yarn build:mcp` installs the packages of package-lock.json and runs this.

import { build } from 'esbuild'
import { unzipSync } from 'fflate'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { builtinModules } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, '../../src-tauri/resources/mcp')
const modules = join(here, 'node_modules')

const SERVERS = {
  'search-mcp-server': 'dist/index.js',
  '@modelcontextprotocol/server-filesystem': 'dist/index.js',
  '@modelcontextprotocol/server-sequential-thinking': 'dist/index.js',
  'serper-search-scrape-mcp-server': 'build/index.js',
}

const manifest = (name) => JSON.parse(readFileSync(join(modules, name, 'package.json'), 'utf8'))

/** Node.js 12 knows neither `require('node:fs')` nor `fs/promises`. */
const node12Modules = {
  name: 'node12-modules',
  setup({ onResolve, onLoad }) {
    onResolve({ filter: /^(node:)?fs\/promises$/ }, () => ({ path: 'fs-promises', namespace: 'node12' }))
    onLoad({ filter: /.*/, namespace: 'node12' }, () => ({
      contents: `module.exports = require('fs').promises`,
    }))
    onResolve({ filter: /^node:/ }, ({ path }) => {
      const name = path.slice('node:'.length)
      return builtinModules.includes(name) ? { path: name, external: true } : undefined
    })
  },
}

/** Two servers look for their version in a package.json next to themselves. */
const versionModule = (name) => ({
  name: 'version-module',
  setup({ onLoad }) {
    onLoad({ filter: /[\\/]server-[a-z-]+[\\/]dist[\\/]version\.js$/ }, () => ({
      contents: `export const SERVER_VERSION = ${JSON.stringify(manifest(name).version)}`,
    }))
  },
})

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })

const bundled = new Set()
for (const [name, entry] of Object.entries(SERVERS)) {
  const file = `${name.split('/').pop()}.cjs`
  const { metafile } = await build({
    entryPoints: [join(modules, name, entry)],
    outfile: join(out, file),
    bundle: true,
    platform: 'node',
    target: 'node12.20',
    format: 'cjs',
    minify: true,
    legalComments: 'none',
    metafile: true,
    absWorkingDir: here,
    inject: [join(here, 'node12.js')],
    define: { 'import.meta.url': '__moduleUrl' },
    banner: { js: `const __moduleUrl = require('url').pathToFileURL(__filename).href;` },
    plugins: [node12Modules, versionModule(name)],
  })
  for (const input of Object.keys(metafile.inputs)) {
    const match = input.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)
    if (match) bundled.add(match[1])
  }
  console.log(`${file}: ${name} ${manifest(name).version}`)
}

// The licences of everything inside.
const notices = [...bundled].sort().map((dir) => {
  const { name, version, license, homepage } = JSON.parse(
    readFileSync(join(here, dir, 'package.json'), 'utf8')
  )
  const text = readdirSync(join(here, dir)).find((f) => /^licen[cs]e/i.test(f))
  return [
    `${name} ${version} (${license ?? 'no licence named'}) ${homepage ?? ''}`.trim(),
    text && existsSync(join(here, dir, text)) ? readFileSync(join(here, dir, text), 'utf8').trim() : '',
  ].join('\n\n')
})
writeFileSync(join(out, 'LICENSES.txt'), notices.join(`\n\n${'-'.repeat(78)}\n\n`) + '\n')

// --- the browser extension --------------------------------------------------
// As the Chrome Web Store signed it, and unpacked. No browser takes a changed
// .crx, so only the unpacked one has compat.js, which it needs in Edge 96.

const CRX = 'jan-browser-mcp-0.14.4.crx'
const EXTENSION_ID = 'mkciifcjehgnpaigoiaakdgabbpfppal'
const extension = join(here, '../../src-tauri/resources/browser-extension')
const unpacked = join(extension, 'unpacked')

const crx = readFileSync(join(here, 'browser-extension', CRX))
const headerEnd = 12 + crx.readUInt32LE(8)

/** The fields of a protobuf message that only has length-delimited ones. */
function* fields(bytes) {
  let at = 0
  const varint = () => {
    let value = 0
    for (let shift = 0; ; shift += 7) {
      const byte = bytes[at++]
      value |= (byte & 0x7f) << shift
      if (byte < 0x80) return value
    }
  }
  while (at < bytes.length) {
    const number = varint() >> 3
    const length = varint()
    yield [number, bytes.subarray(at, (at += length))]
  }
}

/** With the extension's public key in the manifest, the unpacked one keeps its ID. */
function publicKey() {
  for (const [number, proof] of fields(crx.subarray(12, headerEnd))) {
    if (number !== 2) continue
    const key = [...fields(proof)].find(([n]) => n === 1)[1]
    const hash = createHash('sha256').update(key).digest('hex').slice(0, 32)
    const id = hash.replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)))
    if (id === EXTENSION_ID) return key.toString('base64')
  }
  throw new Error(`${CRX} is not signed by ${EXTENSION_ID}`)
}

function patch(name, bytes) {
  const edit = (change) => {
    const before = Buffer.from(bytes).toString('utf8')
    const after = change(before)
    if (after === before) throw new Error(`${CRX}: ${name} is not as expected`)
    return after
  }
  switch (name) {
    case 'manifest.json':
      return edit((text) => {
        const { update_url: _, ...rest } = JSON.parse(text)
        rest.permissions.push('alarms')
        return JSON.stringify({ ...rest, key: publicKey() }, null, 2)
      })
    case 'background/index.js':
      return edit((text) => text.replace(/^import /m, "import '../compat.js';\nimport "))
    case 'lib/tab-manager.js':
      // The tab it works in is still the one when its worker was stopped, unless
      // that number now belongs to a tab of the user.
      return edit((text) =>
        text
          .replace(/\bmcpRegisteredTabId = (tabId|null);/g, (line, id, at) =>
            /export let $/.test(text.slice(0, at))
              ? line
              : `${line}\n  chrome.storage.local.set({ mcpTab: ${id} });`
          )
          .replace(
            'import { createAutomationTab, ensureTabInAutomationGroup }',
            'import { createAutomationTab, ensureTabInAutomationGroup, isTabInAutomationGroup }'
          )
          .concat(
            '\nchrome.storage.local.get("mcpTab").then(async ({ mcpTab }) => {\n' +
              '  if (mcpTab && (await isTabInAutomationGroup(mcpTab))) mcpRegisteredTabId ??= mcpTab;\n' +
              '});\n'
          )
      )
    case 'popup/index.html':
      return edit((text) => text.replace('<script ', '<script src="../compat.js"></script>\n    <script '))
    default:
      return bytes
  }
}

rmSync(extension, { recursive: true, force: true })
mkdirSync(unpacked, { recursive: true })
copyFileSync(join(here, 'browser-extension', CRX), join(extension, CRX))
copyFileSync(join(here, 'browser-extension/compat.js'), join(unpacked, 'compat.js'))
for (const [name, bytes] of Object.entries(unzipSync(crx.subarray(headerEnd)))) {
  // Browsers refuse an unpacked extension with _metadata, the store's checksums.
  if (name.endsWith('/') || name.startsWith('_metadata/')) continue
  const file = join(unpacked, name)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, patch(name, bytes))
}
console.log(`browser-extension: ${CRX} and unpacked`)
