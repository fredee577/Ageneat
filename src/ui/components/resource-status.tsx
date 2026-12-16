import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ResourceStatusId } from '../../application/resource-status'
import type { LibraryResource } from '../../contracts/library'
import { HoverInfo } from './hover-info'

export const resourceStatuses = {
  existing: ['newProject.existing', 'success'],
  new: ['newProject.new', 'success'],
  modified: ['newProject.modified', 'warning'],
  inLibrary: ['newProject.inLibrary', 'success'],
  notInLibrary: ['newProject.notInLibrary', 'danger'],
  readOnly: ['resourceReadOnly', 'muted'],
  importing: ['projects.importing', 'muted'],
  added: ['projects.addedToLibrary', 'success'],
  failed: ['projects.importFailed', 'danger'],
  archived: ['pluginScan.status.archived', 'muted'],
  imported: ['pluginScan.status.imported', 'success'],
  unavailable: ['pluginScanInvalid', 'danger'],
  invalid: ['skillImport.states.invalid', 'danger'],
  nameConflict: ['skillImport.states.nameConflict', 'warning'],
  duplicate: ['skillImport.states.duplicate', 'warning'],
  ready: ['skillImport.states.ready', 'normal'],
  replace: ['skillImport.replace', 'normal'],
} as const satisfies Record<ResourceStatusId, readonly [string, 'success' | 'warning' | 'danger' | 'muted' | 'normal']>

export function ResourceStatus({ status: requested, kind, table, hint, reason, fallback }: {
  fallback?: ResourceStatusId
  status?: ResourceStatusId
  kind?: LibraryResource['kind']
  table?: boolean
  hint?: string
  reason?: string
}) {
  const { t } = useTranslation()
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    if (requested !== 'added') { setExpired(false); return }
    const timer = window.setTimeout(() => setExpired(true), 3000)
    return () => window.clearTimeout(timer)
  }, [requested])
  const status = requested === 'added' && expired ? fallback : requested
  if (!status) return null
  const [key, tone] = resourceStatuses[status]
  const label = t(key)
  const tooltip = hint ?? (reason ? t(`projectImport.${reason}`, { defaultValue: t('projectImport.failedWithReason', { reason }) })
    : status === 'existing' ? t(kind === 'plugin' ? 'newProject.statusHints.existingPlugin' : 'newProject.statusHints.existing')
    : status === 'modified' ? t('newProject.statusHints.modified')
    : status === 'notInLibrary' ? t('newProject.statusHints.notInLibrary') : undefined)
  const content = <span className={`resource-status resource-status--${tone} is-${status}${table ? '' : ' resource-status-label'}`} tabIndex={tooltip ? 0 : undefined}>{table ? label : `( ${label} )`}</span>
  return tooltip ? <HoverInfo fitViewport content={tooltip}>{content}</HoverInfo> : content
}
