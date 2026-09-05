import { invoke } from '@tauri-apps/api/core'
import type { NativeGateway, GatewayResult } from '../application/ports/native-gateway'
import type { AgentDiscoveryRequest, AgentDiscoveryResult } from '../contracts/agent-discovery'
import type { AppError } from '../contracts/app-error'
import type { NativeScanRequest, NativeScanResult } from '../contracts/native-scan'
import type { LocalFileReference } from '../contracts/local-file-action'

function isAppError(value: unknown): value is AppError {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Partial<AppError>
  return typeof candidate.code === 'string' && typeof candidate.params === 'object' && candidate.params !== null
}

function toAppError(reason: unknown): AppError {
  if (isAppError(reason)) return reason
  return { code: 'unknown', params: {} }
}

export class TauriNativeGateway implements NativeGateway {
  async discoverAgents(request: AgentDiscoveryRequest): Promise<GatewayResult<AgentDiscoveryResult>> {
    try {
      const value = await invoke<AgentDiscoveryResult>('discover_agents', { request })
      return { ok: true, value }
    } catch (reason) {
      return { ok: false, error: toAppError(reason) }
    }
  }

  async scanUserResources(request: NativeScanRequest): Promise<GatewayResult<NativeScanResult>> {
    try {
      const value = await invoke<NativeScanResult>('scan_user_resources', { request })
      return { ok: true, value }
    } catch (reason) {
      return { ok: false, error: toAppError(reason) }
    }
  }

  async revealLocalFile(reference: LocalFileReference): Promise<GatewayResult<void>> {
    try {
      await invoke('reveal_local_file', { reference })
      return { ok: true, value: undefined }
    } catch (reason) {
      return { ok: false, error: toAppError(reason) }
    }
  }

  async openLocalFile(reference: LocalFileReference): Promise<GatewayResult<void>> {
    try {
      await invoke('open_local_file', { reference })
      return { ok: true, value: undefined }
    } catch (reason) {
      return { ok: false, error: toAppError(reason) }
    }
  }
}
