import { describe, expect, it } from 'vitest'
import { lowerCss } from '../../vite-plugins/chromium96'

/** The declarations of the rule with this selector, as minified. */
const rule = (css: string, selector: string) => {
  const start = css.indexOf(`${selector}{`)
  return start === -1
    ? undefined
    : css.slice(start + selector.length + 1, css.indexOf('}', start))
}

describe('CSS for Chromium 96', () => {
  it('turns layers into specificity', () => {
    const css = lowerCss(`
      @layer base { button, p::before { color: red } }
      @layer utilities { .flex { display: flex } }
      .mine:hover::after { color: blue }`)
    expect(css).not.toContain('@layer')
    expect(css).toContain(':where(button),:where(p):before{color:red}')
    expect(css).toContain('.flex{display:flex}')
    expect(css).toContain('.mine:hover:not(#\\#):after{color:#00f}')
  })

  it('refuses a layer it does not know the rank of', () => {
    expect(() => lowerCss('@layer other { a { color: red } }')).toThrow('other')
  })

  it('converts oklch to the colour a browser shows', () => {
    const convert = (color: string) =>
      rule(lowerCss(`@layer utilities{a{color:${color}}}`), 'a')
    // Tailwind's red-600, white and a translucent one.
    expect(convert('oklch(57.7% .245 27.325)')).toBe('color:#e7000b')
    expect(convert('oklch(1 0 0)')).toBe('color:#fff')
    expect(convert('oklch(1 0 0 / 10%)')).toBe('color:#ffffff1a')
  })

  it('refuses a colour it cannot convert', () => {
    expect(() => lowerCss('a{color:oklab(var(--l) 0 0)}')).toThrow('oklab')
  })

  it('replaces a mix with transparent by the channels of the variable', () => {
    const css = lowerCss(`
      :root { --primary: #f17455; --brand: var(--primary) }
      .dark { --primary: #ffffff80 }
      .a { color: var(--primary) }
      @supports (color: color-mix(in lab, red, red)) {
        .a { color: color-mix(in oklab, var(--brand) 40%, transparent) }
      }`)
    expect(css).not.toMatch(/color-mix|@supports/)
    expect(rule(css, ':root:not(#\\#)')).toContain('--primary-rgb:241 116 85')
    expect(rule(css, '.dark:not(#\\#)')).toContain('--primary-rgb:255 255 255')
    expect(rule(css, '.dark:not(#\\#)')).toContain('--primary-a:.502')
    expect(css).toContain('rgb(var(--brand-rgb)/calc(var(--brand-a,1)*.4))')
  })

  it('takes the share from a variable as well', () => {
    const css = lowerCss(`:root{--card:#fff}
      .s{--c:color-mix(in oklab,var(--card)var(--alpha),transparent)}`)
    expect(css).toContain(
      '--c:rgb(var(--card-rgb)/calc(var(--card-a,1)*var(--alpha)))'
    )
  })

  it('takes the main colour of a mix it cannot compute', () => {
    expect(
      lowerCss('a{color:color-mix(in srgb, var(--x) 80%, var(--y))}')
    ).toBe('a:not(#\\#){color:var(--x)}')
  })

  it('composes translate, rotate and scale into one transform', () => {
    const css = lowerCss(`
      .centre { translate: var(--tw-translate-x) var(--tw-translate-y) }
      .small { --tw-scale-x: 90%; scale: var(--tw-scale-x) var(--tw-scale-x) }
      .turned { rotate: 45deg }
      .flat { rotate: none }`)
    expect(css).not.toMatch(/[;{](translate|rotate|scale):/)
    expect(css).toContain(
      '--tf-translate:translate(var(--tw-translate-x),var(--tw-translate-y))'
    )
    expect(css).toContain('--tw-scale-x:.9')
    expect(css).toContain('--tf-rotate:rotate(45deg)')
    expect(css).toContain('--tf-rotate:initial')
  })

  it('keeps the static parts while an animation sets transform', () => {
    const css = lowerCss('@keyframes spin { to { transform: rotate(1turn) } }')
    expect(css).toMatch(/var\(--tf-translate, \).*rotate\(1turn\)/)
  })

  it('writes empty fallbacks the way it reads them', () => {
    const css = lowerCss('a { filter: var(--blur,) var(--sepia,) }')
    expect(css).toContain('var(--blur, )var(--sepia, )')
  })

  it('uses the viewport units it knows', () => {
    expect(lowerCss('@layer utilities{.h{height:calc(100dvh - 1rem)}}')).toBe(
      '.h{height:calc(100vh - 1rem)}'
    )
  })
})
