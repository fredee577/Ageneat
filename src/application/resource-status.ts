import type { LibraryResource } from '../contracts/library'
import type { AutoImportRow } from '../contracts/project-auto-import'
import type { ProjectResourceStatus } from '../contracts/project-existing'
import type { ImportStatus } from './skill-import'
import type { PluginScanRow } from './plugin-scan'

export type ResourceStatusId = ProjectResourceStatus | NonNullable<AutoImportRow['status']>
  | PluginScanRow['status'] | Exclude<ImportStatus, 'alreadyInLibrary'> | 'readOnly' | 'replace' | 'unavailable'

export function overviewStatus(resource: Pick<LibraryResource, 'access' | 'modified' | 'discovery'>, progress?: AutoImportRow['status']): ResourceStatusId | undefined {
  if (resource.access === 'readOnly') return 'readOnly'
  // 入库进度临时覆盖静态标签，不改变纳管关系。 / Import progress temporarily overrides labels, never ownership.
  if (progress && progress !== 'notInLibrary') return progress
  if (resource.modified) return 'modified'
  if (resource.discovery?.managed) return undefined
  return resource.discovery?.status ?? progress
}

export function afterImportStatus(resource: Pick<LibraryResource, 'access' | 'modified' | 'discovery'>) {
  const status = overviewStatus(resource)
  return status === 'notInLibrary' ? 'inLibrary' : status
}

export function editStatus(locked: boolean, modified?: boolean, existing?: ProjectResourceStatus): ProjectResourceStatus | undefined {
  if (locked) return modified ? 'modified' : undefined
  return existing ?? (modified ? 'modified' : 'new')
}

export function skillImportStatus(status: ImportStatus, replace?: boolean): ResourceStatusId {
  if (status === 'alreadyInLibrary') return 'inLibrary'
  return status === 'ready' && replace ? 'replace' : status
}
