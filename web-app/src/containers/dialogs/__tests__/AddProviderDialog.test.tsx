import '@testing-library/jest-dom/vitest'
import { existsSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PROVIDER_PRESETS } from '@/constants/providers'

const t = (key: string) => key
vi.mock('@/i18n/react-i18next-compat', () => ({ useTranslation: () => ({ t }) }))

import { AddProviderDialog } from '../AddProviderDialog'

describe('AddProviderDialog', () => {
  it('labels the name field like the other fields', () => {
    render(
      <AddProviderDialog onCreateProvider={vi.fn()}>
        <button>open</button>
      </AddProviderDialog>
    )
    fireEvent.click(screen.getByText('open'))
    expect(screen.getByLabelText('provider:nameLabel')).toBe(
      screen.getByTestId('provider-name-input')
    )
  })

  describe('presets', () => {
    const open = () => {
      const onCreateProvider = vi.fn()
      render(
        <AddProviderDialog onCreateProvider={onCreateProvider}>
          <button>open</button>
        </AddProviderDialog>
      )
      fireEvent.click(screen.getByText('open'))
      return onCreateProvider
    }
    const choose = async (name: string) => {
      const user = userEvent.setup({ pointerEventsCheck: 0 })
      await user.click(screen.getByTestId('provider-preset-trigger'))
      await user.click(await screen.findByRole('menuitem', { name }))
    }
    const field = (id: 'name' | 'base-url' | 'api-key') =>
      screen.getByTestId(`provider-${id}-input`)
    const type = (id: 'name' | 'base-url' | 'api-key', value: string) =>
      fireEvent.change(field(id), { target: { value } })

    it('lists every preset', async () => {
      open()
      await userEvent
        .setup({ pointerEventsCheck: 0 })
        .click(screen.getByTestId('provider-preset-trigger'))

      expect(
        (await screen.findAllByRole('menuitem')).map((item) => item.textContent)
      ).toEqual(PROVIDER_PRESETS.map((preset) => preset.name))
    })

    it('fills the form and creates nothing by itself', async () => {
      const onCreateProvider = open()
      type('api-key', 'sk-mine')
      await choose('Anthropic')

      expect(field('name')).toHaveValue('Anthropic')
      expect(field('base-url')).toHaveValue('https://api.anthropic.com/v1')
      expect(
        screen.getByRole('radio', { name: 'provider:apiTypeAnthropic' })
      ).toBeChecked()
      // The key is the user's; a preset neither knows nor clears it.
      expect(field('api-key')).toHaveValue('sk-mine')
      expect(onCreateProvider).not.toHaveBeenCalled()
    })

    it('replaces what an earlier preset filled in', async () => {
      open()
      await choose('Anthropic')
      await choose('Groq')

      expect(field('name')).toHaveValue('Groq')
      expect(field('base-url')).toHaveValue('https://api.groq.com/openai/v1')
      expect(
        screen.getByRole('radio', { name: 'provider:apiTypeOpenAI' })
      ).toBeChecked()
    })

    it('submits what the form holds, not what the preset said', async () => {
      const onCreateProvider = open()
      await choose('OpenAI')
      type('name', ' Office proxy ')
      type('base-url', 'http://10.0.0.5:8080/v1/')
      type('api-key', 'sk-mine')
      fireEvent.click(
        screen.getByRole('radio', { name: 'provider:apiTypeAnthropic' })
      )
      fireEvent.click(screen.getByTestId('add-provider-submit'))

      expect(onCreateProvider).toHaveBeenCalledTimes(1)
      expect(onCreateProvider).toHaveBeenCalledWith(
        'Office proxy',
        'http://10.0.0.5:8080/v1',
        'sk-mine',
        'anthropic'
      )
    })

    it('still asks for a key', async () => {
      open()
      await choose('OpenAI')
      expect(screen.getByTestId('add-provider-submit')).toBeDisabled()
    })
  })

  // Pure data, checked here because nothing else reads it.
  it.each(PROVIDER_PRESETS)('ships a usable preset for $name', (preset) => {
    expect(new URL(preset.baseUrl).protocol).toBe('https:')
    expect(preset.baseUrl).not.toMatch(/\/$/)
    expect(['openai', 'anthropic']).toContain(preset.apiType)
    expect(existsSync(`public${preset.logo}`)).toBe(true)
  })
})
