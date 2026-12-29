import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { VisuallyHidden } from '@radix-ui/react-visually-hidden'
import { Button } from '@/components/ui/button'
import { IconFolder, IconLoader2 } from '@tabler/icons-react'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { useCallback, useEffect, useState } from 'react'
import {
  browserExtensionFolder,
  showBrowserExtension,
} from '@/lib/browserExtension'

export type JanBrowserExtensionDialogState =
  | 'closed'
  | 'checking'
  | 'not_installed'

interface JanBrowserExtensionDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  state: JanBrowserExtensionDialogState
  onCancel?: () => void
}

export default function JanBrowserExtensionDialog({
  open,
  onOpenChange,
  state,
  onCancel,
}: JanBrowserExtensionDialogProps) {
  const { t } = useTranslation()

  const [folder, setFolder] = useState('')

  useEffect(() => {
    if (!open || state !== 'not_installed') return
    browserExtensionFolder().then(setFolder, (error) =>
      console.error('Failed to find the browser extension:', error)
    )
  }, [open, state])

  const handleCancel = useCallback(() => {
    if (onCancel) {
      onCancel()
    } else {
      onOpenChange(false)
    }
  }, [onCancel, onOpenChange])

  const renderContent = () => {
    switch (state) {
      case 'checking':
        return (
          <>
            <VisuallyHidden>
              <DialogTitle>{t('mcp-servers:browserExtension.connecting.checking')}</DialogTitle>
            </VisuallyHidden>
            <div className="flex items-center justify-center py-8">
              <div className="flex flex-col items-center justify-center gap-3">
                <IconLoader2 className="size-8 text-muted-foreground animate-spin origin-center" />
                <p className="text-sm text-muted-foreground">{t('mcp-servers:browserExtension.connecting.checking')}</p>
              </div>
            </div>
          </>
        )

      case 'not_installed':
        return (
          <>
            <DialogHeader>
              <DialogTitle>{t('mcp-servers:browserExtension.notInstalled.title')}</DialogTitle>
              <DialogDescription className="mt-1 text-muted-foreground">
                {t('mcp-servers:browserExtension.notInstalled.description')}
              </DialogDescription>
            </DialogHeader>

            <ol className="list-decimal space-y-2 pl-5 text-sm">
              <li>{t('mcp-servers:browserExtension.notInstalled.openPage')}</li>
              <li>{t('mcp-servers:browserExtension.notInstalled.developerMode')}</li>
              <li>
                {t('mcp-servers:browserExtension.notInstalled.loadUnpacked')}
                {folder && (
                  <code className="mt-1 block select-all break-all rounded bg-secondary px-2 py-1 text-xs">
                    {folder}
                  </code>
                )}
              </li>
              <li>{t('mcp-servers:browserExtension.notInstalled.turnOn')}</li>
            </ol>

            <DialogFooter className="flex gap-2 sm:justify-end">
              <Button
                variant="ghost"
                size="sm"
                onClick={handleCancel}
              >
                {t('common:cancel')}
              </Button>
              <Button
                size="sm"
                onClick={showBrowserExtension}
                className="gap-2"
              >
                <IconFolder className="size-4" />
                {t('mcp-servers:browserExtension.notInstalled.showFolder')}
              </Button>
            </DialogFooter>
          </>
        )

      default:
        return null
    }
  }

  const handleOpenChange = useCallback((newOpen: boolean) => {
    if (!newOpen) {
      handleCancel()
    } else {
      onOpenChange(newOpen)
    }
  }, [handleCancel, onOpenChange])

  return (
    <Dialog open={open && state !== 'closed'} onOpenChange={handleOpenChange}>
      <DialogContent showCloseButton={false}>
        {renderContent()}
      </DialogContent>
    </Dialog>
  )
}
