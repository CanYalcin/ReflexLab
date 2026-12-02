import { useEffect } from 'react'

const APP_NAME = 'Reflex Lab'

/** `<Page> · Reflex Lab`, or just the app name (D25). */
export const pageTitle = (title?: string | null): string => (title ? `${title} · ${APP_NAME}` : APP_NAME)

/** Sets the document title for the current page; the next page sets its own. */
export function usePageTitle(title?: string | null): void {
  useEffect(() => {
    document.title = pageTitle(title)
  }, [title])
}
