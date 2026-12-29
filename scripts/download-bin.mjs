// Puts every file the installer carries but this repository does not build
// into src-tauri/resources, so that an installed Jan has nothing left to
// download. Anything missing fails the build: an incomplete installer cannot be
// repaired on the offline machine it is for.
import { createHash } from 'node:crypto'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import os from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const BUN = '1.5.0'
const UV = '0.14.0'
const SQLITE_VEC = '0.1.9'
const NODE = '12.20.1'

const root = fileURLToPath(new URL('..', import.meta.url))
const cacheDir = join(root, 'scripts/dist')
const resources = join(root, 'src-tauri/resources')
const binDir = join(resources, 'bin')

/** The embedding model the setup test runs, and RAG uses until another is set. */
const SETUP_MODEL = {
  url: 'https://huggingface.co/second-state/All-MiniLM-L6-v2-Embedding-GGUF/resolve/main/all-MiniLM-L6-v2-ggml-model-f16.gguf',
  sha256: '797b70c4edf85907fe0a49eb85811256f65fa0f7bf52166b147fd16be2be4662',
  dest: join(resources, 'models/all-MiniLM-L6-v2-ggml-model-f16.gguf'),
}

/** Embedded by src-tauri/windows/runtimes.nsh. */
const WINDOWS_RUNTIMES = [
  {
    // WebView2 Runtime 96.0.1054.62, offline installer.
    url: 'https://msedge.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/3717aef3-49b0-4c74-bf9c-8beee165346a/MicrosoftEdgeWebView2RuntimeInstallerX64.exe',
    sha256: '5abb7415fc870bc1d9c08b4d08bc1416889dfd798721bed7b5201ceff0276485',
    dest: join(
      resources,
      'installer/MicrosoftEdgeWebView2RuntimeInstallerX64.exe'
    ),
  },
  {
    // Visual C++ 2015-2019 Redistributable 14.29.30157, the VS 2019 runtime.
    url: 'https://download.visualstudio.microsoft.com/download/pr/ef80bc6c-38b5-4e02-a364-3039e30a5638/6AFAE68A783F11292149175844AED0E2CE3F247BC0250F6CB18C931295B3F399/VC_redist.x64.exe',
    sha256: '6afae68a783f11292149175844aed0e2ce3f247bc0250f6cb18c931295b3f399',
    dest: join(resources, 'installer/vc_redist.x64.exe'),
  },
]

/** Runs the MCP servers of scripts/mcp-servers. */
const NODE_ARCHIVE = {
  url: `https://nodejs.org/dist/v${NODE}/node-v${NODE}-win-x64.zip`,
  sha256: '63cb0ccb17d6071e5418661b9755dc6a47f89db6e0945cb92dafbd000d9cc654',
  dest: join(cacheDir, `node-v${NODE}-win-x64.zip`),
}

/** Per host: the archive names each project publishes, and the rust triples
 *  tauri looks an externalBin up by. */
const HOSTS = {
  'darwin-arm64': {
    bun: 'darwin-aarch64',
    uv: 'aarch64-apple-darwin',
    sqliteVec: 'macos-aarch64',
    triples: [
      'aarch64-apple-darwin',
      'x86_64-apple-darwin',
      'universal-apple-darwin',
    ],
  },
  'darwin-x64': {
    bun: 'darwin-x64',
    uv: 'x86_64-apple-darwin',
    sqliteVec: 'macos-x86_64',
    triples: [
      'aarch64-apple-darwin',
      'x86_64-apple-darwin',
      'universal-apple-darwin',
    ],
  },
  'linux-arm64': {
    bun: 'linux-aarch64',
    uv: 'aarch64-unknown-linux-gnu',
    sqliteVec: 'linux-aarch64',
    triples: ['aarch64-unknown-linux-gnu'],
  },
  'linux-x64': {
    bun: 'linux-x64',
    uv: 'x86_64-unknown-linux-gnu',
    sqliteVec: 'linux-x86_64',
    triples: ['x86_64-unknown-linux-gnu'],
  },
  'win32-x64': {
    bun: 'windows-x64',
    uv: 'x86_64-pc-windows-msvc',
    sqliteVec: 'windows-x86_64',
    triples: ['x86_64-pc-windows-msvc'],
  },
  'win32-arm64': {
    bun: 'windows-aarch64',
    uv: 'aarch64-pc-windows-msvc',
    // sqlite-vec publishes no build for it; vector search falls back to a scan.
    sqliteVec: null,
    triples: ['aarch64-pc-windows-msvc'],
  },
}

const sha256 = (file) =>
  createHash('sha256').update(readFileSync(file)).digest('hex')

/** Downloads to `dest` unless it is already there; `sha256` decides both what
 *  counts as there and whether the download is good. */
async function fetchFile({ url, sha256: expected, dest }) {
  if (existsSync(dest) && (!expected || sha256(dest) === expected)) return
  console.log(`Downloading ${url}`)
  mkdirSync(dirname(dest), { recursive: true })
  const partial = `${dest}.part`
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url)
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      writeFileSync(partial, Buffer.from(await response.arrayBuffer()))
      break
    } catch (error) {
      if (attempt === 4) throw new Error(`${url}: ${error.message}`)
      await new Promise((done) => setTimeout(done, attempt * 2000))
    }
  }
  if (expected && sha256(partial) !== expected) {
    rmSync(partial)
    throw new Error(`${url}: the SHA-256 does not match`)
  }
  renameSync(partial, dest)
}

/** Unpacks an archive into its own directory and returns the first file in it
 *  that `matches`. */
async function unpack(archive, matches) {
  const dir = archive.replace(/\.(zip|tar\.gz)$/, '')
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  if (archive.endsWith('.zip')) {
    const { default: unzipper } = await import('unzipper')
    await (await unzipper.Open.file(archive)).extract({ path: dir })
  } else {
    const tar = await import('tar')
    await tar.x({ file: archive, cwd: dir })
  }
  const found = readdirSync(dir, { recursive: true }).find((name) =>
    matches(basename(name))
  )
  if (!found) throw new Error(`${archive}: the expected file is not in it`)
  return join(dir, found)
}

async function sidecar(name, url, triples) {
  const exe = os.platform() === 'win32' ? '.exe' : ''
  const archive = join(cacheDir, basename(new URL(url).pathname))
  await fetchFile({ url, dest: archive })
  const binary = await unpack(archive, (file) => file === `${name}${exe}`)
  for (const target of [name, ...triples.map((t) => `${name}-${t}`)]) {
    const dest = join(binDir, `${target}${exe}`)
    copyFileSync(binary, dest)
    chmodSync(dest, 0o755)
  }
}

async function sqliteVec(asset) {
  const archive = join(cacheDir, `sqlite-vec-${asset}.tar.gz`)
  await fetchFile({
    url: `https://github.com/asg017/sqlite-vec/releases/download/v${SQLITE_VEC}/sqlite-vec-${SQLITE_VEC}-loadable-${asset}.tar.gz`,
    dest: archive,
  })
  const library = await unpack(archive, (file) => file.startsWith('vec0.'))
  copyFileSync(
    library,
    join(binDir, basename(library).replace('vec0', 'sqlite-vec'))
  )
}

async function nodeRuntime() {
  await fetchFile(NODE_ARCHIVE)
  const node = await unpack(NODE_ARCHIVE.dest, (file) => file === 'node.exe')
  copyFileSync(node, join(binDir, 'node.exe'))
  copyFileSync(join(dirname(node), 'LICENSE'), join(binDir, 'node-LICENSE.txt'))
}

async function main() {
  if (process.env.SKIP_BINARIES) {
    console.log('Skipping binaries download.')
    return
  }
  const host = HOSTS[`${os.platform()}-${os.arch()}`]
  if (!host) throw new Error(`Unsupported host: ${os.platform()}-${os.arch()}`)
  mkdirSync(binDir, { recursive: true })
  mkdirSync(cacheDir, { recursive: true })

  const archiveExt = os.platform() === 'win32' ? 'zip' : 'tar.gz'
  await Promise.all([
    sidecar(
      'bun',
      `https://github.com/oven-sh/bun/releases/download/bun-v${BUN}/bun-${host.bun}.zip`,
      host.triples
    ),
    sidecar(
      'uv',
      `https://github.com/astral-sh/uv/releases/download/${UV}/uv-${host.uv}.${archiveExt}`,
      host.triples
    ),
    host.sqliteVec && sqliteVec(host.sqliteVec),
    fetchFile(SETUP_MODEL),
    ...(os.platform() === 'win32'
      ? [...WINDOWS_RUNTIMES.map(fetchFile), nodeRuntime()]
      : []),
  ])
  console.log('Downloads completed.')
}

main().catch((error) => {
  console.error('Error:', error.message)
  process.exit(1)
})
