import { createContext, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ActionDialog } from './action-dialog'
import { Button } from './button'
import { StatusToast, useStatusToast } from './status-toast'

export type SaveEditor = () => Promise<boolean>
export const EditorSaveContext = createContext<{ current: SaveEditor | null }>({ current: null })
export const EditorSavedContext = createContext<() => void>(() => {})
export function EditorSaveProvider({ children }: { children: ReactNode }) {
  const save = useRef<SaveEditor | null>(null)
  const { t } = useTranslation()
  const { notification, showToast, dismissToast } = useStatusToast()
  // 提示由外层持有，保存后关闭编辑器仍可见。 / Keep feedback visible after closing the editor.
  return <EditorSaveContext.Provider value={save}><EditorSavedContext.Provider value={() => showToast(t('libraryDetail.saved'), 'success')}>{children}<StatusToast notification={notification} onDismiss={dismissToast} /></EditorSavedContext.Provider></EditorSaveContext.Provider>
}
export function UnsavedChangesDialog({ onKeepEditing, onDiscard, onSave, busy = false }: { onKeepEditing: () => void; onDiscard: () => void; onSave?: () => void; busy?: boolean }) {
  const { t } = useTranslation()
  return <ActionDialog title={t('navigationPrompt.title')} busy={busy} onClose={onKeepEditing} footer={<><Button variant="outline" disabled={busy} onClick={onKeepEditing}>{t('navigationPrompt.keepEditing')}</Button><Button disabled={busy} onClick={onDiscard}>{t('navigationPrompt.discard')}</Button>{onSave && <Button disabled={busy} onClick={onSave}>{t('libraryDetail.save')}</Button>}</>}><p>{t('navigationPrompt.description')}</p></ActionDialog>
}
