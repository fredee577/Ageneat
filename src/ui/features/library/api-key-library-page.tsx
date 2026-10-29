import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ApiKeyImportServices } from '../../../application/api-key-import'
import type { ApiKeyCreated } from '../../../contracts/api-key-registry'
import { ApiKeyDialog } from '../api-key/api-key-dialog'
import { Button } from '../../components/button'

export function ApiKeyLibraryPage({ services }: { services: ApiKeyImportServices }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [saved, setSaved] = useState<ApiKeyCreated | null>(null)
  return <section className="daily-page api-key-library-page">
    <div className="daily-page-content"><h1>{t('apiKeyLibrary.apiKeys')}</h1><Button onClick={() => setOpen(true)}>{t('apiKeyImport.title')}</Button>
      {saved && <p role="status">{t('apiKeyImport.saved', { name: saved.displayName, value: saved.maskedValue })}</p>}
    </div>
    {open && <ApiKeyDialog services={services} onClose={() => setOpen(false)} onSaved={setSaved} />}
  </section>
}
