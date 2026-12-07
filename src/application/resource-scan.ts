import type { AdapterRegistry } from './ports/adapter-registry'
import type { AppError } from '../contracts/app-error'
import type { ScanKindFailure, ScanReport, ScanResourceKind } from '../contracts/scan-result'
import type { NativeScanRequest, NativeScanResult } from '../contracts/native-scan'
import type { AgentId } from '../domain/agent'
import type { NativeGateway, GatewayResult } from './ports/native-gateway'

export type ScanUserResourceStageResult =
  | { ok: true; value: ScanReport }
  | { ok: false; error: AppError; phase: ScanKindFailure['phase'] }

export async function scanUserResourceStage(
  agentId: AgentId,
  kind: ScanResourceKind,
  adapterRegistry: AdapterRegistry,
  nativeGateway: NativeGateway,
  purpose?: 'discovery',
): Promise<ScanUserResourceStageResult> {
  const adapter = adapterRegistry.get(agentId)
  if (!adapter) {
    const error: AppError = { code: 'unsupported', params: { agentId } }
    return { ok: false, error, phase: 'nativeScan' }
  }

  let initialRequest: NativeScanRequest
  try { initialRequest = adapter.createUserScanRequest(kind) }
  catch { return { ok: false, error: { code: 'scanFailed', params: {} }, phase: 'nativeScan' } }
  const requestedPaths = new Set(initialRequest.relativePaths)
  const requestedExactFilePaths = new Set(initialRequest.exactFilePaths ?? [])
  let result: GatewayResult<NativeScanResult>
  try { result = await nativeGateway.scanUserResources(initialRequest) }
  catch { return { ok: false, error: { code: 'scanFailed', params: {} }, phase: 'nativeScan' } }
  if (!result.ok) return { ok: false, error: result.error, phase: 'nativeScan' }

  let scannedFiles = result.value

  for (let iteration = 0; iteration < 5; iteration += 1) {
    let followUpRequest: NativeScanRequest | null | undefined
    try { followUpRequest = adapter.createFollowUpUserScanRequest?.(kind, scannedFiles, purpose) }
    catch { return { ok: false, error: { code: 'scanFailed', params: {} }, phase: 'interpret' } }
    if (!followUpRequest) break

    const relativePaths = followUpRequest.relativePaths.filter((path) => !requestedPaths.has(path))
    const exactFilePaths = (followUpRequest.exactFilePaths ?? [])
      .filter((path) => !requestedExactFilePaths.has(path))
    if (relativePaths.length === 0 && exactFilePaths.length === 0) break
    relativePaths.forEach((path) => requestedPaths.add(path))
    exactFilePaths.forEach((path) => requestedExactFilePaths.add(path))

    let followUpResult: GatewayResult<NativeScanResult>
    try { followUpResult = await nativeGateway.scanUserResources({ agentId, exactFilePaths, relativePaths }) }
    catch { return { ok: false, error: { code: 'scanFailed', params: {} }, phase: 'followUp' } }
    if (!followUpResult.ok) return { ok: false, error: followUpResult.error, phase: 'followUp' }
    scannedFiles = mergeNativeScanResults(scannedFiles, followUpResult.value)
  }

  try { return { ok: true, value: adapter.interpretUserScan(kind, scannedFiles) } }
  catch { return { ok: false, error: { code: 'scanFailed', params: {} }, phase: 'interpret' } }
}

function mergeNativeScanResults(left: NativeScanResult, right: NativeScanResult): NativeScanResult {
  const files = new Map(left.files.map((file) => [file.sourcePath, file]))
  right.files.forEach((file) => files.set(file.sourcePath, file))

  return {
    rootAvailable: left.rootAvailable && right.rootAvailable,
    files: [...files.values()].sort((first, second) => first.sourcePath.localeCompare(second.sourcePath)),
    skippedPaths: [...new Set([...left.skippedPaths, ...right.skippedPaths])].sort(),
    symlinkPaths: [...new Set([...(left.symlinkPaths ?? []), ...(right.symlinkPaths ?? [])])].sort(),
  }
}
