import { toast } from 'sonner'
import { getServiceHub } from '@/hooks/useServiceHub'
import { i18n } from '@/i18n/react-i18next-compat'

/**
 * Opens the help file that ships with the app, at `topic` (a page inside the
 * file, e.g. `desktop/quickstart.html`) or at its first page.
 */
export async function openHelp(topic?: string): Promise<void> {
  try {
    await getServiceHub().core().invoke('open_help', { topic })
  } catch (error) {
    console.error('Failed to open the help file:', error)
    toast.error(i18n.t('common:helpOpenFailed'), { description: String(error) })
  }
}
