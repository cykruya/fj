type ModelLike = {
  id: string
  embedding?: boolean
  capabilities?: string[]
}

type ProviderLike = {
  models?: ModelLike[]
}

/**
 * An embedding model cannot answer a message. Jan installs one on its own during
 * first-run setup, so counting it would end onboarding before the user has any
 * model to chat with.
 */
function isChatCapable(model: ModelLike): boolean {
  return !model.embedding && !model.capabilities?.includes('embeddings')
}

/**
 * Whether the user can actually send a message through this provider, which
 * takes a model: imported for the local engine, listed or added for a custom
 * endpoint.
 */
export function isProviderUsable(provider: ProviderLike): boolean {
  return (provider.models ?? []).some(isChatCapable)
}

/**
 * The gate that decides whether onboarding is still required. Shared so the
 * setup route and the post-setup nudge cannot drift apart.
 */
export function hasUsableProvider(providers: ProviderLike[]): boolean {
  return (providers ?? []).some(isProviderUsable)
}
