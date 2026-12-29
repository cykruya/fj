// Compiles the documentation (docs/src/pages) into the offline help file the
// installer carries: src-tauri/resources/help/Jan.chm.
//
//   node scripts/build-help.mjs            skipped when the file is up to date
//   node scripts/build-help.mjs --force
//
// The compiler is $CHMCMD, Free Pascal's chmcmd (Debian/Ubuntu: fp-utils), or
// Microsoft's HTML Help Workshop, whichever is found first.
//
// A topic keeps its page's path: /docs/desktop/api-server becomes
// `Jan.chm::/desktop/api-server.html`. The app opens topics by these names. A
// link or an image that leads nowhere fails the build.
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import {
  basename,
  dirname,
  join,
  posix,
  relative,
  resolve,
  sep,
} from 'node:path'
import { fileURLToPath } from 'node:url'
import GithubSlugger from 'github-slugger'
import rehypeStringify from 'rehype-stringify'
import remarkGfm from 'remark-gfm'
import remarkMdx from 'remark-mdx'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import sharp from 'sharp'
import { unified } from 'unified'

const root = fileURLToPath(new URL('..', import.meta.url))
const pagesDir = join(root, 'docs/src/pages')
const publicDir = join(root, 'docs/public')
const workDir = join(root, 'docs/out/help')
const output = join(root, 'src-tauri/resources/help/Jan.chm')
const css = join(root, 'scripts/help/help.css')

const TITLE = 'Jan Help'
const DEFAULT_TOPIC = 'desktop/index.html'
const IMAGE_WIDTH = 860

/** The parts of the site that are help, in the order of the contents pane. */
const SECTIONS = [
  { dir: 'docs/desktop', title: 'Jan Desktop' },
  { dir: 'docs/agent', title: 'Jan Agent' },
]
const PAGES = [{ file: 'support.mdx', title: 'Support' }]

const problems = []

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]
  )
}

const posixPath = (path) => path.split(sep).join('/')

/** `docs/desktop/api-server.mdx` -> `desktop/api-server.html` */
const topicOf = (file) => file.replace(/^docs\//, '').replace(/\.mdx$/, '.html')

/** `docs/desktop/index.mdx` -> `/docs/desktop` */
const routeOf = (file) =>
  `/${file.replace(/\.mdx$/, '')}`.replace(/\/index$/, '')

function readMeta(dir) {
  const file = join(pagesDir, dir, '_meta.json')
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
}

/** Whether a _meta.json hides the page: it documents something this build of
 *  the app does not show, and is left out of the help. */
const isHidden = (file) =>
  !PAGES.some((page) => page.file === file) &&
  readMeta(posix.dirname(file))[posix.basename(file, '.mdx')]?.display ===
    'hidden'

function loadPage(file) {
  const source = readFileSync(join(pagesDir, file), 'utf8').replace(
    /\r\n/g,
    '\n'
  )
  const front = /^---\n([\s\S]*?)\n---\n?/.exec(source)
  const body = front ? source.slice(front[0].length) : source
  const title = /^title:\s*(.+)$/m.exec(front?.[1] ?? '')?.[1]
  const tree = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkMdx)
    .parse(body)
  unwrapBlocks(tree)
  dropIcons(tree, file)

  const page = {
    file,
    route: routeOf(file),
    topic: topicOf(file),
    title: title?.replace(/^(['"])(.*)\1$/, '$2') ?? basename(file, '.mdx'),
    tree,
    anchors: new Set(),
    headings: [],
  }
  const slugger = new GithubSlugger()
  visit(tree, (node) => {
    if (node.type === 'code' && node.lang === 'mermaid') {
      problems.push(`${file}: a mermaid diagram needs a script to be drawn`)
    }
    if (node.type === 'heading') {
      const text = textOf(node)
      // hh.exe finds only plain ASCII anchors.
      const id = slugger.slug(text.replace(/[^\x20-\x7e]/g, ''))
      node.data = { hProperties: { id } }
      page.anchors.add(id)
      page.headings.push({ depth: node.depth, text, id })
    } else if (isJsx(node)) {
      const id = attribute(node, 'id')
      if (id) page.anchors.add(id)
    }
  })
  return page
}

function visit(node, visitor) {
  visitor(node)
  for (const child of node.children ?? []) visit(child, visitor)
}

const isJsx = (node) =>
  node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement'

function textOf(node) {
  if ('value' in node && !node.type.startsWith('mdx')) return node.value
  return (node.children ?? []).map(textOf).join('')
}

/** A string attribute of a JSX element. Expressions (`icon={<Plug />}`) only
 *  style the web page and are ignored. */
function attribute(node, name) {
  const found = node.attributes.find((a) => a.name === name)
  return typeof found?.value === 'string' ? found.value : undefined
}

/** `items={['NVIDIA GPU', 'AMD GPU']}` */
function listAttribute(node, name) {
  const value = node.attributes.find((a) => a.name === name)?.value?.value ?? ''
  return [...value.matchAll(/'([^']*)'|"([^"]*)"/g)].map((m) => m[1] ?? m[2])
}

const BLOCKS = new Set([
  'Callout',
  'DocCard',
  'DocCards',
  'FAQBox',
  'Steps',
  'Tabs',
  'Tabs.Tab',
  'details',
  'div',
  'summary',
])

/** A block component written on one line parses as inline content of a
 *  paragraph. Take it out: a `<div>` cannot be in a `<p>`. */
function unwrapBlocks(node) {
  if (!node.children) return
  node.children = node.children.flatMap((child) => {
    unwrapBlocks(child)
    const onlyBlocks =
      child.type === 'paragraph' &&
      child.children.some((c) => isJsx(c) && BLOCKS.has(c.name)) &&
      child.children.every(
        (c) => isJsx(c) || (c.type === 'text' && !c.value.trim())
      )
    return onlyBlocks ? child.children.filter(isJsx) : [child]
  })
}

const ICONS = new Set([
  'EllipsisVertical',
  'FolderOpen',
  'Pencil',
  'Plus',
  'Settings',
])

/** Icons are drawn by a script on the web page. The text names the button and
 *  shows its icon in brackets, `**Settings** (<Settings/>)`, so both go. */
function dropIcons(node, file) {
  const { children = [] } = node
  for (let i = children.length - 1; i >= 0; i--) {
    dropIcons(children[i], file)
    if (!isJsx(children[i]) || !ICONS.has(children[i].name)) continue
    const [before, icon, after] = children.slice(i - 1, i + 2)
    if (!/\($/.test(before?.value) || !/^\)/.test(after?.value)) {
      problems.push(
        `${file}: the text around <${icon.name}> needs the icon to be understood`
      )
      continue
    }
    before.value = before.value.replace(/ *\($/, '')
    after.value = after.value.slice(1)
    children.splice(i, 1)
  }
}

// ---------------------------------------------------------------------------
// Links and images
// ---------------------------------------------------------------------------

const relativeTo = (page, target) =>
  posix.relative(posix.dirname(page.topic), target) || basename(target)

function resolveLink(page, pages, url) {
  if (/^(https?|mailto):/.test(url)) return url
  const [path, anchor] = url.split('#')
  const target = path
    ? pages.get(
        posix
          .resolve(posix.dirname(`/${page.file}`), path)
          .replace(/\/(index)?$/, '')
      )
    : page
  if (!target) {
    problems.push(`${page.file}: the link ${url} leads to no help page`)
    return undefined
  }
  if (anchor && !target.anchors.has(anchor)) {
    problems.push(`${page.file}: ${target.file} has no heading #${anchor}`)
  }
  const file = target === page ? '' : relativeTo(page, target.topic)
  return `${file}${anchor ? `#${anchor}` : ''}` || basename(page.topic)
}

/** Every image becomes a PNG of at most the page's width, named after its
 *  source so that pages can share it. */
function resolveImage(page, images, url) {
  const source = /^https?:/.test(url)
    ? undefined
    : url.startsWith('/')
      ? join(publicDir, url)
      : resolve(pagesDir, dirname(page.file), url)
  if (!source || !existsSync(source)) {
    problems.push(`${page.file}: the image ${url} does not exist`)
    return undefined
  }
  const name = posixPath(relative(join(root, 'docs'), source))
    .replace(/^src\/pages\/docs\/|^public\/|^src\/pages\//, '')
    .replace(/_assets\//, '')
    .replace(/\.[^.]+$/, '')
    .replace(/[^\w/-]+/g, '-')
    .replaceAll('/', '-')
    .toLowerCase()
  const topic = `images/${name}.png`
  const taken = images.get(topic)
  if (taken && taken !== source) {
    problems.push(`${page.file}: ${url} and ${taken} have the same help name`)
  }
  images.set(topic, source)
  return relativeTo(page, topic)
}

// ---------------------------------------------------------------------------
// HTML
// ---------------------------------------------------------------------------

const element = (tagName, properties, children) => ({
  type: 'element',
  tagName,
  properties,
  children,
})
const text = (value) => ({ type: 'text', value })

/** What each component of the site is in the help. One that is not here fails
 *  the build, so nothing goes missing unnoticed. */
const COMPONENTS = {
  'Callout': (node, children) => {
    const type = attribute(node, 'type') ?? 'info'
    return element(
      'div',
      { className: ['callout', `callout-${type}`] },
      children
    )
  },
  'Steps': (_, children) => {
    let step = 0
    for (const child of children) {
      if (child.tagName !== 'h3') continue
      step += 1
      if (!/^(step|option|\d)/i.test(hastText(child))) {
        child.children.unshift(text(`${step}. `))
      }
    }
    return element('div', { className: ['steps'] }, children)
  },
  'Tabs': (node, children) => {
    const titles = listAttribute(node, 'items')
    const tabs = children.filter((c) => c.type === 'element')
    tabs.forEach((tab, i) =>
      tab.children.unshift(sectionTitle(titles[i] ?? ''))
    )
    return tabs
  },
  'Tabs.Tab': (_, children) =>
    element('div', { className: ['section'] }, children),
  'FAQBox': (node, children) =>
    element('div', { className: ['section'] }, [
      sectionTitle(attribute(node, 'title') ?? ''),
      ...children,
    ]),
  'DocCards': (_, children) => element('ul', {}, children),
  'DocCard': (node, children, link) =>
    element('li', {}, [
      element('strong', {}, [
        link(attribute(node, 'href'), [text(attribute(node, 'title'))]),
      ]),
      text(' - '),
      ...children,
    ]),
  'Link': (node, children, link) => link(attribute(node, 'href'), children),
  // hh.exe folds nothing up: show the summary as a title over its content.
  'details': (_, children) =>
    element('div', { className: ['section'] }, children),
  'summary': (_, children) => ({ ...sectionTitle(''), children }),
  'a': (node, children, link) => {
    const href = attribute(node, 'href')
    return href
      ? link(href, children)
      : element('a', { id: attribute(node, 'id') }, children)
  },
  'div': (_, children) => element('div', {}, children),
  'kbd': (_, children) => element('kbd', {}, children),
  'br': () => element('br', {}, []),
}

/** Icons of the web page; the label they stand for is in the text beside them. */
const sectionTitle = (title) =>
  element('div', { className: ['section-title'] }, [text(title)])

const hastText = (node) =>
  node.type === 'text'
    ? node.value
    : (node.children ?? []).map(hastText).join('')

function render(page, pages, images) {
  const link = (url, children) => {
    const href = resolveLink(page, pages, url)
    const external = /^https?:/.test(href ?? '')
    // In a new window hh.exe hands the address to the user's browser.
    return element(
      'a',
      { href, target: external ? '_blank' : undefined },
      children
    )
  }
  const jsx = (state, node) => {
    const component = COMPONENTS[node.name]
    if (!component) {
      problems.push(`${page.file}: <${node.name}> has no help equivalent`)
      return undefined
    }
    return component(node, state.all(node), link)
  }
  const expression = (_, node) => {
    if (!/^\s*(\/\*[\s\S]*\*\/\s*)?$/.test(node.value)) {
      problems.push(
        `${page.file}: the expression {${node.value}} is not supported`
      )
    }
    return undefined
  }
  const processor = unified()
    .use(remarkRehype, {
      handlers: {
        mdxJsxFlowElement: jsx,
        mdxJsxTextElement: jsx,
        mdxFlowExpression: expression,
        mdxTextExpression: expression,
        mdxjsEsm: () => undefined,
        link: (state, node) => link(node.url, state.all(node)),
        image: (_, node) =>
          element(
            'img',
            { src: resolveImage(page, images, node.url), alt: node.alt ?? '' },
            []
          ),
      },
    })
    .use(rehypeStringify, { closeSelfClosing: false })
  const body = processor.stringify(processor.runSync(page.tree))
  return ascii(`<!DOCTYPE html>
<html>
<head>
<meta http-equiv="Content-Type" content="text/html; charset=windows-1252">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<title>${escapeHtml(page.title)}</title>
<link rel="stylesheet" type="text/css" href="${relativeTo(page, 'help.css')}">
</head>
<body>
<div id="page">
${body}
</div>
</body>
</html>
`)
}

const escapeHtml = (value) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('"', '&quot;')

/** hh.exe guesses the encoding of a page; numeric references leave it nothing
 *  to guess. Emoji selectors have no glyph in its engine. */
const ascii = (html) =>
  html
    .replace(/[\ufe0e\ufe0f\u200b]/g, '')
    .replace(/[^\x00-\x7f]/gu, (c) => `&#${c.codePointAt(0)};`)

// ---------------------------------------------------------------------------
// Contents and index
// ---------------------------------------------------------------------------

/** The contents pane and the index are read as ANSI and know no references. */
const plain = (value) =>
  value
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2192/g, '->')
    .replace(/[^\x20-\x7e]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()

const entry = (name, topic) =>
  `<LI><OBJECT type="text/sitemap"><param name="Name" value="${escapeHtml(plain(name))}">` +
  `${topic ? `<param name="Local" value="${topic}">` : ''}</OBJECT>`

/** The contents of one directory, in the order its _meta.json gives. */
function contents(dir, pages) {
  const meta = readMeta(dir)
  const names = new Set(
    readdirSync(join(pagesDir, dir), { withFileTypes: true })
      .filter((e) =>
        e.isDirectory() ? e.name !== '_assets' : e.name.endsWith('.mdx')
      )
      .map((e) => e.name.replace(/\.mdx$/, ''))
  )
  const lines = []
  let folder = false
  const item = (name, title) => {
    const path = `${dir}/${name}`
    const page = pages.get(`/${path}`.replace(/\/index$/, ''))
    if (existsSync(join(pagesDir, path)) && name !== 'index') {
      lines.push(entry(title ?? page?.title ?? name, page?.topic))
      lines.push('<UL>', ...contents(path, pages), '</UL>')
    } else {
      lines.push(entry(title ?? page.title, page.topic))
    }
  }
  for (const [name, value] of Object.entries(meta)) {
    const title = typeof value === 'string' ? value : value.title
    if (value.type === 'separator') {
      if (folder) lines.push('</UL>')
      lines.push(entry(title), '<UL>')
      folder = true
    } else if (names.delete(name)) {
      if (value.display !== 'hidden') item(name, title)
    } else {
      problems.push(`${dir}/_meta.json: ${name} has no page`)
    }
  }
  if (folder) lines.push('</UL>')
  // A page its _meta.json does not mention still has to be reachable.
  for (const name of [...names].sort()) {
    // The overview of a directory is what its folder itself opens.
    if (name !== 'index') item(name)
  }
  return lines
}

const sitemap = (lines) =>
  [
    '<!DOCTYPE HTML PUBLIC "-//IETF//DTD HTML//EN">',
    '<HTML><BODY>',
    ...lines,
    '</BODY></HTML>',
    '',
  ].join('\r\n')

function tableOfContents(pages) {
  const lines = ['<UL>']
  for (const { dir, title } of SECTIONS) {
    lines.push(entry(title, pages.get(`/${dir}`)?.topic))
    lines.push('<UL>', ...contents(dir, pages), '</UL>')
  }
  for (const { file, title } of PAGES) lines.push(entry(title, topicOf(file)))
  lines.push('</UL>')
  return sitemap(lines)
}

function keywordIndex(pages) {
  const entries = []
  for (const page of pages.values()) {
    entries.push([page.title, page.topic])
    for (const { depth, text: heading, id } of page.headings) {
      if (depth === 2 || depth === 3) {
        const name = heading.replace(/^(step\s+)?\d+[:.]\s*/i, '')
        entries.push([`${name} (${page.title})`, `${page.topic}#${id}`])
      }
    }
  }
  entries.sort(([a], [b]) =>
    plain(a).toLowerCase() < plain(b).toLowerCase() ? -1 : 1
  )
  return sitemap([
    '<UL>',
    ...entries.map(([name, topic]) => entry(name, topic)),
    '</UL>',
  ])
}

// ---------------------------------------------------------------------------
// Compilation
// ---------------------------------------------------------------------------

function findCompiler() {
  const runs = (command) =>
    !spawnSync(command, ['--help'], { stdio: 'ignore' }).error
  if (process.env.CHMCMD) return { command: process.env.CHMCMD }
  for (const command of ['chmcmd', 'chmcmd-3.2.2']) {
    if (runs(command)) return { command }
  }
  const workshop = join(
    process.env['ProgramFiles(x86)'] ?? process.env.ProgramFiles ?? '',
    'HTML Help Workshop',
    'hhc.exe'
  )
  if (process.platform === 'win32' && existsSync(workshop)) {
    return { command: workshop, workshop: true }
  }
  return undefined
}

function project(files) {
  // Contents, index, search and favorites tabs; expand, back, forward, home,
  // print and options buttons.
  const window = `"${TITLE}","toc.hhc","index.hhk","${DEFAULT_TOPIC}","${DEFAULT_TOPIC}",,,,,0x63520,280,0x10387e,[80,60,1180,820],,,,,,,0`
  return [
    '[OPTIONS]',
    'Compatibility=1.1 or later',
    'Compiled file=Jan.chm',
    'Contents file=toc.hhc',
    'Index file=index.hhk',
    `Default topic=${DEFAULT_TOPIC}`,
    'Default Window=main',
    'Display compile progress=No',
    'Full-text search=Yes',
    'Language=0x409 English (United States)',
    `Title=${TITLE}`,
    '',
    '[WINDOWS]',
    `main=${window}`,
    '',
    '[FILES]',
    ...files,
    '',
  ].join('\r\n')
}

function upToDate(sources) {
  if (!existsSync(output)) return false
  const built = statSync(output)
  // stub-tauri-resources.mjs leaves an empty file for compile-only runs.
  return (
    built.size > 0 &&
    sources.every((file) => statSync(file).mtimeMs < built.mtimeMs)
  )
}

async function main() {
  const files = [
    ...SECTIONS.flatMap(({ dir }) => walk(join(pagesDir, dir))),
    ...PAGES.map(({ file }) => join(pagesDir, file)),
  ]
  const sources = [...files, css, fileURLToPath(import.meta.url)]
  if (!process.argv.includes('--force') && upToDate(sources)) {
    console.log(`${relative(root, output)} is up to date.`)
    return
  }
  const compiler = findCompiler()
  if (!compiler) {
    const missing =
      'No CHM compiler found. Install Free Pascal (its chmcmd; on Debian and Ubuntu: ' +
      'apt install fp-utils) or HTML Help Workshop, or point CHMCMD at a chmcmd.'
    // The Windows build gets the file from another job. Empty is a stub.
    if (!existsSync(output) || !statSync(output).size) throw new Error(missing)
    console.warn(`${missing}\nKeeping the existing ${relative(root, output)}.`)
    return
  }

  const pages = new Map(
    files
      .map((file) => posixPath(relative(pagesDir, file)))
      .filter((file) => file.endsWith('.mdx') && !isHidden(file))
      .map(loadPage)
      .map((page) => [page.route, page])
  )
  const images = new Map()
  const written = ['help.css']
  rmSync(workDir, { recursive: true, force: true })
  mkdirSync(join(workDir, 'images'), { recursive: true })
  copyFileSync(css, join(workDir, 'help.css'))
  const write = (name, content) => {
    mkdirSync(dirname(join(workDir, name)), { recursive: true })
    writeFileSync(join(workDir, name), content, 'latin1')
  }
  for (const page of pages.values()) {
    write(page.topic, render(page, pages, images))
    written.push(page.topic)
  }
  write('toc.hhc', tableOfContents(pages))
  write('index.hhk', keywordIndex(pages))
  if (problems.length) {
    throw new Error(
      `${problems.length} problem(s) in the help:\n  ${problems.join('\n  ')}`
    )
  }
  await Promise.all(
    [...images].map(([name, source]) =>
      // An animation is shown by its first frame.
      sharp(source)
        .resize({ width: IMAGE_WIDTH, withoutEnlargement: true })
        .png({ palette: true, quality: 80, effort: 7 })
        .toFile(join(workDir, name))
    )
  )
  written.push(...images.keys())
  write(
    'Jan.hhp',
    project(
      written.map((name) =>
        compiler.workshop ? name.replaceAll('/', '\\') : name
      )
    )
  )

  const result = spawnSync(compiler.command, ['Jan.hhp'], {
    cwd: workDir,
    encoding: 'utf8',
  })
  const compiled = join(workDir, 'Jan.chm')
  // hhc.exe exits with 1 when it succeeds.
  if (result.status !== (compiler.workshop ? 1 : 0) || !existsSync(compiled)) {
    throw new Error(
      `${compiler.command} failed (${result.error?.message ?? result.status}):\n${result.stdout}${result.stderr}`
    )
  }
  mkdirSync(dirname(output), { recursive: true })
  copyFileSync(compiled, output)
  const size = (statSync(output).size / 1024 / 1024).toFixed(1)
  console.log(
    `${relative(root, output)}: ${pages.size} topics, ${images.size} images, ${size} MB`
  )
}

main().catch((error) => {
  console.error(error.message)
  process.exit(1)
})
