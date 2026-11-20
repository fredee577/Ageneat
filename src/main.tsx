import { appUpdater, startAppUpdater } from './app/app-updater'
import { AppUpdateProvider } from './ui/features/updates/app-update-ui'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { PageScrollbars } from './ui/components/page-scrollbars'
import { AppShell } from './app/app-shell'
import './ui/i18n'
import './styles/index.css'

startAppUpdater()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppUpdateProvider updater={appUpdater}><AppShell /></AppUpdateProvider>
    <PageScrollbars enabled />
  </StrictMode>,
)
