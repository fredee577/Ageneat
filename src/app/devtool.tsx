/// <reference types="vite/client" />
import { lazy, Suspense, useEffect, useState } from 'react'
import type { NativeGateway } from '../application/ports/native-gateway'

export interface DevtoolProps {
  onToggleLocale: () => Promise<boolean>
  gateway: NativeGateway
  backupId: string | null
  windowSize: { width: number; height: number }
  onBackupRestored: () => void
  onEnterDaily: () => void
  onReturnToInitialization: () => void
}

// 正式构建不包含工具面板；环境开关仅控制开发时的初始可见性。 / Exclude tools from production; the environment flag controls initial development visibility only.
export const devtoolEnabled = import.meta.env.DEV
const Panel = devtoolEnabled ? lazy(() => import('./devtool-panel')) : null

export function Devtool(props: DevtoolProps) {
  const [visible, setVisible] = useState(import.meta.env.VITE_DEVTOOL !== 'false')
  useEffect(() => {
    if (!devtoolEnabled) return
    const toggle = (event: KeyboardEvent) => {
      if (!event.metaKey || !event.shiftKey || event.ctrlKey || event.altKey || event.code !== 'KeyT' || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) setVisible(current => !current)
    }
    window.addEventListener('keydown', toggle, true)
    return () => window.removeEventListener('keydown', toggle, true)
  }, [])
  if (!Panel || !visible) return null
  return <Suspense fallback={null}><Panel {...props} /></Suspense>
}
