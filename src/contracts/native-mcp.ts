import type { NativeInstructionTarget } from './instruction-overview'
import type { ProjectFile } from './project-write'
export interface NativeMcpTarget extends NativeInstructionTarget { name: string }
export interface NativeMcpWrite extends NativeMcpTarget { expectedChecksum: string; file: ProjectFile }
