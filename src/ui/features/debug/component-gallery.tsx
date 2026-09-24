import { FailureCount } from '../../components/failure-count'
import { StatusToast, useStatusToast } from '../../components/status-toast'
import { ResourceList } from '../../components/resource-list'
import { ResourcePreviewSection } from '../../components/resource-preview-section'
import type { AppError } from '../../../contracts/app-error'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiKeyValue } from '../../components/api-key-value'
import { AppNavigation } from '../../components/app-navigation'
import { AppTopBar } from '../../components/app-top-bar'
import { Button } from '../../components/button'
import { CollapsibleStage } from '../../components/collapsible-stage'
import { ConflictCheck, type ConflictCheckItem } from '../../components/conflict-check'
import { LoadingDots } from '../../components/loading-dots'
import { LocalFileActions } from '../../components/local-file-actions'
import { Modal } from '../../components/modal'
import { OperationErrorModal } from '../../components/operation-error-modal'

const previewConflictItems: readonly ConflictCheckItem[] = [{
  candidate: { name: 'demo-skill', path: '/Users/demo/.agents/skills/demo-skill', source: '/.agents' },
  id: 'demo-skill',
  kind: 'skill',
  newName: 'demo-skill-01',
  reason: 'same skill name but different content',
  reference: { name: 'demo-skill', path: '~/.ageneat/library/skills/demo-skill', source: 'Ageneat library' },
  resolution: 'replace',
}]

const previewError: AppError = { code: 'scanFailed', params: { path: '/Users/demo/.config/ageneat.json' } }

interface ComponentGalleryProps {
  onClose: () => void
}

/** 调试页只渲染静态 Props，禁止接入扫描、整理和本地文件能力。 / This debug page renders static props only and never connects to scan, organize, or local-file capabilities. */
export function ComponentGallery({ onClose }: ComponentGalleryProps) {
  const { t } = useTranslation()
  const { notification, showToast, dismissToast } = useStatusToast()

  return <main className="component-gallery">
    <StatusToast notification={notification} onDismiss={dismissToast} />
    <header className="component-gallery__header">
      <div>
        <p className="component-gallery__eyebrow">development / static preview</p>
        <h1 className="component-gallery__title">Component gallery</h1>
      </div>
      <Button className="component-gallery__close" onClick={onClose} variant="secondary">{t('debug.closeComponentGallery')}</Button>
    </header>

    <div className="component-gallery__content">
      <GallerySection title="基础 UI">
        <ComponentRow name="Button">
          <div className="component-gallery__button-variants">
            <Button onClick={() => undefined}>Primary</Button>
            <Button onClick={() => undefined} variant="secondary">Secondary</Button>
            <Button onClick={() => undefined} variant="ghost">Ghost</Button>
            <Button onClick={() => undefined} variant="text">Text</Button>
            <Button disabled>Disabled</Button>
          </div>
        </ComponentRow>
        <ComponentRow name="Modal"><Modal footer={<Button onClick={() => undefined}>Close</Button>} title="Preview modal" titleId="component-gallery-modal-title"><p>Static content only.</p></Modal></ComponentRow>
        <ComponentRow name="StatusToast"><Button onClick={() => showToast(t('preset.saved'))} variant="secondary">显示状态提示</Button></ComponentRow>
        <ComponentRow name="LoadingDots"><LoadingDots /></ComponentRow>
      </GallerySection>

      <GallerySection title="应用布局">
        <ComponentRow name="AppTopBar"><AppTopBar><span>static preview</span></AppTopBar></ComponentRow>
        <ComponentRow name="AppNavigation"><AppNavigation activeItem="library" onChange={() => undefined} /></ComponentRow>
      </GallerySection>

      <GallerySection title="业务共享 UI">
        <ComponentRow name="ResourceList"><div style={{ height: 320, width: '100%', maxWidth: 560 }}><ResourceList
          title="Choose Resource" subtitle="Ageneat Library"
          categories={[{ id: 'skill', label: 'skill' }, { id: 'plugin', label: 'plugin' }]}
          activeCategory="skill" onCategoryChange={() => undefined}
          items={[{ id: 'review', label: 'code-review' }, { id: 'design', label: 'design-review' }]}
          selectedIds={new Set(['review'])} onToggleItem={() => undefined}
          tags={['engineering']} activeTag="" onTagChange={() => undefined}
          query="" onQueryChange={() => undefined} emptyMessage="No resources"
        /></div></ComponentRow>
        <ComponentRow name="ResourcePreviewSection"><ResourcePreviewSection title="INSTRUCTION"><span>ageneat-default-project</span></ResourcePreviewSection></ComponentRow>
        <ComponentRow name="ApiKeyValue"><ApiKeyValue maskedValue="sk••••••••••••••••••••••••1234" value={null} /></ComponentRow>
        <ComponentRow name="LocalFileActions"><LocalFileActions displayPath="~/.ageneat/library/demo.md" onReveal={() => undefined} title="/Users/demo/.ageneat/library/demo.md" /></ComponentRow>
        <ComponentRow name="OperationErrorModal"><OperationErrorModal error={previewError} onClose={() => undefined} /></ComponentRow>
      </GallerySection>

      <GallerySection title="整理流程专用">
        <ComponentRow name="FailureCount"><CollapsibleStage title={<>SKILL<FailureCount count={2} /></>} status={<span className="backup-complete organize-stage-complete">✓</span>} /><CollapsibleStage title={<>PLUGIN<FailureCount count={0} /></>} status={<span className="backup-complete organize-stage-complete">✓</span>} /></ComponentRow>
        <ComponentRow name="CollapsibleStage"><CollapsibleStage description="Static display only" status={<span>ready</span>} title="Organization stage"><span>Preview content</span></CollapsibleStage></ComponentRow>
        <ComponentRow name="ConflictCheck"><ConflictCheck items={previewConflictItems} onNewNameChange={() => undefined} onResolutionChange={() => undefined} /></ComponentRow>
      </GallerySection>
    </div>
  </main>
}

function GallerySection({ children, title }: { children: ReactNode, title: string }) {
  return <section className="component-gallery__section">
    <h2 className="component-gallery__section-title">{title}</h2>
    {children}
  </section>
}

function ComponentRow({ children, name }: { children: ReactNode, name: string }) {
  return <section className="component-gallery__row">
    <h3 className="component-gallery__name">{name}</h3>
    <div className="component-gallery__preview">{children}</div>
  </section>
}
