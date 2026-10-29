import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { PageScrollbars } from './ui/components/page-scrollbars'
import { AppShell } from './app/app-shell'
import './ui/i18n'
import './styles/index.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppShell />
    <PageScrollbars enabled />
  </StrictMode>,
)
