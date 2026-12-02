import { Link } from 'react-router'

import { usePageTitle } from '../shell/pageTitle'

export function NotFoundPage() {
  usePageTitle('Page not found')
  return (
    <section>
      <h1>Page not found</h1>
      <p>
        <Link to="/">Go to the dashboard</Link>
      </p>
    </section>
  )
}
