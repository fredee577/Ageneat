import { instructionTargetMatches, renameInstructionFile } from './instruction-files'
import type { InstructionType } from '../contracts/instruction-type'
import type { NativeGateway, GatewayResult } from './ports/native-gateway'
import type { InstructionDocument } from '../contracts/library-instruction'
import type { NativeInstructionSave, NativeInstructionTarget } from '../contracts/instruction-overview'
export interface NativeInstructionServices {
  mcp?: (name: string) => NativeInstructionServices
  canRename?: (target: NativeInstructionTarget) => boolean
  rename?: (target: NativeInstructionTarget, name: string, checksum: string) => Promise<GatewayResult<string>>
  read: (target: NativeInstructionTarget) => Promise<GatewayResult<InstructionDocument>>
  save: (request: NativeInstructionSave) => Promise<GatewayResult<InstructionDocument>>
  reveal: (target: NativeInstructionTarget) => Promise<GatewayResult<void>>
}
export function createNativeInstructionServices(gateway: Pick<NativeGateway, 'readNativeInstruction' | 'saveNativeInstruction' | 'renameNativeInstruction'>, reveal: NativeInstructionServices['reveal'], types: (agentId: NativeInstructionTarget['agentId']) => readonly InstructionType[] = () => []): NativeInstructionServices {
  const run = async (operation: () => Promise<GatewayResult<InstructionDocument>>): Promise<GatewayResult<InstructionDocument>> => {
    try { return await operation() } catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
  }
  const canRename = (target: NativeInstructionTarget) => types(target.agentId).some(type => {
    const rule = type.targets[target.scope]
    if (rule?.kind !== 'directory') return false
    const path = target.filePath.replace(/\\/gu, '/')
    const root = target.path.replace(/\\/gu, '/').replace(/\/$/u, '')
    const relative = target.scope === 'project' ? path.startsWith(`${root}/`) ? path.slice(root.length + 1) : '' : path.slice(path.lastIndexOf(`/${rule.path}/`) + 1)
    return instructionTargetMatches(relative, rule)
  })
  return { canRename, rename: async (target, name, checksum) => {
    if (!canRename(target) || !gateway.renameNativeInstruction) return { ok: false, error: { code: 'unsupported', params: {} } }
    const path = target.filePath.replace(/\\/gu, '/')
    const result = renameInstructionFile([{ path, expectedHash: checksum, blocks: [], removed: false }], path, name)
    if (!result.ok) return result
    try { return await gateway.renameNativeInstruction({ ...target, name: result.value.path.split('/').at(-1)!, expectedChecksum: checksum }) }
    catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
  }, read: target => run(() => gateway.readNativeInstruction!(target)), save: request => run(() => gateway.saveNativeInstruction!(request)), reveal }
}
