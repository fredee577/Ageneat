import type { GatewayResult } from './ports/native-gateway'
import type { SkillDeletePreview, SkillDeleteRequest } from '../contracts/skill-delete'
export interface SkillDeleteServices {
  prepare(resourceId: string): Promise<GatewayResult<SkillDeletePreview>>
  remove(request: SkillDeleteRequest): Promise<GatewayResult<void>>
}
