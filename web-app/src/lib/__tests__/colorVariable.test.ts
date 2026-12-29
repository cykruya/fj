import { expect, it } from 'vitest'
import { setColorVariable } from '../colorVariable'

it('sets the channels along with the colour', () => {
  setColorVariable('--primary', '#f17455')
  const { style } = document.documentElement
  expect(style.getPropertyValue('--primary')).toBe('#f17455')
  expect(style.getPropertyValue('--primary-rgb')).toBe('241 116 85')
})
