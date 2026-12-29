import { createContext, createElement, useContext, type ReactNode } from 'react'

/**
 * Whether the message being rendered may load remote images. `MessageItem`
 * turns it off for a message an extension authored (see `authorship.ts`). A
 * context, not a prop: what reads it sits several components deep.
 */
export const RemoteImagesContext = createContext(true)

export const useRemoteImagesAllowed = (): boolean =>
  useContext(RemoteImagesContext)

/**
 * `node` with remote images allowed or not below it. A function, so a
 * component's existing JSX tree does not have to be re-indented into a
 * provider.
 */
export const withRemoteImages = (
  allowed: boolean,
  node: ReactNode
): ReactNode =>
  createElement(RemoteImagesContext.Provider, { value: allowed }, node)
