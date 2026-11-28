import type { InstructionType } from '../../contracts/instruction-type'
import { codexRules } from '../agent-rules'

// 主文件声明不改变现有 override 文件的优先选择规则。 / Declaring the main file does not change existing override precedence.
export const instructionTypes = [
  {
    id: 'main',
    targets: {
      user: { kind: 'file', path: codexRules.userInstructionPath },
      project: { kind: 'file', path: codexRules.projectInstructionPath },
    },
  },
] as const satisfies readonly InstructionType[]
