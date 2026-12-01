import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'

import { App } from './App'
import { authStore } from './auth/authStore'
import { playSession } from './game/playSession'
import './index.css'

// Page-lifetime state, started once outside React (StrictMode cannot double it):
// restore a pending submission before the first render, so the play page knows whether to mount
// the game, then ask the server who is logged in (D22, D23).
playSession.start()
void authStore.load()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
