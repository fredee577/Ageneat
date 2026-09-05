import type { AdapterRegistry } from '../app/adapter-registry'
import type { AppError } from '../contracts/app-error'
import type { ScanReport, ScanResourceKind } from '../contracts/scan-result'
import type { NativeScanResult } from '../contracts/native-scan'
import type { AgentId } from '../domain/agent'
import type { NativeGateway, GatewayResult } from './ports/native-gateway'

export async function scanUserResourceStage(
  agentId: AgentId,
  kind: ScanResourceKind,
  adapterRegistry: AdapterRegistry,
  nativeGateway: NativeGateway,
): Promise<GatewayResult<ScanReport>> {
  const adapter = adapterRegistry.get(agentId)
  if (!adapter) {
    const error: AppError = { code: 'unsupported', params: { agentId } }
    return { ok: false, error }
  }

  const initialRequest = adapter.createUserScanRequest(kind)
  const requestedPaths = new Set(initialRequest.relativePaths)
  const result = await nativeGateway.scanUserResources(initialRequest)
  if (!result.ok) return result

  let scannedFiles = result.value

  for (let depth = 0; depth < 5; depth += 1) {
    const followUpRequest = adapter.createFollowUpUserScanRequest?.(kind, scannedFiles)
    if (!followUpRequest) break

    const relativePaths = followUpRequest.relativePaths.filter((path) => !requestedPaths.has(path))
    if (relativePaths.length === 0) break
    relativePaths.forEach((path) => requestedPaths.add(path))

    const followUpResult = await nativeGateway.scanUserResources({ relativePaths })
    if (!followUpResult.ok) return followUpResult
    scannedFiles = mergeNativeScanResults(scannedFiles, followUpResult.value)
  }

  return { ok: true, value: adapter.interpretUserScan(kind, scannedFiles) }
}

function mergeNativeScanResults(left: NativeScanResult, right: NativeScanResult): NativeScanResult {
  const files = new Map(left.files.map((file) => [file.sourcePath, file]))
  right.files.forEach((file) => files.set(file.sourcePath, file))

  return {
    files: [...files.values()].sort((first, second) => first.sourcePath.localeCompare(second.sourcePath)),
    skippedPaths: [...new Set([...left.skippedPaths, ...right.skippedPaths])].sort(),
  }
}
