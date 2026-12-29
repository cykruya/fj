import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ invoke: vi.fn(), error: vi.fn() }))
vi.mock('@/hooks/useServiceHub', () => ({
  getServiceHub: () => ({ core: () => ({ invoke: h.invoke }) }),
}))
vi.mock('sonner', () => ({ toast: { error: h.error } }))

import { openHelp } from '../help'
import { i18n } from '@/i18n/react-i18next-compat'

describe('openHelp', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.invoke.mockResolvedValue(undefined)
  })

  it('opens the shipped help file, at a topic or at its first page', async () => {
    await openHelp('desktop/quickstart.html')
    expect(h.invoke).toHaveBeenLastCalledWith('open_help', {
      topic: 'desktop/quickstart.html',
    })
    await openHelp()
    expect(h.invoke).toHaveBeenLastCalledWith('open_help', { topic: undefined })
    expect(h.error).not.toHaveBeenCalled()
  })

  it('says why when it cannot be opened', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.invoke.mockRejectedValue('Jan.chm is missing')
    await openHelp()
    expect(h.error).toHaveBeenCalledWith(i18n.t('common:helpOpenFailed'), {
      description: 'Jan.chm is missing',
    })
    log.mockRestore()
  })
})
