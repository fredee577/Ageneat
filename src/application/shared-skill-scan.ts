import type { ResourceSourceRegistry } from '../app/resource-source-registry'
import type { AppError } from '../contracts/app-error'
import type { SharedSkillScanReport } from '../contracts/shared-skill-source'
import type { GatewayResult, NativeGateway } from './ports/native-gateway'

export async function scanSharedSkills(
  sourceRegistry: ResourceSourceRegistry,
  nativeGateway: NativeGateway,
): Promise<GatewayResult<SharedSkillScanReport>> {
  const source = sourceRegistry.get('agentsSharedSkills')
  if (!source) {
    const error: AppError = { code: 'unsupported', params: { sourceId: 'agentsSharedSkills' } }
    return { ok: false, error }
  }

  if (!nativeGateway.scanSharedSkills) {
    const error: AppError = { code: 'unsupported', params: { sourceId: source.sourceId } }
    return { ok: false, error }
  }

  const result = await nativeGateway.scanSharedSkills(source.createScanRequest())
  return result.ok ? { ok: true, value: source.interpretScan(result.value) } : result
}
