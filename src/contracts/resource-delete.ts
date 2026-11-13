export interface ResourceDeleteItem { scope: 'library' | 'preset' | 'project' | 'user' | 'shared'; item: 'files' | 'reference' | 'copy' | 'link' | 'entry'; path: string }
export interface ResourceDeletePreview { readOnly?: boolean; resourceId: string; checksum: string; items: ResourceDeleteItem[]; configurations?: ResourceDeleteConfiguration[] }
// 省略忽略选项时保留既有设置。 / Omission preserves the existing auto-import preference.
export interface ResourceDeleteRequest { ignoreAutoImport?: boolean; resourceId: string; checksum: string; configurations?: ResourceDeleteWrite[] }

export interface ResourceDeleteConfiguration { root: string; agentId: import('../domain/agent').AgentId; check: import('./project-write').ProjectClearCheck }
export interface ResourceDeleteWrite { root: string; agentId: import('../domain/agent').AgentId; write: import('./project-write').ProjectClearWrite }
