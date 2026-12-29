import { getProviderLogo, getProviderTitle } from '@/lib/utils'

const ProvidersAvatar = ({ provider }: { provider: ProviderObject }) => {
  const logo = getProviderLogo(provider)
  return (
    <>
      {logo === undefined ? (
        <div className="flex size-4.5 rounded-full border items-center justify-center">
          <p className="text-xs leading-0 capitalize">
            {getProviderTitle(provider).charAt(0)}
          </p>
        </div>
      ) : (
        <img
          src={logo}
          alt={`${provider.provider} - Logo`}
          className="size-4.5 object-contain rounded-full"
          style={{
            imageRendering: '-webkit-optimize-contrast',
          }}
          loading="eager"
          decoding="sync"
          draggable={false}
        />
      )}
    </>
  )
}

export default ProvidersAvatar
