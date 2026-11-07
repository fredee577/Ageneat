export interface SkillDeleteItem { scope: 'library' | 'preset' | 'project' | 'user' | 'shared'; item: 'files' | 'reference' | 'copy' | 'link'; path: string }
export interface SkillDeletePreview { resourceId: string; checksum: string; items: SkillDeleteItem[] }
export interface SkillDeleteRequest { resourceId: string; checksum: string }
