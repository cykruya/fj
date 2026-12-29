import { useCallback } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { route } from '@/constants/routes'
import { customProvider } from '@/constants/providers'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useTranslation } from '@/i18n/react-i18next-compat'

/** Adds what the Add Provider form holds, and opens the new provider's page. */
export function useCreateProvider() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { providers, addProvider } = useModelProvider()

  return useCallback(
    (
      name: string,
      baseUrl: string,
      apiKey: string,
      apiType: ProviderApiType
    ) => {
      if (
        providers.some((e) => e.provider.toLowerCase() === name.toLowerCase())
      ) {
        toast.error(t('common:providerAlreadyExists', { name }))
        return
      }
      addProvider(customProvider(name, baseUrl, apiKey, apiType))
      setTimeout(() => {
        navigate({
          to: route.settings.providers,
          params: { providerName: name },
        })
      }, 0)
    },
    [providers, addProvider, t, navigate]
  )
}
