import { toast } from 'sonner'
import { getServiceHub } from '@/hooks/useServiceHub'
import { i18n } from '@/i18n/react-i18next-compat'

/**
 * The folder with the browser extension that Jan Browser MCP works through,
 * for "Load unpacked" in the browser. It ships with the app.
 */
export function browserExtensionFolder(): Promise<string> {
  return getServiceHub().core().invoke<string>('browser_extension_folder')
}

/** Shows that folder in the file manager. */
export async function showBrowserExtension(): Promise<void> {
  try {
    await getServiceHub()
      .opener()
      .revealItemInDir(await browserExtensionFolder())
  } catch (error) {
    console.error('Failed to show the browser extension:', error)
    toast.error(i18n.t('mcp-servers:browserExtension.openFailed'), {
      description: String(error),
    })
  }
}
