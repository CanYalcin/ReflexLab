import type { MouseEvent } from 'react'
import { Link, NavLink, Route, Routes } from 'react-router'

import { RequireAuth } from './auth/RequireAuth'
import { AuthNav } from './components/AuthNav'
import { ThemeSelect } from './components/ThemeSelect'
import { LoginPage, RegisterPage } from './pages/AuthPages'
import { DashboardPage } from './pages/DashboardPage'
import { HistoryPage } from './pages/HistoryPage'
import { NotFoundPage } from './pages/NotFoundPage'
import { PlayPage } from './pages/PlayPage'
import { PrivacyPage } from './pages/PrivacyPage'
import { SessionDetailPage } from './pages/SessionDetailPage'
import { PageErrorBoundary } from './shell/PageErrorBoundary'
import { ScrollToTop } from './shell/ScrollToTop'

/** Moves focus to the page content without adding `#main` to the URL (the router owns the URL). */
function skipToContent(event: MouseEvent<HTMLAnchorElement>) {
  event.preventDefault()
  document.getElementById('main')?.focus()
}

export function App() {
  return (
    <>
      <a className="skip-link" href="#main" onClick={skipToContent}>
        Skip to content
      </a>
      <ScrollToTop />
      <header className="app-header">
        <span className="brand">ReflexTest</span>
        <nav aria-label="Main">
          <NavLink to="/" end>
            Dashboard
          </NavLink>
          <NavLink to="/play">Play</NavLink>
          <NavLink to="/history">History</NavLink>
        </nav>
        <AuthNav />
        <ThemeSelect />
      </header>
      <main id="main" tabIndex={-1}>
        <PageErrorBoundary>
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/play" element={<PlayPage />} />
            <Route
              path="/history"
              element={
                <RequireAuth>
                  <HistoryPage />
                </RequireAuth>
              }
            />
            <Route
              path="/history/:sessionId"
              element={
                <RequireAuth>
                  <SessionDetailPage />
                </RequireAuth>
              }
            />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </PageErrorBoundary>
      </main>
      <footer className="app-footer">
        <Link to="/privacy">Privacy</Link>
      </footer>
    </>
  )
}
