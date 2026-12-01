import { NavLink, Route, Routes } from 'react-router'

import {
  DashboardPage,
  HistoryPage,
  LoginPage,
  NotFoundPage,
  RegisterPage,
  SessionDetailPage,
} from './pages/placeholders'
import { PlayPage } from './pages/PlayPage'

export function App() {
  return (
    <>
      <header className="app-header">
        <span className="brand">Reflex Lab</span>
        <nav>
          <NavLink to="/" end>
            Dashboard
          </NavLink>
          <NavLink to="/play">Play</NavLink>
          <NavLink to="/history">History</NavLink>
          <NavLink to="/login">Log in</NavLink>
        </nav>
      </header>
      <main>
        <Routes>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/play" element={<PlayPage />} />
          <Route path="/history" element={<HistoryPage />} />
          <Route path="/history/:sessionId" element={<SessionDetailPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </main>
    </>
  )
}
