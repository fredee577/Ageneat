import type { InstructionType } from '../../contracts/instruction-type'
import { piRules } from '../agent-rules'

export const instructionTypes = [
  { id: 'main', targets: { user: { kind: 'file', path: piRules.userInstructionPath, compatiblePaths: piRules.instructionFiles.slice(0, 5) }, project: { kind: 'file', path: piRules.projectInstructionPath, compatiblePaths: piRules.projectInstructionFiles.slice(0, 5) } } },
  { id: 'system', targets: { user: { kind: 'file', path: '.pi/agent/SYSTEM.md' }, project: { kind: 'file', path: '.pi/SYSTEM.md' } } },
  { id: 'appendSystem', targets: { user: { kind: 'file', path: '.pi/agent/APPEND_SYSTEM.md' }, project: { kind: 'file', path: '.pi/APPEND_SYSTEM.md' } } },
] as const satisfies readonly InstructionType[]
