import type { InstructionOverviewFile } from '../contracts/instruction-overview'
import type { LibraryResource } from '../contracts/library'
export function instructionOverviewResources(files: readonly InstructionOverviewFile[]): LibraryResource[] {
  return files.map(file => ({ id: `nativeInstruction/${file.path}`, kind: 'instruction', name: file.name, path: file.path, description: '', tags: [], estimatedTokens: file.estimatedTokens, instructionFile: { empty: file.empty } }))
}
