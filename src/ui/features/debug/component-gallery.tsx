import { ModelSlots } from '../../components/model-slots'
import { PluginPackage, PluginPackageList, PluginChildrenContext } from '../../components/plugin-package'
import { PluginResourceType } from '../../components/plugin-resource-type'
import { notifyFieldError } from '../../components/field-validation'
import { InstructionFileEditor } from '../../components/instruction-file-editor'
import { createInstructionFiles, reconcileInstructionModules } from '../../../application/instruction-files'
import { instructionTypes as piInstructionTypes } from '../../../adapters/pi/instruction-types'
import { instructionTypes as demoInstructionTypes } from '../../../adapters/claude/instruction-types'
import { ResourcePreviewLibraryContext } from '../../components/resource-preview-card'
import { ApiKeyPreview } from '../../components/api-key-preview'
import { EmptyValue } from '../../components/empty-value'
import { AgentApiDemo } from './agent-api-demo'
import { NewProjectPage } from '../projects/new-project-page'
import { presetDraft } from '../../../application/preset-editor'
import type { LibraryResource } from '../../../contracts/library'
import { ExternalDomainLink } from '../../components/external-domain-link'
import { ResourceDeleteDialog } from '../library/resource-delete-dialog'
import { ResourceTypeBadge } from '../../components/resource-type-badge'
import { ResourceStatusLabel } from '../../components/resource-status-label'
import { UserPluginRows } from '../agents/user-plugin-overview'
import { resourcePreviewInformation } from '../../../application/resource-preview'
import { EditableDetailField } from '../../components/editable-detail-field'
import { PageScrollbars } from '../../components/page-scrollbars'
import { ApiKeyDialog } from '../api-key/api-key-dialog'
import type { ApiKeyImportServices } from '../../../application/api-key-import'
import { SkillImportDialog } from '../skill-import/skill-import-dialog'
import type { SkillImportServices } from '../../../application/skill-import'
import { CloseButton } from '../../components/close-button'
import { ResourceLinkIndicator } from '../../components/resource-link-indicator'
import { ManagedResources } from '../../components/configuration-overview'
import { LinkedSkillsRemovalDialog } from '../../components/linked-skills-removal-dialog'
import { ReadonlyResource, PreviewResource, NativeResourceRow, SkillMetricsHeader } from '../../components/configuration-resource-row'
import { EditorSavedContext } from '../../components/unsaved-changes-dialog'
import { NativeInstructionContext, NativeInstructionDialog } from '../../components/native-instruction-dialog'
import type { NativeInstructionServices } from '../../../application/native-instruction'
import { InstructionEditor } from '../../components/instruction-editor'
import { UnsavedChangesDialog } from '../../components/unsaved-changes-dialog'
import { ResourceUsageSection } from '../../components/resource-usage-section'
import { FieldError } from '../../components/field-error'
import { ResourceCopyDialog } from '../library/resource-copy-dialog'
import { ResourcePreviewModeContext, EditResourcePreview, OverviewResourcePreview, ResourcePreviewRevealContext, ResourcePreviewReaderContext, ResourcePreviewLoaderContext } from '../../components/resource-preview-card'
import { ResourceLockIndicator } from '../../components/resource-lock-indicator'
import { orderPinnedResources } from '../../../application/library-browser'
import { BookmarkButton } from '../../components/bookmark-button'
import { ReversibleRemove } from '../../components/reversible-remove'
import { lazy, Suspense } from 'react'
const CodeEditor = lazy(() => import('../../components/code-editor'))

function EditorLineEndingsDemo() {
  const samples = { LF: '# Example\nFirst line\nSecond line\n', CRLF: '# Example\r\nFirst line\r\nSecond line\r\n', Mixed: '# Example\r\nFirst line\r\nSecond line\n' }
  const [saved, setSaved] = useState(samples.Mixed)
  const [body, setBody] = useState(samples.Mixed)
  const [revision, setRevision] = useState(0)
  return <div style={{ width: '100%' }}>
    <div>{Object.entries(samples).map(([name, text]) => <Button key={name} variant="secondary" onClick={() => { setSaved(text); setBody(text); setRevision(value => value + 1) }}>{name}</Button>)}<Button variant="secondary" onClick={() => { setBody(saved); setRevision(value => value + 1) }}>放弃并重新打开</Button></div>
    <div style={{ height: 260, display: 'flex' }}><InstructionEditor key={revision} body={body} onChange={setBody} dirty={body !== saved} onSave={() => setSaved(body)} /></div>
  </div>
}
import { FileTree } from '../../components/file-tree'
import { TagPicker } from '../../components/tag-picker'
import { Tag, TagAddButton } from '../../components/tag'
import { PanelHeader } from '../../components/panel-header'
import { DottedDivider } from '../../components/dotted-divider'
import { FailureCount } from '../../components/failure-count'
import { StatusToast, useStatusToast } from '../../components/status-toast'
import { ResourceList, ResourceListNotice } from '../../components/resource-list'
import { ResourcePreviewSection } from '../../components/resource-preview-section'
import type { ResourcePreviewItem } from '../../../contracts/resource-preview'
import type { AppError } from '../../../contracts/app-error'
import { Children, isValidElement, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiKeyValue } from '../../components/api-key-value'
import { AgentPicker } from '../../components/agent-picker'
import { AgentPickerMini } from '../../components/agent-picker-mini'
import { AppNavigation } from '../../components/app-navigation'
import { AppTopBar } from '../../components/app-top-bar'
import { Button, IconTextButton } from '../../components/button'
import { IconButton } from '../../components/icon-button'
import { CollapsibleStage } from '../../components/collapsible-stage'
import { ConflictCheck, type ConflictCheckItem } from '../../components/conflict-check'
import { Checkbox, FormField, Input, Radio, SearchInput, Select, Textarea } from '../../components/form-controls'
import { SkillModeHint } from '../projects/skill-mode-hint'
import { HoverInfo } from '../../components/hover-info'
import { LoadingDots } from '../../components/loading-dots'
import { ListContainer } from '../../components/list-container'
import { LocalFileActions } from '../../components/local-file-actions'
import { createPortal } from 'react-dom'
import { Modal } from '../../components/modal'
import { OperationErrorModal } from '../../components/operation-error-modal'
import { SessionCard } from '../../components/session-card'
import { ProjectManagementIndicator } from '../../components/project-management-indicator'
import { TextDisplay } from '../../components/text-display'
import { Switch } from '../../components/switch'
import { ActionDialog } from '../../components/action-dialog'
import { PresetControls } from '../projects/preset-controls'

const previewConflictItems: readonly ConflictCheckItem[] = [{
  candidate: { name: 'demo-skill', path: '/Users/demo/.agents/skills/demo-skill', source: '/.agents' },
  id: 'demo-skill',
  kind: 'skill',
  newName: 'demo-skill-01',
  reason: 'skill同名，但内容不同',
  reference: { name: 'demo-skill', path: '~/.ageneat/library/skills/demo-skill', source: 'Ageneat library' },
  resolution: 'replace',
}]

const previewError: AppError = { code: 'scanFailed', params: { path: '/Users/demo/.config/ageneat.json' } }
const galleryAgentIcons = {
  claude: new URL('../../../../asset/agentlogo/claude.svg', import.meta.url).href,
  codex: new URL('../../../../asset/agentlogo/openai.svg', import.meta.url).href,
  pi: new URL('../../../../asset/agentlogo/pi.svg', import.meta.url).href,
}

const galleryResourceCards: ResourcePreviewItem[] = [
  { kind: 'instruction', name: 'project-guidelines', description: '项目协作与代码审查提示词。', path: '~/.ageneat/library/instructions/project-guidelines', tokens: 128, status: { path: '/demo/AGENTS.md' }, body: '---\nschemaVersion: 2.0\nresourceId: instruction/project-guidelines\ntype: instruction\nname: project-guidelines\nnote: 项目协作与代码审查提示词\n---\n\n# 项目规范\n\n使用 **中文** 说明变更，并验证受影响的功能。\n\n- 检查变更范围\n- 验证 `tests`\n- 运行 `npx shadcn@latest search`\n\n> 保持修改简洁。\n\n---\n\n[参考文档](https://example.com)\n\n```ts\nconst ready = true\n```\n\n| 资源 | 说明 |\n| :--- | ---: |\n| Instruction | **项目规范** |\n| Skill | `code-review` |' },
  { kind: 'skill', name: 'code-review', description: '检查代码质量、架构边界和潜在回归。', path: '~/.ageneat/library/skills/code-review', metrics: { skillTotalBytes: 8192, preloadBytes: 512, fullLoadBytes: 4096, extraFileCount: 2 }, status: { writeMode: 'link', linkTarget: '~/.ageneat/library/skills/code-review' }, body: '# Code review\n\n先检查变更范围，再逐项核对关键逻辑。' },
  { kind: 'plugin', name: 'hello-pi.ts', resourceType: 'extension', identifier: 'extension:~/.pi/agent/learning/hello-pi.ts' },
  { kind: 'plugin', name: 'hello-pi-package', resourceType: 'package', identifier: '../../../.pi/agent/learning/hello-pi-package', status: { path: '/demo/.pi/settings.json' } },
  { kind: 'plugin', name: 'review-toolkit', description: '提供审查命令与配套skill的插件。', identifier: 'review-toolkit@demo-marketplace', version: '1.0.0', path: '~/.claude/plugins/cache/demo-marketplace/review-toolkit/1.0.0', status: { path: '/demo/.claude/settings.json' } },
  { kind: 'mcp', name: 'docs-server', description: '通过 MCP 查询项目文档。', path: '.mcp.json', status: { path: '.mcp.json' }, body: '{\n  "command": "node",\n  "args": ["./tools/docs-server.mjs"]\n}' },
  { kind: 'preset', name: 'development', description: '包含项目提示词、审查skill和文档服务的开发预设。', path: '~/.ageneat/library/presets/development', preset: { agent: 'claude', note: 'easy use', resources: [{ id: 'skill/code-review', kind: 'skill', name: 'code-review' }, { id: 'skill/lark-approval', kind: 'skill', name: 'lark-approval' }, { id: 'plugin/review-toolkit', kind: 'plugin', name: 'review-toolkit' }, { id: 'instruction/project-guidelines', kind: 'instruction', name: 'project-guidelines' }] } },
]

interface ComponentGalleryProps {
  onClose: () => void
}

/** 组件库仅使用演示数据和本地交互，不接入真实业务能力。 / Gallery uses fixture data and local interactions, never real business operations. */
export function ComponentGallery({ onClose }: ComponentGalleryProps) {
  const { t } = useTranslation()
  const { notification, showToast, dismissToast } = useStatusToast()
  const [previewMode, setPreviewMode] = useState<'source' | 'rendered'>('source')
  const [overlayPreviewOpen, setOverlayPreviewOpen] = useState(false)
  const [fieldErrorVisible, setFieldErrorVisible] = useState(false)
  const [skillCopyOpen, setSkillCopyOpen] = useState(false)
  const [deleteKind, setDeleteKind] = useState<'skill' | 'mcp' | null>(null)
  const [copyKind, setCopyKind] = useState<'skill' | 'mcp'>('skill')
  const [editorMaximized, setEditorMaximized] = useState(false)
  const [mcpMaximized, setMcpMaximized] = useState(false)
  const [mcpText, setMcpText] = useState('{\n  "command": "example",\n  "args": []\n}')
  const [mcpSaved, setMcpSaved] = useState(mcpText)
  const [editorText, setEditorText] = useState('# Instruction\nWrite **clear** answers with `examples`.\n\nSee [reference](https://example.com).')
  const [tagPickerOpen, setTagPickerOpen] = useState(false)
  const [pickerTags, setPickerTags] = useState(['larks'])
  const [availableDemoTags, setAvailableDemoTags] = useState(['doc', 'larks'])
  const [demoTagSelected, setDemoTagSelected] = useState(false)
  const [demoTagVisible, setDemoTagVisible] = useState(true)
  const skillHintAnchor = useRef<HTMLSpanElement>(null)
  const [galleryListActive, setGalleryListActive] = useState<string | null>('skill')
  const [galleryAgent, setGalleryAgent] = useState('all')
  const [slotDemo, setSlotDemo] = useState(['model-a', 'model-b', '', '', ''])
  const [slotFetched, setSlotFetched] = useState(false)
  const [slotDisabled, setSlotDisabled] = useState(false)
  const [gallerySelect, setGallerySelect] = useState('claude')
  const [galleryMiniAgent, setGalleryMiniAgent] = useState('claude')
  const [instructionDialogOpen, setInstructionDialogOpen] = useState(false)
  const [mcpDemo, setMcpDemo] = useState(false)
  const instructionDemo = useRef<NativeInstructionServices>({ canRename: target => target.filePath.includes('/rules/'), rename: async (target, name) => ({ ok: true, value: target.filePath.replace(/[^/]+$/u, `${name.replace(/\.md$/iu, '')}.md`) }), read: async () => ({ ok: true, value: { body: '# Example instruction\n\nKeep changes focused and review the result.', checksum: 'demo', tags: [] } }), save: async request => ({ ok: true, value: { body: request.body, checksum: 'demo-saved', tags: [] } }), reveal: async () => ({ ok: true, value: undefined }) })
  const instructionDemoTarget = useRef({ agentId: 'claude' as const, scope: 'user' as const, path: '', filePath: '/Users/demo/.claude/CLAUDE.md' })
  const [unsavedOpen, setUnsavedOpen] = useState(false)
  const [editorSaved, setEditorSaved] = useState('')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [sessionBusy, setSessionBusy] = useState(false)
  const [resourceCategory, setResourceCategory] = useState<string | null>('skill')
  const [resourceQuery, setResourceQuery] = useState('')
  const [resourceTag, setResourceTag] = useState('')
  const [resourcePins, setResourcePins] = useState(new Set<string>(['review']))
  const [resourceSelection, setResourceSelection] = useState(new Set(['review']))
  const [emptyNoteDemo, setEmptyNoteDemo] = useState('')
  const [gallerySwitch, setGallerySwitch] = useState(false)
  const showTextCopied = () => showToast(t('session.copied'), 'success')

  const [descriptionDemo, setDescriptionDemo] = useState('可自定义的 Instruction 描述')
  const [removedExample, setRemovedExample] = useState(false)
  const [restoreExample, setRestoreExample] = useState(true)
  return <ResourcePreviewModeContext.Provider value={previewMode}><ResourcePreviewLoaderContext.Provider value={undefined}><ResourcePreviewRevealContext.Provider value={async () => { showToast('定位演示：不打开文件管理器'); return { ok: true, value: undefined } }}><main className="component-gallery">

    <StatusToast notification={notification} onDismiss={dismissToast} />
    {instructionDialogOpen && <NativeInstructionContext.Provider value={mcpDemo ? { read: async () => ({ ok: true, value: { body: '{"type":"http","url":"https://example.com/mcp"}', checksum: 'demo', tags: [] } }), save: async request => ({ ok: true, value: { body: request.body, checksum: 'saved', tags: [] } }), reveal: async () => ({ ok: true, value: undefined }) } : instructionDemo.current}><EditorSavedContext.Provider value={() => showToast(t('libraryDetail.saved'), 'success')}><NativeInstructionDialog language={mcpDemo ? 'json' : 'markdown'} title={mcpDemo ? 'github' : undefined} target={instructionDemoTarget.current} onClose={() => setInstructionDialogOpen(false)} onSaved={() => {}} /></EditorSavedContext.Provider></NativeInstructionContext.Provider>}
    {unsavedOpen && <UnsavedChangesDialog onKeepEditing={() => setUnsavedOpen(false)} onDiscard={() => { setEditorText(editorSaved); setUnsavedOpen(false) }} onSave={() => { setEditorSaved(editorText); setUnsavedOpen(false); showToast(t('libraryDetail.saved'), 'success') }} />}
    {deleteDialogOpen && <ActionDialog className="modal-delete" initialFocus="container" title="删除资源示例？" onClose={() => setDeleteDialogOpen(false)} footer={<><Button variant="secondary" onClick={() => setDeleteDialogOpen(false)}>取消</Button><Button variant="danger" onClick={() => { setDeleteDialogOpen(false); showToast('删除样式演示：未删除任何数据') }}>删除</Button></>}><ul><li>展示统一标题、正文及列表间距。</li><li>仅演示交互，不执行真实删除。</li></ul></ActionDialog>}
    {dialogOpen && <ActionDialog title="确认操作示例" onClose={() => setDialogOpen(false)} footer={<>
      <Button variant="secondary" onClick={() => setDialogOpen(false)}>取消</Button>
      <Button onClick={() => { setDialogOpen(false); showToast('演示操作已确认') }}>确认</Button>
    </>}><p>仅演示焦点管理、Escape 关闭和确认操作，不修改真实数据。</p><HoverInfo showOnFocus={false} content="保留旧提示词，追加写入新内容。"><Button variant="secondary">Append</Button></HoverInfo></ActionDialog>}
    <header className="component-gallery__header">
      <div>
        <p className="component-gallery__eyebrow">development / component reference</p>
        <h1 className="component-gallery__title">Component gallery</h1>
      </div>
      <Button className="component-gallery__close" onClick={onClose} variant="secondary">{t('debug.closeComponentGallery')}</Button>
    </header>

    <GalleryContent>
      <GallerySection title="中英文排版">
        <ComponentRow name="LocaleLayout" description="默认字重 300，中等 450，强调 650；英文使用 Inter，中文使用系统字体。切换语言检查控件高度、文字裁切及正文换行。"><LocaleLayoutDemo /></ComponentRow>
      </GallerySection>
      <GallerySection title="按钮与操作">
        <ComponentRow name="Button">
          <div className="component-gallery__button-variants">
            <Button onClick={() => undefined}>主要操作 Primary</Button>
            <Button variant="danger">Delete</Button>
            <Button variant="danger" disabled>Delete · Disabled</Button>
            <Button onClick={() => undefined} variant="secondary">Secondary</Button>
            <Button onClick={() => undefined} variant="outline">Keep editing</Button>
            <Button disabled variant="outline">Keep editing · Disabled</Button>
            <Button onClick={() => undefined} variant="ghost">Ghost</Button>
            <Button onClick={() => undefined} variant="text">Text</Button>
            <Button disabled>禁用 Disabled</Button>
          </div>
        </ComponentRow>
        <ComponentRow name="IconTextButton"><div className="component-gallery__button-variants"><IconTextButton onClick={() => undefined}>应用提示词</IconTextButton><IconTextButton iconSrc="/asset/save.svg" onClick={() => undefined} variant="secondary">保存预设</IconTextButton><IconTextButton disabled>禁用状态</IconTextButton></div></ComponentRow>
        <ComponentRow name="API key HoverCard"><ResourcePreviewLibraryContext.Provider value={async () => {}}><ApiKeyPreview apiKey={{ recordId: 'demo', displayName: 'DeepSeek Demo', providerId: 'deepseek', serviceId: 'deepseek-payg', maskedValue: 'sk-d••••••••demo', note: '仅用于组件预览', usages: [] }} readValue={async () => ({ ok: true, value: 'sk-demo-preview-only' })} /></ResourcePreviewLibraryContext.Provider></ComponentRow>
        <ComponentRow name="Overview icons">{['square-pen', 'play', 'settings', 'trash'].map(icon => <IconButton key={icon} className={`overview-icon${icon === 'trash' ? ' overview-icon--danger' : ''}`} iconSrc={`/asset/${icon}.svg`} label={icon} />)}<IconButton className="overview-icon" iconSrc="/asset/settings.svg" label="禁用" disabled /></ComponentRow>
        <ComponentRow name="IconButton"><HoverInfo content="Create new copy"><IconButton className="icon-button--borderless library-copy-button" iconSrc="/asset/copy-plus.svg" label="Create new copy" onClick={() => setSkillCopyOpen(true)} /></HoverInfo><IconButton className="icon-button--borderless" iconSrc="/asset/trash.svg" label="Delete resource" disabled /><div className="component-gallery__button-variants"><IconButton label="默认闪耀星图标" onClick={() => undefined} /><IconButton iconSrc="/asset/plus.svg" label="新增" onClick={() => undefined} /><IconButton disabled label="禁用的闪耀星图标" /></div></ComponentRow>
        <ComponentRow name="CloseButton"><CloseButton label="Close preview" onClick={() => showToast('Close clicked')} /><CloseButton label="Close unavailable" disabled /></ComponentRow>
        <ComponentRow name="BookmarkButton">
          <BookmarkButton name="Example" pinned={restoreExample} onClick={() => setRestoreExample(value => !value)} />
          <BookmarkButton name="Disabled" pinned={false} disabled onClick={() => {}} />
          <BookmarkButton name="Disabled pinned" pinned disabled onClick={() => {}} />
          <ListContainer label="Pin example" activeId="example" onSelect={() => {}} items={[{ id: 'example', label: 'Hover to pin', action: <BookmarkButton name="Hover to pin" pinned={removedExample} onClick={() => setRemovedExample(value => !value)} /> }]} />
        </ComponentRow>
        <ComponentRow name="ReversibleRemove">
          <ReversibleRemove name="Original prompt" removed={removedExample} onToggle={() => setRemovedExample(value => !value)}>Original prompt</ReversibleRemove>
          <ReversibleRemove name="Removed" removed={restoreExample} onToggle={() => setRestoreExample(value => !value)}>Hover or click this text to restore</ReversibleRemove>
          <ReversibleRemove name="Disabled" removed={false} disabled onToggle={() => {}}>Disabled</ReversibleRemove>
          <ReversibleRemove name="Disabled restore" removed disabled onToggle={() => {}}>Disabled restore</ReversibleRemove>
        </ComponentRow>
        <ComponentRow name="LocalFileActions">{['/Users/demo/.codex/config.toml', String.raw`\\?\C:\Users\demo\.codex\config.toml`, String.raw`\\?\UNC\server\share\config.toml`].map(path => <LocalFileActions key={path} displayPath={path} onReveal={() => undefined} title={path} />)}</ComponentRow>
      </GallerySection>

      <GallerySection title="表单与选择">
        <ComponentRow name="EditableDetailField" description="Preset、API Key 与描述共用：单行输入、绿色确认、红色取消、空值与只读。">
          <dl className="library-detail-fields library-api-key-detail__fields library-instruction-description">
            <EditableDetailField label="Description" editLabel="编辑描述" value={descriptionDemo} update={async value => ({ ok: true, value: value.trim() })} onSaved={setDescriptionDemo} />
            <EditableDetailField label="Note" editLabel="编辑备注" value={emptyNoteDemo} update={async value => ({ ok: true, value: value.trim() })} onSaved={setEmptyNoteDemo} />
            <EditableDetailField label="重名示例" editLabel="编辑名称" value="Existing name" required update={async () => ({ ok: false, error: { code: 'preconditionFailed', params: { reason: 'duplicateName' } } })} />
            <EditableDetailField label="多行备注" editLabel="编辑多行备注" value={'第一行与左侧标签对齐。\n第二行用于检查换行。\n编辑按钮与输入框保持首行位置。'} update={async value => ({ ok: true, value })} />
            <div><dt>Tags</dt><dd><div className="library-skill-tags"><Tag label="设计" selected variant="outline" /><Tag label="Research" selected variant="outline" /><TagAddButton label="添加标签" onClick={() => {}} /></div></dd></div>
            <EditableDetailField label="只读描述" editLabel="编辑描述" value="受保护资源的描述" />
          </dl>
        </ComponentRow>
        <ComponentRow name="FormField"><div className="component-gallery__form-showcase"><FormField label="字段标签"><Input placeholder="标签与输入框组合" /></FormField></div></ComponentRow>
        <ComponentRow name="Input"><div className="component-gallery__form-showcase"><FormField label="Input（12px / 26px）"><Input defaultValue={t('form.workspaceNameValue')} /></FormField><FormField label="Input compact（统一 12px / 26px）"><Input density="compact" placeholder="Compact input" /></FormField><FormField label="Input compact disabled"><Input density="compact" disabled value="Disabled" /></FormField></div></ComponentRow>
        <ComponentRow name="SearchInput"><div className="component-gallery__form-showcase"><FormField label="SearchInput"><SearchInput placeholder={t('resourceList.search')} /></FormField></div></ComponentRow>
        <ComponentRow name="Select"><div className="component-gallery__form-showcase"><div className="form-field"><span className="form-field__label">Select（12px / 26px）</span><Select label="Select" onChange={setGallerySelect} options={[{ value: 'claude', label: t('form.claudeCode') }, { value: 'codex', label: t('form.codex') }, { value: 'pi', label: t('form.pi') }]} value={gallerySelect} /></div><div className="form-field"><span className="form-field__label">Select disabled</span><Select label="Select disabled" disabled onChange={() => {}} options={[{ value: 'disabled', label: 'Disabled' }]} value="disabled" /></div></div></ComponentRow>
        <ComponentRow name="ModelSlots"><div style={{ width: '100%' }}>
          <label><Checkbox checked={slotFetched} onChange={event => setSlotFetched(event.target.checked)} />Fetch 成功</label>
          <label><Checkbox checked={slotDisabled} onChange={event => setSlotDisabled(event.target.checked)} />禁用</label>
          <ModelSlots values={slotDemo} fetched={slotFetched} disabled={slotDisabled} choices={[{ id: 'model-a', effortLevels: ['low', 'high', 'max'] }, { id: 'model-b', effortLevels: ['low', 'medium', 'high'] }, { id: 'model-c' }]} onChange={(index, value) => setSlotDemo(current => current.map((item, i) => i === index ? value : item))} />
        </div></ComponentRow>
        <ComponentRow name="Textarea"><div className="component-gallery__form-showcase"><FormField label="Textarea"><Textarea defaultValue={t('form.descriptionValue')} /></FormField></div></ComponentRow>
        <ComponentRow name="Checkbox"><div className="component-gallery__form-showcase"><div className="form-field"><span className="form-field__label">Checkbox</span><div className="component-gallery__checkbox-variants"><label><Checkbox />Default</label><label><Checkbox defaultChecked />Selected</label><label><Checkbox disabled />Disabled</label></div></div></div></ComponentRow>
        <ComponentRow name="Radio"><div className="component-gallery__form-showcase"><div className="form-field"><span className="form-field__label">Radio</span><div className="component-gallery__checkbox-variants"><label><Radio name="gallery-radio" />Default</label><label><Radio defaultChecked name="gallery-radio" />Selected</label><label><Radio disabled name="gallery-radio-disabled" />Disabled</label></div></div></div></ComponentRow>
        <ComponentRow name="Switch" description="尺寸：30 × 16 px"><div className="component-gallery__switch-variants"><span><Switch checked={gallerySwitch} label="Toggle example" onCheckedChange={enabled => { setGallerySwitch(enabled); showToast(t(enabled ? 'projects.pluginEnabled' : 'projects.pluginDisabled', { name: 'example-plugin' }), enabled ? 'success' : 'error', enabled ? 'success' : 'ban') }} />{gallerySwitch ? 'On' : 'Off'}</span><span><Switch checked label="Enabled example" onCheckedChange={() => undefined} />On</span><span><Switch checked={false} disabled label="Disabled example" onCheckedChange={() => undefined} />Disabled off</span><span><Switch checked disabled label="Disabled on example" onCheckedChange={() => undefined} />Disabled on</span><span className="component-gallery__switch-stress"><span>Long setting description wraps beside a fixed-size switch</span><Switch checked={gallerySwitch} label="Long description example" onCheckedChange={setGallerySwitch} /></span></div></ComponentRow>
        <ComponentRow name="AgentPicker" previewClassName="component-gallery__preview--overflow-visible"><div style={{ width: 220 }}><AgentPicker label={t('projects.filter')} onChange={setGalleryAgent} options={[{ id: 'all', label: t('projects.all') }, ...(['claude', 'codex', 'pi'] as const).map((id) => ({ id, icon: galleryAgentIcons[id], label: t(`initialization.agents.${id}`) }))]} value={galleryAgent} /></div></ComponentRow>
        <ComponentRow name="AgentPickerMini · 18px" previewClassName="component-gallery__preview--overflow-visible"><AgentPickerMini label={t('projects.filter')} onChange={setGalleryMiniAgent} options={(['claude', 'codex', 'pi'] as const).map((id) => ({ id, icon: galleryAgentIcons[id], label: t(`initialization.agents.${id}`) }))} value={galleryMiniAgent} /></ComponentRow>
        <ComponentRow name="Tag / TagAddButton">
          <div className="component-gallery__tags">
            <Tag label="Read only" /><Tag label="Selected" selected />
            <Tag label="Toggle" selected={demoTagSelected} onClick={() => setDemoTagSelected(value => !value)} />
            <Tag label="Small" size="small" onClick={() => setDemoTagSelected(value => !value)} selected={demoTagSelected} />
            {demoTagVisible && <Tag label="doc" selected removeLabel="Remove doc" onRemove={() => setDemoTagVisible(false)} />}
            <TagAddButton label="Add demo tag" onClick={() => setDemoTagVisible(true)} />
            <TagAddButton label="Disabled add tag" disabled onClick={() => undefined} />
            <Tag label="Disabled" disabled onClick={() => undefined} />
            <Tag label="Disabled selected" selected disabled onClick={() => undefined} />
            <Tag label="White disabled" variant="outline" selected disabled removeLabel="Remove white disabled tag" onRemove={() => undefined} />
            <Tag label="Disabled remove" selected disabled removeLabel="Remove disabled tag" onRemove={() => undefined} />
          </div>
        </ComponentRow>
        <ComponentRow name="TagPicker">
          <div className="component-gallery__tags">
            {pickerTags.map(tag => <Tag key={tag} label={tag} selected variant="outline" removeLabel={`Remove ${tag}`} onRemove={() => setPickerTags(current => current.filter(value => value !== tag))} />)}
            <TagAddButton label="Choose tags" onClick={() => setTagPickerOpen(true)} />
            {tagPickerOpen && <TagPicker availableTags={availableDemoTags} selectedTags={pickerTags} onClose={() => setTagPickerOpen(false)} onApply={tags => { setPickerTags(tags); setAvailableDemoTags(current => [...new Set([...current, ...tags])]) }} />}
          </div>
        </ComponentRow>
      </GallerySection>

      <GallerySection title="内容与编辑">
        <ComponentRow name="编辑器换行与未保存状态" description="验证 LF、CRLF、混合换行：打开无修改提示，编辑后显示，撤销回原文后消失；所有操作仅使用内存。"><EditorLineEndingsDemo /></ComponentRow>
        <ComponentRow name="TextDisplay"><div className="component-gallery__text-display-examples"><TextDisplay lines={1} onCopy={showTextCopied} text="/Users/demo/.local/share/claude/versions/2.1.215" /><div className="component-gallery__text-display-multiline"><TextDisplay lines={2} onCopy={showTextCopied} text={'Claude CLI cannot start normally.\nCommand: claude\nExecutable: /Users/demo/.local/share/claude/versions/2.1.215\nDiagnose the issue and propose the smallest fix. Preserve unrelated configuration.'} /><TextDisplay lines={2} onCopy={showTextCopied} overflow="expand" text={'The selected text is limited to two lines. When more content is present, this example provides a control to reveal the entire message without changing the surrounding layout.'} /></div></div></ComponentRow>
        <ComponentRow name="InstructionEditor"><div style={{ height: editorMaximized ? 560 : 360, width: '100%', display: 'flex' }}><InstructionEditor showCopy maximized={editorMaximized} onToggleMaximize={() => setEditorMaximized(value => !value)} body={editorText} onChange={setEditorText} dirty={editorText !== editorSaved} onSave={() => { setEditorSaved(editorText); setEditorMaximized(false); showToast(t('libraryDetail.saved'), 'success') }} /></div><Button onClick={() => setUnsavedOpen(true)}>未保存提示（含 Save）</Button><div style={{ height: 240, width: '100%', display: 'flex' }}><InstructionEditor body={editorText} onChange={setEditorText} onSave={() => {}} actions={<><Button variant="secondary">Cancel</Button><Button disabled={!editorText.trim()} onClick={() => showToast('Created（演示）', 'success')}>Create</Button></>} /></div></ComponentRow>
        <ComponentRow name="MCP JSON editor"><div style={{ height: mcpMaximized ? 560 : 300, width: '100%', display: 'flex' }}><InstructionEditor language="json" maximized={mcpMaximized} onToggleMaximize={() => setMcpMaximized(value => !value)} body={mcpText} onChange={setMcpText} dirty={mcpText !== mcpSaved} onSave={() => { setMcpSaved(mcpText); setMcpMaximized(false) }} /></div><div style={{ height: 180, width: '100%', display: 'flex' }}><InstructionEditor language="json" body={mcpSaved} onChange={() => {}} onSave={() => {}} readOnly /></div></ComponentRow>
        <ComponentRow name="CodeEditor">
          <p>点击行号选中整行，拖动选择多行；不包含末尾换行，行号本身不可选中。语法高亮仅区分文字颜色。</p>
          <Suspense fallback={<span>Loading…</span>}><CodeEditor value={editorText} onChange={setEditorText} /><CodeEditor language="json" lineWrapping={false} value={'{"enabled": true, "description": "只读 JSON 长行示例：关闭自动换行后使用横向滚动查看完整内容。"}'} onChange={() => {}} disabled /></Suspense>
        </ComponentRow>
        <ComponentRow name="FileTree">
          <FileTree rootName="demo-skill" nodes={[
            { name: 'SKILL.md', kind: 'file', children: [] },
            { name: 'references', kind: 'directory', children: [{ name: 'guide.md', kind: 'file', children: [] }] },
            { name: 'empty', kind: 'directory', children: [] },
            { name: 'linked-file', kind: 'symlink', children: [] },
            { name: '.DS_Store', kind: 'file', children: [] },
            { name: 'resource-meta.json', kind: 'file', children: [] },
          ]} />
        </ComponentRow>
        <ComponentRow name="ApiKeyValue"><div className="component-gallery__api-key-value-examples">
          <ApiKeyValueExample label="Masked · reveal available"><ApiKeyValue maskedValue="sk_d••••••mnop" value={null} loadValue={async () => 'sk_demo_1234567890abcdefghijkl'} /></ApiKeyValueExample>
          <ApiKeyValueInputDemo />
          <ApiKeyValueExample label="Long key · reveal / copy"><ApiKeyValue value={`sk-proj-${'demo1234'.repeat(24)}-end`} /></ApiKeyValueExample>
          <ApiKeyValueExample label="Full value"><ApiKeyValue value="sk_demo_1234567890abcdefghijkl" /></ApiKeyValueExample>
          <ApiKeyValueExample label="Masked · unavailable"><ApiKeyValue maskedValue="sk_d••••••mnop" value={null} /></ApiKeyValueExample>
          <ApiKeyValueExample label="Unavailable"><ApiKeyValue value={null} /></ApiKeyValueExample>
        </div></ComponentRow>
      </GallerySection>

      <GallerySection title="布局与列表">
        <ComponentRow name="AppTopBar"><AppTopBar><span>static preview</span></AppTopBar></ComponentRow>
        <ComponentRow name="AppNavigation"><AppNavigation activeItem="library" onChange={() => undefined} /></ComponentRow>
        <ComponentRow name="ResourceTypeBadge">{['instruction', 'skill', 'plugin', 'mcp', 'preset', 'apiKey'].map(kind => <ResourceTypeBadge key={kind} kind={kind} />)}</ComponentRow>
        <ComponentRow name="PanelHeader">
          <div className="component-gallery__panel-headers">
            <PanelHeader title="Project Overview" description="Applies to this project session only." actions={<Button onClick={() => setDialogOpen(true)}>Edit</Button>} />
            <PanelHeader title="Project Sessions" actions={<Button variant="ghost" onClick={() => setDialogOpen(true)}>＋ New</Button>} />
            <PanelHeader leading={<ResourceTypeBadge kind="skill" />} title="brand-guidelines" actions={<IconButton disabled iconSrc="/asset/trash.svg" label="Delete resource" />} />
            <PanelHeader title="Long resource name that wraps inside a narrow panel" />
          </div>
        </ComponentRow>
        <ComponentRow name="EmptyValue"><EmptyValue /></ComponentRow>
        <ComponentRow name="DottedDivider"><div className="component-gallery__divider-examples"><DottedDivider /><div className="component-gallery__divider-title"><span>分组标题</span><DottedDivider /></div></div></ComponentRow>
        <ComponentRow name="Preset editor" description="仅内存保存，验证新建、编辑、另存为和离开确认。"><PresetEditorDemo /></ComponentRow>
        <ComponentRow name="Instruction files" description="按住六点手柄排序或跨文件移动；Esc 或拖出区域取消。点击一级文件切换新增目标；展示选中、悬停、token、改名及禁用状态，仅修改演示草稿。"><InstructionFilesDemo /></ComponentRow>
        <ComponentRow name="Editor initial overflow" description="首次挂载即加载长内容；对比切换、重建和最大化后的滚动条。"><InitialOverflowEditorDemo /></ComponentRow>
        <ComponentRow name="PageScrollbars" description="灰色滑块，覆盖默认、悬停和拖动状态。"><ExistingScrollDemo /></ComponentRow>
        <ComponentRow name="ListContainer"><div style={{ height: 150, maxWidth: 560, width: '100%' }}><ListContainer
          activeId={galleryListActive} label={t('resourceList.categories')} onSelect={setGalleryListActive}
          items={[{ id: 'instruction', label: t('newProject.categories.instruction') }, { id: 'skill', label: t('newProject.categories.skill'), trailing: <span>× 6</span> }, { id: 'plugin', label: t('newProject.categories.plugin'), disabled: true }]}
        /></div></ComponentRow>
        <ComponentRow name="ResourceList"><div className="component-gallery__resource-list-demo"><ResourceList
          pinnedIds={resourcePins} onTogglePin={id => setResourcePins(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next })}
          title="Choose Resource" subtitle="Ageneat Library"
          displayOnly={resourceCategory === 'api'}
          categories={[{ id: 'skill', label: 'skill' }, { id: 'plugin', label: 'plugin' }, { id: 'api', label: 'API Key' }, { id: 'notice', label: 'Scope notice' }]}
          activeCategory={resourceCategory} onCategoryChange={setResourceCategory}
          status={resourceCategory === 'notice' ? <ResourceListNotice message={t('resourceList.userPluginNotice')} /> : undefined}
          items={resourceCategory === 'notice' ? [] : orderPinnedResources((resourceCategory === 'api' ? [{ id: 'apiKey/demo', label: 'Demo API Key' }] : resourceCategory === 'plugin' ? [{ id: 'plugin-demo', label: 'demo-plugin' }] : [{ id: 'review', label: 'code-review' }, { id: 'design', label: 'design-review' }, ...Array.from({ length: 16 }, (_, index) => ({ id: `scroll-demo-${index}`, label: `scroll-example-${index + 1}` }))]).filter((item) => item.label.includes(resourceQuery)).map(item => ({ ...item, preview: { name: item.label, kind: resourceCategory === 'plugin' ? 'plugin' as const : 'skill' as const, description: 'Read-only resource preview.' } })), [...resourcePins])}
          selectedIds={resourceSelection} onToggleItem={(id) => setResourceSelection((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next })}
          tags={['engineering']} activeTag={resourceTag} onTagChange={setResourceTag}
          query={resourceQuery} onQueryChange={setResourceQuery} emptyMessage="No resources"
        /></div></ComponentRow>
      </GallerySection>

      <GallerySection title="状态与反馈">
        <ComponentRow name="SVG symbols">
          {['minus', 'plus', 'chevron-right', 'chevron-down', 'check', 'close'].map(name => <span key={name} title={name} aria-label={name} role="img" className={`ui-symbol ui-symbol--${name}`} />)}
        </ComponentRow>
        <ComponentRow name="HoverInfo" previewClassName="component-gallery__preview--overflow-visible">
          <div className="component-gallery__hover-info-examples">
            <SkillModeHint><span ref={skillHintAnchor}>Symlink</span></SkillModeHint>
            <SkillModeHint anchorRef={skillHintAnchor}><Checkbox className="form-checkbox--symlink" aria-label="Symlink default" /></SkillModeHint>
            <SkillModeHint anchorRef={skillHintAnchor}><Checkbox className="form-checkbox--symlink" aria-label="Symlink selected" defaultChecked /></SkillModeHint>
            <SkillModeHint anchorRef={skillHintAnchor}><Checkbox className="form-checkbox--symlink" aria-label="Symlink disabled" disabled /></SkillModeHint>
            <HoverInfo content="黑色提示，向上弹出" direction="top"><Button variant="secondary">黑色 · 上</Button></HoverInfo>
            <HoverInfo content="白色提示，向右弹出" direction="right" variant="white"><Button variant="secondary">白色 · 右</Button></HoverInfo>
            <HoverInfo content="黑色提示，向下弹出" direction="bottom"><Button variant="secondary">黑色 · 下</Button></HoverInfo>
            <HoverInfo content="白色提示，向左弹出" direction="left" variant="white"><Button variant="secondary">白色 · 左</Button></HoverInfo>
          </div>
        </ComponentRow>
        <ComponentRow name="StatusToast"><div className="component-gallery__button-variants"><Button onClick={() => showToast(t('debug.statusToast.successMessage'), 'success')} variant="secondary">{t('debug.statusToast.showSuccess')}</Button><Button onClick={() => showToast(t('debug.statusToast.normalMessage'))} variant="secondary">{t('debug.statusToast.showNormal')}</Button><Button onClick={() => showToast(t('debug.statusToast.warningMessage'), 'warning')} variant="secondary">{t('debug.statusToast.showWarning')}</Button><Button onClick={() => showToast(t('debug.statusToast.errorMessage'), 'error')} variant="secondary">{t('debug.statusToast.showError')}</Button></div></ComponentRow>
        <ComponentRow name="LoadingDots"><LoadingDots /></ComponentRow>
        <ComponentRow name="FieldError"><div style={{ width: 360 }}><FormField label="Example input"><Input aria-invalid={fieldErrorVisible} aria-describedby="gallery-field-error" defaultValue="example" /></FormField><FieldError id="gallery-field-error" message={fieldErrorVisible ? 'Use lowercase letters, numbers, and single hyphens (up to 128 characters).' : undefined} /><Button variant="secondary" onClick={event => { setFieldErrorVisible(value => !value); if (!fieldErrorVisible) notifyFieldError(event.currentTarget.parentElement?.querySelector('input')) }}>{fieldErrorVisible ? 'Clear error' : 'Show error'}</Button></div></ComponentRow>
        <ComponentRow name="FailureCount"><CollapsibleStage title={<>SKILL<FailureCount count={2} /></>} status={<span className="backup-complete organize-stage-complete"><span aria-hidden="true" className="ui-symbol ui-symbol--check" /></span>} /><CollapsibleStage title={<>PLUGIN<FailureCount count={0} /></>} status={<span className="backup-complete organize-stage-complete"><span aria-hidden="true" className="ui-symbol ui-symbol--check" /></span>} /></ComponentRow>
        <ComponentRow name="ProjectManagementIndicator"><div style={{ maxWidth: 280, width: '100%' }}><ListContainer
          activeId={null} label="Project management indicator" onSelect={() => undefined}
          items={[{ id: 'unmanaged', label: <span className="projects-project-label"><span>Ageneat</span><ProjectManagementIndicator managed={false} /></span> }, { id: 'managed', label: <span className="projects-project-label"><span>redbook</span><ProjectManagementIndicator managed /></span> }]}
        /></div></ComponentRow>
        <ComponentRow name="ResourceLockIndicator"><div style={{ maxWidth: 280, width: '100%' }}><ListContainer
          activeId="selected" label="Resource lock indicator" onSelect={() => undefined}
          items={[{ id: 'locked', label: <span className="projects-project-label"><span>In Lock</span><ResourceLockIndicator locked hasProjectLock /></span> }, { id: 'unlocked', label: <span className="projects-project-label"><span>New configuration</span><ResourceLockIndicator locked={false} hasProjectLock={false} /></span> }, { id: 'selected', label: <span className="projects-project-label"><span>Edit configuration</span><ResourceLockIndicator locked={false} hasProjectLock /></span> }]}
        /></div></ComponentRow>
      </GallerySection>

      <GallerySection title="弹窗与对话框">
        <ComponentRow name="Modal" description="modal 为基础外观；modal--standard 为通用变体；业务弹窗以 modal- 开头，内部元素使用 __。"><Button onClick={() => setOverlayPreviewOpen(true)}>Preview overlay</Button>{overlayPreviewOpen && createPortal(<ActionDialog modalClassName="modal--standard" title={<>Modal overlay<CloseButton placement="dialog" label="Close preview" onClick={() => setOverlayPreviewOpen(false)} /></>} closeOnBackdrop onClose={() => setOverlayPreviewOpen(false)} footer={<Button onClick={() => setOverlayPreviewOpen(false)}>Close</Button>}><p>Shared overlay · 80% black. Click outside or press Escape to close.</p></ActionDialog>, document.body)}<Modal className="modal--standard" footer={<Button onClick={() => undefined}>Close</Button>} title="Preview modal" titleId="component-gallery-modal-title"><p>Body content is indented 15px; the title and footer keep their original alignment.</p><ul style={{ margin: 0, paddingLeft: 20 }}><li>Content keeps a safe distance from the title.</li><li>Lists without top margins remain readable.</li></ul></Modal></ComponentRow>
        <ComponentRow name="ActionDialog" description="点击遮罩可关闭；删除弹窗白色按钮默认灰色文字和同色边框，悬停同时变黑。"><Button variant="danger" onClick={() => setDeleteDialogOpen(true)}>打开删除弹窗</Button><Button variant="secondary" onClick={() => setDialogOpen(true)}>打开确认弹窗</Button></ComponentRow>
        <ComponentRow name="OperationErrorModal"><OperationErrorModal error={previewError} onClose={() => undefined} /></ComponentRow>
        <ComponentRow name="NativeInstructionDialog"><ReadonlyResource resource={{ id: 'mcp/github', kind: 'mcp', name: 'github', path: '/Users/demo/.claude.json', description: '', tags: [], estimatedTokens: 0 }} showStatus onEdit={() => { setMcpDemo(true); instructionDemoTarget.current.filePath = '/Users/demo/.claude.json'; setInstructionDialogOpen(true) }} /><Button onClick={() => { setMcpDemo(false); instructionDemoTarget.current.filePath = '/Users/demo/.claude/CLAUDE.md'; setInstructionDialogOpen(true) }}>主文件编辑</Button><Button onClick={() => { setMcpDemo(false); instructionDemoTarget.current.filePath = '/Users/demo/.claude/rules/rules.md'; setInstructionDialogOpen(true) }}>可重命名文件编辑</Button></ComponentRow>
        <ComponentRow name="ApiKeyDialog"><ApiKeyDemo /></ComponentRow>
        <ComponentRow name="Agent API settings" description="官方模式、三个快捷配置及首次写入确认；确认弹窗使用 modal--standard 和只读 JSON 编辑器；等宽字体统一使用 --font-family-mono，全部使用内存演示数据。"><AgentApiDemo /><AgentApiDemo agentId="codex" /><AgentApiDemo agentId="pi" /><AgentApiDemo projectPath="/demo/project" /></ComponentRow>
        <ComponentRow name="SkillImportDialog" description="空任务或全部 Imported 可直接关闭；未完成时关闭确认使用 Keep working / Close，Clear 保留原有确认文案。"><SkillImportDemo /></ComponentRow>
        <ComponentRow name="ExternalDomainLink"><div style={{ width: 180 }}><ExternalDomainLink className="external-domain-link--truncate" url="https://github.com/anthropics/claude-plugins-official" label="github.com/anthropics/claude-plugins-official" onOpen={url => showToast(url)} /></div><ExternalDomainLink url="https://github.com/example/skill" label="https://github.com/example/skill" onOpen={url => showToast(url)} /><ExternalDomainLink url="https://platform.deepseek.com/api_keys" onOpen={url => showToast(url)} /><header className="api-provider-brand"><div><img src="/asset/provider-logo/deepseek.svg" alt="" /><h3>DeepSeek</h3></div><ExternalDomainLink url="https://www.deepseek.com" onOpen={url => showToast(url)} /></header></ComponentRow>
        <ComponentRow name="ResourceCopyDialog"><Button onClick={() => { setCopyKind('skill'); setSkillCopyOpen(true) }}>Skill copy</Button><Button onClick={() => { setCopyKind('mcp'); setSkillCopyOpen(true) }}>MCP copy</Button>{skillCopyOpen && <ResourceCopyDialog resource={{ id: `${copyKind}/demo`, kind: copyKind, name: 'demo', tags: [], description: '', path: '~/.ageneat/library/skills/demo' }} items={[]} copy={async (_resource, name) => ({ ok: true, value: { resourceId: `${copyKind}/${name}`, path: `~/.ageneat/library/${copyKind}/${name}` } })} onClose={() => setSkillCopyOpen(false)} onCreated={() => { setSkillCopyOpen(false); showToast('副本创建演示：不写入文件') }} />}</ComponentRow>
        <ComponentRow name="ResourceDeleteDialog"><Button onClick={() => setDeleteKind('skill')}>Delete Skill</Button><Button onClick={() => setDeleteKind('mcp')}>Delete MCP</Button>{deleteKind && <ResourceDeleteDialog resourceId={`${deleteKind}/demo`} name="demo" services={{ prepare: async resourceId => ({ ok: true, value: { resourceId, checksum: 'demo', items: [{ scope: 'library', item: 'files', path: `~/.ageneat/library/${deleteKind}/demo` }, { scope: 'preset', item: 'reference', path: '~/.ageneat/library/presets/demo.json' }, { scope: 'project', item: deleteKind === 'mcp' ? 'entry' : 'link', path: deleteKind === 'mcp' ? '~/project/.mcp.json' : '~/project/.claude/skills/demo' }] } }), remove: async () => ({ ok: true, value: undefined }) }} onClose={() => setDeleteKind(null)} onDeleted={() => { setDeleteKind(null); showToast('删除演示：不写入文件') }} onArchive={async () => { showToast('归档演示：不写入文件'); return true }} />}</ComponentRow>
        <ComponentRow name="LinkedSkillsRemovalDialog"><LinkedRemovalDemo /></ComponentRow>
      </GallerySection>

      <GallerySection title="资源与流程">
        <ComponentRow name="ResourceStatusLabel" description="资源状态统一 10px、300 字重、左间距 5px，括号内保留空格。"><div>{['Existing', 'New', 'Modified', 'In library', 'Not in Library', 'Importing…', 'Added to Library', 'Import failed', 'Read-only'].map(label => <div key={label}>Resource<ResourceStatusLabel label={label} className={label === 'Not in Library' || label === 'Import failed' ? 'project-import-status is-failed' : label === 'Read-only' ? 'resource-read-only-label' : label === 'Importing…' ? 'project-import-status is-importing' : 'instruction-origin'} /></div>)}</div></ComponentRow>
        <ComponentRow name="Markdown preview mode" description="本地切换原文 / 渲染模式，文本区右上角小开关可临时切换，重新打开恢复默认：共用 CodeMirror 黑底和圆角，渲染区域四周 5px 内边距、代码块使用更明显的灰底，渲染模式将开头元信息按原文显示，正文正常排版，检查标题、引用、代码和表格的深色显示；同时作用于 Edit 和 Overview，不修改实际设置。"><Select label="卡片 Markdown 预览模式" value={previewMode} onChange={value => setPreviewMode(value as 'source' | 'rendered')} options={[{ value: 'source', label: 'MD 原文' }, { value: 'rendered', label: 'MD 渲染' }]} /></ComponentRow>
        <ComponentRow name="EditResourcePreview" description="Edit：所有资源隐藏 Source 和 Description，类型标签与阴影同色，共享基本信息与 Markdown 预览模式（原文 / 渲染），优先向右弹出；卡片外侧一圈 10px 保持显示；进入任意侧 10px 悬停区或图标时两侧同时显示，三角形按镜像偏移做视觉居中，拖动可临时调宽，重新触发恢复默认宽度。">
          <div className="component-gallery__resource-cards">
            {galleryResourceCards.map(item => <EditResourcePreview key={item.kind} item={{ ...item, ...resourcePreviewInformation(item) }}>{({ instruction: 'Instruction', skill: 'Skill', plugin: 'Plugin', mcp: 'MCP', preset: 'Preset' })[item.kind]}</EditResourcePreview>)}
          </div>
        </ComponentRow>
        <ComponentRow name="OverviewResourcePreview" description="Overview：直接使用 Edit 卡片，基础数据由同一入口生成，复用其内容（所有资源隐藏 Source 和 Description）及全局样式，仅增加 Status（隐藏 Management、Current status；MCP、Instruction 状态仅保留 Path；信息列按最长标签确定宽度，列间距 16px，项目 Path 带项目目录名，用户级相对路径带 ~/），优先向左弹出；卡片外侧一圈 10px 保持显示；进入任意侧 10px 悬停区或图标时两侧同时显示，三角形按镜像偏移做视觉居中，拖动可临时调宽，重新触发恢复默认宽度。">
          <div className="component-gallery__resource-cards component-gallery__resource-cards--overview">
            {galleryResourceCards.map(item => <OverviewResourcePreview key={item.kind} item={{ ...item, ...resourcePreviewInformation(item) }}>{({ instruction: 'Instruction', skill: 'Skill', plugin: 'Plugin', mcp: 'MCP', preset: 'Preset' })[item.kind]}</OverviewResourcePreview>)}
          </div>
        </ComponentRow>
        <ComponentRow name="ResourcePreview interactions" description="悬停、聚焦、长内容滚动与异步加载。"><div style={{ display: 'flex', gap: 24, flexWrap: 'wrap' }}>
          <EditResourcePreview item={{ name: 'example-skill', kind: 'skill', description: 'Choose Resource / Edit: basic information only.', body: '# Example\nRead-only preview.' }}>Hover or focus for basic preview</EditResourcePreview>
          <EditResourcePreview item={{ name: 'empty-instruction', kind: 'instruction', body: '---\nresourceId: instruction/empty\ntype: instruction\nname: Empty\ndescription: ""\ntags: []\n---\n' }}>Empty Instruction preview</EditResourcePreview>
          <OverviewResourcePreview item={{ name: 'example-mcp', kind: 'mcp', description: 'Overview: status and basic information.', body: '{"command":"node","env":{"TOKEN":"demo-value"}}', status: { path: '.mcp.json' } }}>Hover or focus for Overview preview</OverviewResourcePreview>
          <EditResourcePreview item={{ name: 'long-preview', kind: 'skill', description: '滚动验证：移入滚动条并拖动，拖动中移出浮窗，松开后检查关闭；也可用滚轮、键盘和 Escape。', body: Array.from({ length: 60 }, (_, index) => `第 ${index + 1} 行：预览长内容，检查滚动条定位与拖动交互。`).join('\n') }}>长内容预览：悬停或聚焦后拖动滚动条</EditResourcePreview>
          <AsyncResourcePreviewDemo />
        </div></ComponentRow>
        <ComponentRow name="ResourcePreviewSection"><ResourcePreviewSection title="INSTRUCTION"><span>ageneat-default</span></ResourcePreviewSection></ComponentRow>
        <ComponentRow name="Configuration resource rows"><ConfigurationRowsDemo /></ComponentRow>
        <ComponentRow name="Configuration Overview"><ConfigurationOverviewDemo /></ComponentRow>
        <ComponentRow name="ResourceUsageSection"><div style={{ width: '100%', maxWidth: 420 }}>
          <ResourceUsageSection resourceId="skill/demo" agentConfig={{ schemaVersion: 2, agents: {
            claude: { resources: {}, info: { name: 'Claude', logo: galleryAgentIcons.claude, editions: ['cli'] } },
            codex: { resources: {}, info: { name: 'Codex', logo: galleryAgentIcons.codex, editions: ['cli', 'desktop'] } },
          } }} usage={{ incomplete: false, issues: [], byResourceId: { 'skill/demo': [
            { scope: 'shared', agentId: 'agentsSharedSkills', path: '/Users/demo/.agents/skills', projectId: null, projectName: null, skillMode: 'symlink', target: '/Users/demo/.ageneat/library/skills/demo' },
            { scope: 'user', agentId: 'claude', path: '/Users/demo', projectId: null, projectName: null, skillMode: 'copy' },
            { scope: 'user', agentId: 'codex', path: '/Users/demo', projectId: null, projectName: null, skillMode: 'symlink', target: '/Users/demo/.ageneat/library/skills/demo' },
            { scope: 'project', agentId: 'codex', path: '/Projects/example', projectId: 'example', projectName: 'Example', skillMode: 'symlink', target: '/Users/demo/.ageneat/library/skills/demo' },
            { scope: 'project', agentId: 'claude', path: '/Projects/design-workspace', projectId: 'design-workspace', projectName: 'Design workspace', skillMode: 'copy' },
            { scope: 'project', agentId: 'codex', path: '/Projects/review-workspace', projectId: 'review-workspace', projectName: 'Review workspace', skillMode: 'copy' },
          ] } }} />
          <ResourceUsageSection resourceId="mcp/empty" agentConfig={{ schemaVersion: 2, agents: {} }} usage={{ incomplete: false, issues: [], byResourceId: {} }} />
          <ResourceUsageSection resourceId="skill/unavailable" agentConfig={{ schemaVersion: 2, agents: {} }} />
        </div></ComponentRow>
        <ComponentRow name="SessionCard"><div className="component-gallery__session-examples"><div style={{ width: '100%', maxWidth: 560 }}>
          <Button variant="secondary" onClick={() => setSessionBusy((value) => !value)}>{sessionBusy ? '显示可用状态' : '显示禁用状态'}</Button>
          <SessionCard busy={sessionBusy} now={Date.parse('2026-08-05T02:00:00Z')} session={{ title: '解释插件缓存目录结构', projectPath: '/demo/ageneat', createdAt: '2026-08-05T00:00:00Z', updatedAt: '2026-08-05T01:00:00Z', preview: '加载个人中心页面，检查当前用户状态与控制台输出。', userMessageCount: 12, resumeCommand: 'claude --resume 12345678-1234-1234-1234-123456789012' }} onResume={() => showToast('恢复会话演示：不启动终端')} onDelete={() => setDialogOpen(true)} onCopy={() => showToast('复制命令演示')} />
        </div><div style={{ width: '100%', maxWidth: 560 }}><p>App 会话与不可用状态</p>
          {[true, false].map(available => <SessionCard key={String(available)} busy={sessionBusy} now={Date.parse('2026-08-05T02:00:00Z')} session={{ title: available ? 'Desktop 会话' : '来源未确认', projectPath: null, createdAt: null, updatedAt: null, preview: '', userMessageCount: 0, resumeCommand: available ? 'open "codex://threads/12345678-1234-1234-1234-123456789012"' : '', actions: { resume: available ? { kind: 'appLink', url: 'codex://threads/12345678-1234-1234-1234-123456789012' } : null, delete: false } }} onResume={() => showToast('恢复会话演示：不打开 App')} onDelete={() => {}} onCopy={() => showToast('复制命令演示')} />)}
        </div></div></ComponentRow>
        <ComponentRow name="PresetControls"><PresetControls current={null} agentIcons={galleryAgentIcons} modified={false} busy={false} canUpdate={false} canSave onUpdate={() => showToast('更新预设演示')} onSave={() => showToast('新建预设演示')} /></ComponentRow>
        <ComponentRow name="CollapsibleStage"><CollapsibleStage description="Static display only" status={<span>ready</span>} title="Organization stage"><span>Preview content</span></CollapsibleStage></ComponentRow>
        <ComponentRow name="ConflictCheck"><ConflictCheckDemo /></ComponentRow>
      </GallerySection>
    </GalleryContent>
  </main></ResourcePreviewRevealContext.Provider></ResourcePreviewLoaderContext.Provider></ResourcePreviewModeContext.Provider>
}

function componentAnchor(name: string) {
  return `gallery-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '')}`
}

function GalleryContent({ children }: { children: ReactNode }) {
  const [activeId, setActiveId] = useState<string | null>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const groups = Children.toArray(children).flatMap(section => {
    if (!isValidElement<{ title: string; children: ReactNode }>(section) || section.type !== GallerySection) return []
    return [{ title: section.props.title, names: Children.toArray(section.props.children).flatMap(row =>
      isValidElement<{ name: string }>(row) && row.type === ComponentRow ? [row.props.name] : [],
    ) }]
  })

  return <div className="component-gallery__layout">
    <nav aria-label="组件目录" className="component-gallery__nav" data-custom-scrollbar>
      <h2 className="component-gallery__nav-title">组件目录</h2>
      {groups.map(group => <div className="component-gallery__nav-group" key={group.title}>
        <h3>{group.title}</h3>
        <ul>{group.names.map(name => {
          const id = componentAnchor(name)
          return <li key={id}><a aria-current={activeId === id ? 'location' : undefined} href={`#${id}`} onClick={event => {
            event.preventDefault()
            const target = contentRef.current?.querySelector<HTMLElement>(`#${id}`)
            if (!target) return
            setActiveId(id)
            target.focus({ preventScroll: true })
            target.scrollIntoView({ block: 'start', behavior: 'instant' })
          }}>{name}</a></li>
        })}</ul>
      </div>)}
    </nav>
    <div className="component-gallery__content" ref={contentRef}>{children}</div>
  </div>
}

function GallerySection({ children, title }: { children: ReactNode, title: string }) {
  return <section className="component-gallery__section">
    <h2 className="component-gallery__section-title">{title}</h2>
    {children}
  </section>
}

function ComponentRow({ children, name, description, previewClassName = '' }: { children: ReactNode, name: string, description?: string, previewClassName?: string }) {
  return <section className="component-gallery__row" id={componentAnchor(name)} tabIndex={-1} aria-label={name}>
    <h3 className="component-gallery__name">{name}</h3>
    {description && <p className="component-gallery__description">{description}</p>}
    <div className={`component-gallery__preview ${previewClassName}`}>{children}</div>
  </section>
}

function ConfigurationRowsDemo() {
  const [removed, setRemoved] = useState(false)
  const [mode, setMode] = useState<'copy' | 'symlink'>('copy')
  const resource = { id: 'skill/demo', kind: 'skill' as const, name: 'demo', description: 'Preview example', path: '~/.ageneat/library/skills/demo', tags: [], estimatedTokens: 20, skillMode: mode, skillMetrics: { skillTotalBytes: 4096, preloadBytes: 80, fullLoadBytes: 1024, extraFileCount: 1 } }
  return <div style={{ width: '100%' }}><ResourcePreviewSection title="SKILL"><SkillMetricsHeader overview />
    <ReadonlyResource resource={{ ...resource, kind: 'mcp', name: 'node_repl', access: 'readOnly' }} showStatus managed={false} />
    <UserPluginRows busy={false} onToggle={() => {}} data={{ incomplete: false, issues: [], plugins: [true, false].map(enabled => ({ resourceType: enabled ? 'package' as const : 'extension' as const, identifier: `protected-${enabled}`, name: `Protected ${enabled ? 'on' : 'off'}`, enabled, readOnly: true, filePath: '.codex/config.toml', hash: 'gallery', validation: { identifier: `protected-${enabled}`, scope: 'user', passed: true, installationCheck: { passed: true }, configuration: { status: enabled ? 'enabled' : 'disabled', path: '.codex/config.toml' } } })) }} />
    <PluginPackageList><PluginPackageDemo id="demo-a" /><PluginPackageDemo id="demo-b" /></PluginPackageList>
    <ReadonlyResource resource={resource} showStatus managed />
    <ReadonlyResource resource={{ ...resource, skillMetrics: undefined, discovery: { managed: false, status: 'inLibrary' } }} showStatus />
    <ReadonlyResource resource={{ ...resource, skillMetrics: undefined, discovery: { managed: false, status: 'notInLibrary' } }} showStatus />
    <ReadonlyResource resource={{ ...resource, modified: true }} showStatus managed />
    <ReadonlyResource resource={{ ...resource, skillMode: 'symlink', modified: true }} showStatus managed={false} />
    <span>Library link<ResourceLinkIndicator target=".ageneat/library/skills/demo" /></span>
    <span>Direct target: Shared<ResourceLinkIndicator target="/home/demo/.agents/skills/demo" /></span>
    <SkillMetricsHeader />
    <NativeResourceRow resource={{ kind: 'skill', resourceId: resource.id, name: resource.name, path: '.agents/skills/demo', expectedHash: 'demo', target: '.ageneat/library/skills/demo', action: removed ? 'remove' : 'retain', managed: false, symlink: true, status: 'existing', skillMetrics: resource.skillMetrics }} mode={mode} disabled={false} onRemove={() => setRemoved(!removed)} onModeChange={setMode} />
    <NativeResourceRow resource={{ kind: 'skill', resourceId: 'skill/existing', name: 'existing', path: '.agents/skills/existing', expectedHash: 'existing', action: 'retain', managed: false, symlink: true, linkedToLibrary: true, directlyLinkedToLibrary: true, status: 'existing' }} disabled onRemove={() => {}} onModeChange={() => {}} />
    <PreviewResource resource={{ ...resource, skillMode: 'symlink' }} showPath={false} disabled onRemove={() => {}} />
  </ResourcePreviewSection></div>
}

function LinkedRemovalDemo() {
  const [open, setOpen] = useState(false)
  return <><Button onClick={() => setOpen(true)}>移除共享 Skill 提示</Button>{open && <LinkedSkillsRemovalDialog groups={[{ name: 'demo', paths: ['~/.claude/skills/demo', '~/.codex/skills/demo'] }]} onCancel={() => setOpen(false)} onConfirm={() => setOpen(false)} />}</>
}

function ConfigurationOverviewDemo() {
  const [status, setStatus] = useState<'notInLibrary' | 'importing' | 'added' | 'failed'>('notInLibrary')
  return <div style={{ width: '100%' }}><Button onClick={() => setStatus(current => current === 'notInLibrary' ? 'importing' : current === 'importing' ? 'added' : current === 'added' ? 'failed' : 'notInLibrary')}>Change status</Button><ManagedResources hideEmpty showLockIndicators hasProjectLock modifiedResources={[{ id: 'skill/modified', kind: 'skill', name: 'Modified native skill', description: '', path: '', previewPath: '.claude/skills/modified', tags: [], estimatedTokens: 0, modified: true, skillMode: 'copy' }]} resources={[{ id: 'skill/managed', kind: 'skill', name: 'Managed skill', description: '', path: '', tags: [], estimatedTokens: 0, skillMode: 'copy', skillDisplayMetrics: { skillTotalBytes: 8192, preloadBytes: 512 } }, { id: 'skill/linked-demo', kind: 'skill', name: 'Linked skill', description: '', path: '', tags: [], estimatedTokens: 0, skillMode: 'symlink', skillDisplayMetrics: { preloadBytes: 256 } }]} autoImports={{ rows: [{ resourceId: 'skill/native', kind: 'skill', name: 'Native skill', path: 'skills/native', status, ...(status === 'failed' ? { error: 'permissionDenied' } : {}) }], issues: [] }} /></div>
}


const demoImportServices: SkillImportServices = {
  availableTags: async () => ['coding', 'design'],
  prepareNpx: async (_session, _input, progress) => {
    progress({ downloadedBytes: 0, totalBytes: null, phase: 'installing' })
    await new Promise(resolve => setTimeout(resolve, 800))
    return [{ id: 'npx-demo', name: 'npx-demo', sizeBytes: 58368, checksum: 'npx-demo', description: 'npx demonstration only', source: 'https://github.com/demo/skills', status: 'ready' }]
  },
  prepareGithub: async (_session, url, progress) => {
    for (let step = 0; step <= 4; step += 1) { progress({ downloadedBytes: Math.floor(3355443 * step / 4), totalBytes: 3355443, bytesPerSecond: 3355443, phase: 'downloading' }); await new Promise(resolve => setTimeout(resolve, 250)) }
    progress({ downloadedBytes: 0, totalBytes: null, phase: 'checking' })
    return (url.includes('single') ? ['single'] : ['example-one', 'example-two']).map(id => ({ id, name: id, sizeBytes: 58368, checksum: id, description: 'GitHub demonstration only', source: `/demo/github/${id}`, status: 'ready' as const }))
  },
  begin: async () => 'gallery', discard: async () => {}, clear: async () => {}, cancel: async () => {},
  choose: async () => ['/demo/skills'], listenDrop: async () => () => {},
  prepare: async () => [
    { id: 'demo', name: 'demo-skill', sizeBytes: 58368, checksum: 'demo', description: 'Local demonstration only', source: '/demo/skills/demo', status: 'ready' },
    { id: 'conflict', name: 'existing-skill', sizeBytes: 1258291, checksum: 'conflict', description: '', source: '/demo/skills/existing', status: 'nameConflict', replacementChecksum: 'old-demo-hash' },
    { id: 'existing', name: 'same-skill', sizeBytes: 2048, checksum: 'same', description: '', source: '/demo/skills/same', status: 'alreadyInLibrary' },
  ],
  commit: async () => 'imported',
}
function SkillImportDemo() {
  const [open, setOpen] = useState(false)
  return <><Button onClick={() => setOpen(true)}>Preview skill import</Button>{open && <SkillImportDialog services={demoImportServices} onClose={() => setOpen(false)} onImported={() => {}} />}</>
}

function ApiKeyDemo() {
  const [open, setOpen] = useState(false)
  const [fail, setFail] = useState(false)
  const services: ApiKeyImportServices = {
    openUrl: async () => {},
    save: async request => ({ ok: true, value: { recordId: 'demo', displayName: request.displayName || 'Demo', maskedValue: '••••••••' } }),
    fetchModels: async () => {
      await new Promise(resolve => setTimeout(resolve, 800))
      return fail ? { ok: false, error: { code: 'operationFailed', params: { reason: 'unauthorized' } } } : { ok: true, value: [{ id: 'demo-model', name: 'Demo model' }] }
    },
  }
  return <><label><Checkbox checked={fail} onChange={event => setFail(event.target.checked)} />模拟模型获取失败</label><Button onClick={() => setOpen(true)}>Preview API key</Button>{open && <ApiKeyDialog services={services} onClose={() => setOpen(false)} onSaved={() => {}} />}</>
}

const readPreviewDemo = async () => {
  await new Promise(resolve => setTimeout(resolve, 800))
  return { text: Array.from({ length: 60 }, (_, index) => `第 ${index + 1} 行：首次异步加载后向下滚动，滑块应向下移动。`).join('\n'), truncated: false }
}

function AsyncResourcePreviewDemo() {
  const [revision, setRevision] = useState(0)
  return <div><ResourcePreviewReaderContext.Provider value={readPreviewDemo}>
    <EditResourcePreview key={revision} item={{ name: 'async-preview', kind: 'skill', source: { path: 'gallery/async-preview', resourceId: 'skill/async-preview', native: true } }}>异步预览：比较首次加载与再次打开的滚动方向</EditResourcePreview>
  </ResourcePreviewReaderContext.Provider><Button variant="secondary" onClick={() => setRevision(value => value + 1)}>重置首次加载</Button></div>
}

function InitialOverflowEditorDemo() {
  const [language, setLanguage] = useState<'markdown' | 'json'>('markdown')
  const [revision, setRevision] = useState(0)
  const [maximized, setMaximized] = useState(false)
  const [body, setBody] = useState(() => initialOverflowBody('markdown'))
  const reset = (next: 'markdown' | 'json') => {
    setLanguage(next)
    setBody(initialOverflowBody(next))
    setMaximized(false)
    setRevision(value => value + 1)
  }
  return <div style={{ width: '100%' }}>
    <Button variant="secondary" onClick={() => reset('markdown')}>首次加载长 Instruction</Button>
    <Button variant="secondary" onClick={() => reset('json')}>首次加载长 MCP</Button>
    <p>纵向滚动条位于右侧留白；滚动到底后切换最大化与还原，滑块应保持同步。</p>
    <div style={{ height: maximized ? 560 : 300, display: 'flex', marginTop: 12 }}>
      <InstructionEditor key={revision} language={language} body={body} onChange={setBody} onSave={() => {}} maximized={maximized} onToggleMaximize={() => setMaximized(value => !value)} />
    </div>
  </div>
}

function initialOverflowBody(language: 'markdown' | 'json') {
  const lines = Array.from({ length: 60 }, (_, index) => `第 ${index + 1} 行：首次加载长内容，检查滚动条。`)
  return language === 'json' ? JSON.stringify({ command: 'example', args: lines }, null, 2) : ['# 长内容首次加载', ...lines].join('\n')
}

function ExistingScrollDemo() {
  const root = useRef<HTMLDivElement>(null)
  const [enabled, setEnabled] = useState(true)
  const [outerDisabled, setOuterDisabled] = useState(false)
  const [long, setLong] = useState(true)
  return <div ref={root} data-scrollbar-scope><PageScrollbars enabled={enabled} root={root} /><label><Checkbox checked={enabled} onChange={event => setEnabled(event.target.checked)} />启用替换</label><label><Checkbox checked={long} onChange={event => setLong(event.target.checked)} />长内容</label><label><Checkbox checked={outerDisabled} onChange={event => setOuterDisabled(event.target.checked)} />关闭外层滚动（模拟进入编辑器）</label><div data-scrollbar-preview data-scrollbar-disabled={outerDisabled ? 'true' : undefined} style={{ width: 300, height: 140, padding: '8px 20px 12px 6px', overflow: outerDisabled ? 'hidden' : 'auto', border: '1px solid var(--border)', borderRadius: 14 }}>{Array.from({ length: long ? 20 : 1 }, (_, index) => <p key={index}>保留不对称边距 · 示例 {index + 1}</p>)}<Input placeholder="定位到底部，检查圆角避让" /></div></div>
}

function ApiKeyValueInputDemo() {
  const [value, setValue] = useState('sk_demo_1234567890abcdefghijkl')
  const [emptyValue, setEmptyValue] = useState('')
  return <><ApiKeyValueExample label="Editable · empty"><ApiKeyValue value={emptyValue} onValueChange={setEmptyValue} inputProps={{ density: 'compact', placeholder: 'Enter API key', 'aria-label': 'Empty API key' }} /></ApiKeyValueExample><ApiKeyValueExample label="Editable"><ApiKeyValue value={value} onValueChange={setValue} inputProps={{ density: 'compact', 'aria-label': 'Editable API key' }} /></ApiKeyValueExample><ApiKeyValueExample label="Editable · disabled"><ApiKeyValue value={value} onValueChange={setValue} inputProps={{ density: 'compact', disabled: true, 'aria-label': 'Disabled API key' }} /></ApiKeyValueExample></>
}

function ApiKeyValueExample({ children, label }: { children: ReactNode, label: string }) {
  return <div className="component-gallery__api-key-value-example"><span>{label}</span>{children}</div>
}

function PresetEditorDemo() {
  const [open, setOpen] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [demo] = useState(() => {
    const base = { description: '', tags: [], estimatedTokens: 20, path: 'gallery/demo' }
    let resources: LibraryResource[] = [
      { ...base, id: 'instruction/demo', kind: 'instruction', name: 'Demo instruction' },
      { ...base, id: 'skill/demo', kind: 'skill', name: 'Demo skill', skillMetrics: { skillTotalBytes: 1024, preloadBytes: 100, fullLoadBytes: 1000, extraFileCount: 1 } },
      { ...base, id: 'mcp/demo', kind: 'mcp', name: 'Demo MCP' },
      { ...base, id: 'plugin/claude/demo', kind: 'plugin', name: 'Claude plugin' },
      { ...base, id: 'plugin/codex/demo', kind: 'plugin', name: 'Codex plugin' },
    ]
    let sequence = 0
    return {
      load: async () => ({ ok: true as const, value: { resources, unavailableCount: 0 } }),
      owner: (items: readonly LibraryResource[]) => { const owners = new Set(items.filter(item => item.kind === 'plugin').map(item => item.id.split('/')[1])); return owners.size > 1 ? null : owners.has('claude') ? 'claude' as const : owners.has('codex') ? 'codex' as const : 'all' as const },
      save: async (draft: ReturnType<typeof presetDraft>, current?: LibraryResource) => {
        const id = current?.id ?? `preset/demo-${++sequence}`
        const saved: LibraryResource = { ...base, id, kind: 'preset', name: draft.name, checksum: String(sequence), preset: { resourceId: id, type: 'preset', name: draft.name, note: draft.note, agentId: 'all', resources: draft.selectedIds.map((resourceId, order) => ({ resourceId, ...(resourceId.startsWith('instruction/') ? { order } : {}) })), skillModes: draft.skillModes } }
        resources = [...resources.filter(item => item.id !== id), saved]
        return { ok: true as const, value: saved }
      },
    }
  })
  const [pins] = useState(() => ({ load: async () => ({ ok: true as const, value: { pinnedResourceIds: [] } }), set: async () => ({ ok: true as const, value: { pinnedResourceIds: [] } }) }))
  return <><Button onClick={() => setOpen(true)}>打开 Preset 编辑演示</Button>{open && <div style={{ position: 'fixed', inset: 24, zIndex: 600, background: 'var(--background)', display: 'flex', flexDirection: 'column' }}><span>{dirty ? '有未保存修改' : '已保存 / 空白'}</span><NewProjectPage mode="preset" agentConfig={{ schemaVersion: 2, agents: { claude: { resources: {}, info: { name: 'Claude', logo: galleryAgentIcons.claude, editions: ['cli'] } }, codex: { resources: {}, info: { name: 'Codex', logo: galleryAgentIcons.codex, editions: ['cli'] } } } }} services={demo} pinSettings={pins} onDirtyChange={setDirty} onBusyChange={() => {}} onCancel={() => setOpen(false)} /></div>}</>
}

function ConflictCheckDemo() {
  const [items, setItems] = useState(previewConflictItems)
  return <ConflictCheck
    items={items}
    onNewNameChange={(id, newName) => setItems(current => current.map(item => item.id === id ? { ...item, newName } : item))}
    onResolutionChange={(id, resolution) => setItems(current => current.map(item => item.id === id ? { ...item, resolution } : item))}
  />
}

function LocaleLayoutDemo() {
  const [chinese, setChinese] = useState(true)
  const [selected, setSelected] = useState<string | null>('skill')
  const [choice, setChoice] = useState('all')
  const [dialog, setDialog] = useState(false)
  const labels = chinese
    ? { title: '资源配置', save: '保存预设', cancel: '取消', disabled: '暂不可用', name: '名称', value: '资源库 Ageneat', all: '所有智能体', skill: 'skill', instruction: '提示词', plugin: '插件', long: '这是一个较长的资源名称，用于检查单行省略效果', body: '正文应保留自然换行。切换语言后，说明可以增加行数，但不能裁切文字，也不能遮挡下方操作。', open: '打开弹窗' }
    : { title: 'Resource configuration', save: 'Save preset', cancel: 'Cancel', disabled: 'Unavailable', name: 'Name', value: 'Ageneat Library', all: 'All agents', skill: 'Skill', instruction: 'Instruction', plugin: 'Plugin', long: 'A longer resource name for checking single-line truncation', body: 'Body text should wrap naturally. Switching languages may add lines, but must not clip text or overlap the actions below.', open: 'Open dialog' }
  return <div className="component-gallery__locale-demo">
    <Button variant="secondary" aria-pressed={chinese} onClick={() => setChinese(value => !value)}>中文 / English</Button>
    <section className="component-gallery__locale-sample" data-locale-layout={chinese ? 'zh-CN' : 'en-US'}>
      <PanelHeader title={labels.title} />
      <div className="component-gallery__locale-actions">
        <Button>{labels.save}</Button><Button variant="secondary">{labels.cancel}</Button><Button disabled>{labels.disabled}</Button>
      </div>
      <FormField label={labels.name}><Input key={`name-${chinese}`} defaultValue={labels.value} /></FormField>
      <FormField label={labels.name}><Input key={`compact-${chinese}`} density="compact" defaultValue={labels.value} /></FormField>
      <Input density="compact" disabled value={labels.disabled} aria-label={labels.disabled} />
      <SearchInput placeholder={labels.name} aria-label={labels.name} />
      <Select label={labels.all} value={choice} onChange={setChoice} options={[{ value: 'all', label: labels.all }, { value: 'long', label: labels.long }, { value: 'disabled', label: labels.disabled, disabled: true }]} />
      <ListContainer label={labels.title} activeId={selected} onSelect={setSelected} items={[{ id: 'skill', label: labels.skill }, { id: 'instruction', label: labels.instruction }, { id: 'long', label: labels.long, title: labels.long }, { id: 'plugin', label: labels.plugin, disabled: true }]} />
      <p>{labels.body}</p>
      <Textarea key={`body-${chinese}`} defaultValue={labels.body} aria-label={labels.name} />
      <Button variant="secondary" onClick={() => setDialog(true)}>{labels.open}</Button>
    </section>
    {dialog && <ActionDialog title={labels.title} onClose={() => setDialog(false)} footer={<Button onClick={() => setDialog(false)}>{labels.cancel}</Button>}><p>{labels.body}</p></ActionDialog>}
  </div>
}

export function InstructionFilesDemo() {
  const [pi, setPi] = useState(false)
  const sources = [{ path: pi ? 'AGENTS.md' : '.claude/CLAUDE.md', hash: 'demo', bytes: [...new TextEncoder().encode('Original prompt\n')] }]
  const resources = ['style', 'testing'].map(name => ({ id: `instruction/${name}`, kind: 'instruction' as const, name, path: `instructions/${name}.md`, tags: [], description: '', estimatedTokens: 20 }))
  const [files, setFiles] = useState(() => createInstructionFiles(sources))
  const [selected, setSelected] = useState<string[]>([])
  const [latest, setLatest] = useState<string>()
  const [busy, setBusy] = useState(false)
  const draft = reconcileInstructionModules(files, selected, latest)
  return <div style={{ width: '100%' }}>
    <label><Checkbox checked={pi} onChange={event => { const next = event.target.checked; setPi(next); setFiles(createInstructionFiles([{ ...sources[0], path: next ? 'AGENTS.md' : '.claude/CLAUDE.md' }])); setSelected([]); setLatest(undefined) }} />多个固定格式（Pi）</label>
    <label><Checkbox checked={busy} onChange={event => setBusy(event.target.checked)} />禁用编辑</label>
    {resources.map(resource => <label key={resource.id}><Checkbox disabled={busy} checked={selected.includes(resource.id)} onChange={event => setSelected(ids => event.target.checked ? [...ids, resource.id] : ids.filter(id => id !== resource.id))} />{resource.name}</label>)}
    <InstructionFileEditor files={draft} sources={sources} resources={resources} types={pi ? piInstructionTypes : demoInstructionTypes} scope="project" busy={busy} selectedPath={latest} onChange={setFiles} onLatest={(path, previousPath) => setLatest(current => !previousPath || current === previousPath ? path : current)} onRemoveResource={id => setSelected(ids => ids.filter(value => value !== id))} />
  </div>
}

function PluginPackageDemo({ id }: { id: string }) {
  const [rows, setRows] = useState<import('../../../contracts/plugin-children').PluginChild[]>([
    { field: 'extensions', path: 'extensions/hello.ts', name: 'hello.ts', enabled: true },
    { field: 'extensions', path: 'extensions/info.ts', name: 'info.ts', enabled: false },
    { field: 'skills', path: 'skills/research/SKILL.md', name: 'research', enabled: true },
  ])
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [disabled, setDisabled] = useState(false)
  const services = useMemo<import('../../../application/plugin-children').PluginChildrenServices>(() => ({
    load: async () => ({ ok: true, value: { children: rows, incomplete: false, enabled: rows.some(row => row.enabled), editable: rows.some(row => row.enabled) } }),
    setEnabled: async (_scope, _plugin, enabled) => {
      setRows(current => current.map(row => ({ ...row, enabled })))
      setRevision(value => value + 1)
      return { ok: true, value: { children: rows.map(row => ({ ...row, enabled })), incomplete: false, enabled, editable: enabled } }
    },
    toggle: async (_scope, _plugin, child, enabled) => {
      setRows(current => current.map(row => row.path === child.path ? { ...row, enabled } : row))
      setRevision(value => value + 1)
      return { ok: true, value: { children: rows.map(row => row.path === child.path ? { ...row, enabled } : row), incomplete: false, enabled: rows.some(row => row.path === child.path ? enabled : row.enabled), editable: rows.some(row => row.path === child.path ? enabled : row.enabled) } }
    },
  }), [rows])
  const plugin = { resourceType: 'package' as const, identifier: 'npm:' + id, name: id, enabled: rows.some(row => row.enabled), filePath: '.pi/settings.json', hash: String(revision) }
  return <PluginChildrenContext.Provider value={services}>
    <label><input type="checkbox" checked={disabled} onChange={event => setDisabled(event.target.checked)} /> Disabled</label>
    <PluginPackage plugin={plugin} busy={busy} disabled={disabled} onBusyChange={setBusy} onChange={async () => {}}>{(expand, enabled, togglePackage, loading) => <div className="project-preview-resource projects-overview-resource projects-overview-plugin">
      <span className="project-preview-resource__name">{expand}{id} <PluginResourceType type="package" /></span>
      <Switch label="Enable demo package" checked={enabled} disabled={disabled || busy || loading} onCheckedChange={enabled => togglePackage?.(enabled)} />
    </div>}</PluginPackage>
  </PluginChildrenContext.Provider>
}
