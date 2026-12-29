import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const FOLDER = 'C:\\Jan\\resources\\browser-extension\\unpacked'
const { invoke, revealItemInDir } = vi.hoisted(() => ({
  invoke: vi.fn(),
  revealItemInDir: vi.fn(),
}))

vi.mock('@/hooks/useServiceHub', () => ({
  getServiceHub: () => ({
    core: () => ({ invoke }),
    opener: () => ({ revealItemInDir }),
  }),
}))
vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  i18n: { t: (key: string) => key },
}))

import JanBrowserExtensionDialog from '../JanBrowserExtensionDialog'

describe('JanBrowserExtensionDialog', () => {
  beforeEach(() => {
    invoke.mockReset().mockResolvedValue(FOLDER)
    revealItemInDir.mockReset().mockResolvedValue(undefined)
  })

  it('offers the extension that ships with the app, not a store', async () => {
    render(
      <JanBrowserExtensionDialog open onOpenChange={vi.fn()} state="not_installed" />
    )
    expect(await screen.findByText(FOLDER)).toBeInTheDocument()
    expect(invoke).toHaveBeenCalledWith('browser_extension_folder')

    await userEvent.click(
      screen.getByRole('button', { name: /notInstalled\.showFolder/ })
    )
    expect(revealItemInDir).toHaveBeenCalledWith(FOLDER)
  })
})
