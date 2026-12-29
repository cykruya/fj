/**
 * Sets a CSS colour variable to a `#rrggbb` value, together with the channels
 * that the built CSS reads for `bg-primary/10` and the like
 * (vite-plugins/chromium96.ts).
 */
export function setColorVariable(name: `--${string}`, hex: string) {
  const { style } = document.documentElement
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  style.setProperty(name, hex)
  style.setProperty(`${name}-rgb`, channels.join(' '))
}
