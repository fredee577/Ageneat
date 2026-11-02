/// <reference types="vite/client" />
import { lazy, Suspense } from 'react'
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

// 独立构建开关；关闭时不加载工具模块，不影响业务诊断和窗口保存。 / Independent build switch; disabling skips tools without affecting diagnostics or window persistence.
export const devtoolEnabled = import.meta.env.DEV && import.meta.env.VITE_DEVTOOL !== 'false'
const Panel = devtoolEnabled ? lazy(() => import('./devtool-panel')) : null

export function Devtool(props: DevtoolProps) {
  if (!Panel) return null
  return <Suspense fallback={null}><Panel {...props} /></Suspense>
}
