import { transform } from 'lightningcss'
import postcss, {
  list,
  type Container,
  type Declaration,
  type Root,
  type Rule,
} from 'postcss'
import type { Plugin } from 'vite'

/**
 * The installer carries WebView2 96, and Tailwind 4 writes CSS for Chromium 111
 * and later: without this the app has no layout (`@layer`), no colours
 * (`oklch`), and centred dialogs off-centre (`translate`).
 *
 * Runs over the finished stylesheets, so it also covers what comes with
 * packages. Newer browsers render the result the same way. Left alone, because
 * their absence is only cosmetic: `:has()`, container queries, `field-sizing`.
 */
export function cssForChromium96(): Plugin {
  return {
    name: 'css-for-chromium-96',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      for (const asset of Object.values(bundle)) {
        if (asset.type !== 'asset' || !asset.fileName.endsWith('.css')) continue
        asset.source = lowerCss(String(asset.source))
      }
    },
  }
}

export function lowerCss(css: string): string {
  const root = postcss.parse(css)
  lowerLayers(root)
  lowerColors(root)
  lowerTransforms(root)
  root.walkDecls((decl) => {
    // The window is never covered by a browser toolbar, so these are all equal.
    decl.value = decl.value.replace(/(\d)[dsl]v([hw])\b/g, '$1v$2')
    decl.value = decl.value.replace(/ in (oklab|oklch|lab|srgb)\b/g, '')
  })
  const { code } = transform({
    filename: 'app.css',
    code: Buffer.from(root.toString()),
    targets: { chrome: 96 << 16 },
    minify: true,
  })
  // An empty fallback has to be a space there, which the minifier drops.
  return code.toString().replace(/(var\(--[\w-]+,)\)/g, '$1 )')
}

const isKeyframe = (node: Container) =>
  node.parent?.type === 'atrule' &&
  /keyframes$/.test((node.parent as unknown as { name: string }).name)

/**
 * Without `@layer`, specificity has to say what the layers said: Tailwind's
 * resets lose to everything, and CSS outside a layer beats the utilities.
 * Styles that scripts add at run time are not touched, so the resets go down to
 * zero instead of everything else going up.
 */
function lowerLayers(root: Root) {
  const layered = new Set<Rule>()
  root.walkAtRules('layer', (layer) => {
    if (layer.nodes && !/^(properties|theme|base|components|utilities)$/.test(layer.params)) {
      throw new Error(`Unknown CSS layer: ${layer.params}`)
    }
    const isReset = /^(properties|theme|base)$/.test(layer.params)
    layer.walkRules((rule) => {
      layered.add(rule)
      if (isReset && !isKeyframe(rule)) {
        rule.selectors = rule.selectors.map((selector) => {
          const { element, pseudo } = splitPseudoElement(selector)
          return element ? `:where(${element})${pseudo}` : pseudo
        })
      }
    })
    layer.replaceWith(layer.nodes ?? [])
  })
  root.walkRules((rule) => {
    if (layered.has(rule) || isKeyframe(rule)) return
    rule.selectors = rule.selectors.map((selector) => {
      const { element, pseudo } = splitPseudoElement(selector)
      return `${element}:not(#\\#)${pseudo}`
    })
  })
}

/** Nothing may follow a pseudo-element, nor may `:where()` contain one. */
function splitPseudoElement(selector: string) {
  const start = selector.search(
    /::[\w-]+(?:\([^()]*\))?(?::[\w-]+)*$|:(?:before|after|first-line|first-letter)$/
  )
  return start === -1
    ? { element: selector, pseudo: '' }
    : { element: selector.slice(0, start), pseudo: selector.slice(start) }
}

const OKLCH =
  /\boklch\(\s*([\d.]+)(%?)\s+([\d.]+)(%?)\s+(-?[\d.]+)(?:deg)?\s*(?:\/\s*([\d.]+)(%?)\s*)?\)/g
const NEEDS_COLOR_MIX = /^\(\s*color:\s*color-mix\(in lab,\s*red,\s*red\)\s*\)$/

/**
 * `color-mix(in oklab, var(--x) 40%, transparent)` is how Tailwind writes
 * `x/40`. It becomes `rgb(var(--x-rgb) / 40%)`, so every colour variable used
 * that way gets a companion holding its channels. Code that sets such a
 * variable at run time sets the companion too, see `setColorVariable`.
 */
function lowerColors(root: Root) {
  root.walkAtRules('supports', (rule) => {
    if (NEEDS_COLOR_MIX.test(rule.params)) rule.replaceWith(rule.nodes ?? [])
  })
  root.walkDecls((decl) => {
    decl.value = decl.value.replace(OKLCH, oklchToHex)
    if (/\b(ok)?(lab|lch)\(/.test(decl.value)) {
      throw new Error(`Chromium 96 cannot read ${decl.prop}: ${decl.value}`)
    }
  })

  // With the original values: the loop below rewrites them.
  const declarations = new Map<string, { decl: Declaration; value: string }[]>()
  root.walkDecls(/^--/, (decl) => {
    const all = declarations.get(decl.prop) ?? []
    declarations.set(decl.prop, [...all, { decl, value: decl.value }])
  })
  const companions = new Set<string>()
  const addCompanions = (name: string): boolean => {
    if (companions.has(name)) return true
    const decls = declarations.get(name)
    if (!decls) return false
    companions.add(name)
    for (const { decl, value } of decls) {
      const color = channels(value, addCompanions)
      if (!color) continue
      decl.after({ prop: `${name}-a`, value: color.alpha })
      decl.after({ prop: `${name}-rgb`, value: color.rgb })
    }
    return true
  }

  root.walkDecls((decl) => {
    if (decl.value.includes('color-mix(')) {
      decl.value = replaceMixes(decl.value, addCompanions)
    }
  })
}

type Channels = { rgb: string; alpha: string }

/** The channels of a colour: a literal, a variable, or one made transparent. */
function channels(
  value: string,
  known: (variable: string) => boolean
): Channels | undefined {
  const color = value.trim()
  const variable = /^var\((--[\w-]+)\)$/.exec(color)?.[1]
  if (variable) {
    return known(variable)
      ? { rgb: `var(${variable}-rgb)`, alpha: `var(${variable}-a,1)` }
      : undefined
  }
  const mix = parseMix(color)
  if (mix) {
    const base = mix.over === 'transparent' && channels(mix.color, known)
    return base ? { ...base, alpha: times(base.alpha, mix.share) } : undefined
  }
  const hex = /^#[\da-f]{3,8}$|^[a-z]+$|^rgba?\(/i.test(color) && toHex(color)
  if (!hex || !hex.startsWith('#')) return undefined
  const [r, g, b, a = 255] = (hex.match(/[\da-f]{2}/gi) ?? []).map((pair) =>
    parseInt(pair, 16)
  )
  return { rgb: `${r} ${g} ${b}`, alpha: String(+(a / 255).toFixed(3)) }
}

const times = (alpha: string, share: string) =>
  alpha === '1' ? share : `calc(${alpha} * ${share})`

/** `color-mix(in <space>, <color> <share>%, <over>)` */
function parseMix(value: string) {
  const inner = /^color-mix\((.*)\)$/s.exec(value)?.[1]
  if (!inner) return undefined
  const [, first = '', over = ''] = list.comma(inner)
  const parts = /^(.*?)\s*([\d.]+)%$/s.exec(first)
  if (!parts) return undefined
  return { color: parts[1], share: String(+parts[2] / 100), over: over.trim() }
}

function replaceMixes(
  value: string,
  known: (variable: string) => boolean
): string {
  const start = value.indexOf('color-mix(')
  if (start === -1) return value
  let end = start + 'color-mix('.length
  for (let depth = 1; depth > 0; end++) {
    if (end >= value.length) throw new Error(`Unbalanced color-mix: ${value}`)
    if (value[end] === '(') depth++
    if (value[end] === ')') depth--
  }
  const whole = value.slice(start, end)
  const mixed = channels(whole, known)
  const replacement = mixed
    ? `rgb(${mixed.rgb} / ${mixed.alpha})`
    : // Two colours, or one only known at run time: the first is the main one.
      (parseMix(whole)?.color ?? 'currentcolor')
  return (
    value.slice(0, start) + replacement + replaceMixes(value.slice(end), known)
  )
}

/** Out of range channels are cut off, which is also what Chromium does. */
function oklchToHex(_: string, ...groups: (string | undefined)[]): string {
  const share = (n = '1', percent = '') => (percent ? +n / 100 : +n)
  const [l, lUnit, c, cUnit, h, a, aUnit] = groups
  const lightness = share(l, lUnit)
  const chroma = cUnit ? +(c ?? 0) * 0.004 : +(c ?? 0)
  const hue = (+(h ?? 0) * Math.PI) / 180
  const [A, B] = [chroma * Math.cos(hue), chroma * Math.sin(hue)]
  const L = (lightness + 0.3963377774 * A + 0.2158037573 * B) ** 3
  const M = (lightness - 0.1055613458 * A - 0.0638541728 * B) ** 3
  const S = (lightness - 0.0894841775 * A - 1.291485548 * B) ** 3
  const rgb = [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ].map((v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055))
  const bytes = a === undefined ? rgb : [...rgb, share(a, aUnit)]
  return `#${bytes
    .map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255))
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')}`
}

/** Any literal colour as #rrggbb or #rrggbbaa; other words come back as is. */
function toHex(color: string): string {
  const { code } = transform({
    filename: 'color.css',
    code: Buffer.from(`a{background:${color} url(x)}`),
    targets: { chrome: 96 << 16 },
    minify: true,
  })
  const hex = /#([\da-f]{3,8})\b/i.exec(code.toString())?.[1]
  if (!hex) return NAMED[color.toLowerCase()] ?? color
  const long = hex.length < 6 ? hex.replace(/./g, '$&$&') : hex
  return `#${long.toLowerCase()}`
}

/** The names lightningcss prefers to their hex form. */
const NAMED: Record<string, string> = { red: '#ff0000' }

const PARTS = ['translate', 'rotate', 'scale'] as const
const TRANSFORM = [...PARTS, 'transform']
  .map((part) => `var(--tf-${part},)`)
  .join(' ')

/**
 * `translate`, `rotate` and `scale` are properties of their own from Chromium
 * 104. Each becomes a variable, and one `transform` puts them together in the
 * order the standard gives them.
 */
function lowerTransforms(root: Root) {
  // Percentages are allowed in the `scale` property, not in `scale()`.
  root.walkDecls(/^(--tw-scale-[xyz]|scale)$/, (decl) => {
    decl.value = decl.value.replace(/(-?[\d.]+)%/g, (_, n) => String(+n / 100))
  })

  let used = false
  root.walkDecls(/^(translate|rotate|scale|transform)$/, (decl) => {
    const rule = decl.parent
    if (rule?.type !== 'rule' || decl.value.includes('--tf-')) return
    used = true
    const value = asFunction(decl.prop, decl.value)
    if (isKeyframe(rule)) {
      // Animations replace `transform` as a whole, so they repeat the rest.
      const rest = TRANSFORM.replace(`var(--tf-${decl.prop},)`, value)
      decl.replaceWith({ prop: 'transform', value: rest })
      return
    }
    decl.replaceWith(
      {
        prop: `--tf-${decl.prop}`,
        value: value || 'initial',
        important: decl.important,
      },
      { prop: 'transform', value: TRANSFORM, important: decl.important }
    )
  })

  if (!used) return
  // Not inherited, or children would repeat what their parent does.
  for (const part of [...PARTS, 'transform']) {
    root.append(
      postcss.parse(`@property --tf-${part}{syntax:"*";inherits:false}`)
    )
  }
}

function asFunction(prop: string, value: string): string {
  if (value === 'none') return ''
  if (prop === 'transform') return value
  // Minified, `var(--x)var(--y)` has no space between the two.
  const args = list.space(value.replace(/\)(?=[\w-])/g, ') '))
  if (prop === 'rotate') {
    if (args.length !== 1) throw new Error(`rotate: ${value}`)
    return `rotate(${value})`
  }
  return `${prop}${args.length === 3 ? '3d' : ''}(${args.join(',')})`
}
