// 路径相对于用户目录或项目根目录；目录类型允许自定义文件名。 / Paths are relative to home or project root; directory targets allow custom names.
export type InstructionTarget =
  | { readonly kind: 'file'; readonly path: string; readonly compatiblePaths?: readonly string[] }
  | { readonly kind: 'directory'; readonly path: string; readonly extension: '.md'; readonly allowSubdirectories: boolean }

// 描述原生文件能力，不表示文件已存在或 Edit 已支持创建。 / Describe native file capabilities, not existing files or enabled Edit actions.
export interface InstructionType {
  readonly id: string
  readonly targets: {
    readonly user?: InstructionTarget
    readonly project?: InstructionTarget
  }
}
