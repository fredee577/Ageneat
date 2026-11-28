import type { InstructionType } from '../../contracts/instruction-type'
import { claudeRules } from '../agent-rules'

export const instructionTypes = [
  {
    id: 'main',
    targets: {
      user: { kind: 'file', path: claudeRules.userInstructionPath },
      project: { kind: 'file', path: claudeRules.projectInstructionPath },
    },
  },
  {
    id: 'rule',
    targets: {
      user: { kind: 'directory', path: claudeRules.instructionRoots[0], extension: '.md', allowSubdirectories: true },
      project: { kind: 'directory', path: claudeRules.projectInstructionRoots[0], extension: '.md', allowSubdirectories: true },
    },
  },
] as const satisfies readonly InstructionType[]
