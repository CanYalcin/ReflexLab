import { useEffect } from 'react'

// The public product name (D27). The codebase, repository and Unity project stay ReflexLab.
const APP_NAME = 'ReflexTest'

/** `<Page> · ReflexTest`, or just the app name (D25). */
export const pageTitle = (title?: string | null): string => (title ? `${title} · ${APP_NAME}` : APP_NAME)

/** Sets the document title for the current page; the next page sets its own. */
export function usePageTitle(title?: string | null): void {
  useEffect(() => {
    document.title = pageTitle(title)
  }, [title])
}
