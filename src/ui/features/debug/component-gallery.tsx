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
import { SkillCopyDialog } from '../library/skill-copy-dialog'
import { ResourcePreview, ResourcePreviewCard, ResourcePreviewReaderContext } from '../../components/resource-preview-card'
import { ResourceLockIndicator } from '../../components/resource-lock-indicator'
import { orderPinnedResources } from '../../../application/library-browser'
import { BookmarkButton } from '../../components/bookmark-button'
import { ReversibleRemove } from '../../components/reversible-remove'
import { lazy, Suspense } from 'react'
const CodeEditor = lazy(() => import('../../components/code-editor'))
import { FileTree } from '../../components/file-tree'
import { TagPicker } from '../../components/tag-picker'
import { Tag, TagAddButton } from '../../components/tag'
import { PanelHeader } from '../../components/panel-header'
import { DottedDivider } from '../../components/dotted-divider'
import { FailureCount } from '../../components/failure-count'
import { StatusToast, useStatusToast } from '../../components/status-toast'
import { ResourceList } from '../../components/resource-list'
import { ResourcePreviewSection } from '../../components/resource-preview-section'
import type { AppError } from '../../../contracts/app-error'
import { useRef, useState, type ReactNode } from 'react'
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
  reason: 'same skill name but different content',
  reference: { name: 'demo-skill', path: '~/.ageneat/library/skills/demo-skill', source: 'Ageneat library' },
  resolution: 'replace',
}]

const previewError: AppError = { code: 'scanFailed', params: { path: '/Users/demo/.config/ageneat.json' } }
const galleryAgentIcons = {
  claude: new URL('../../../../asset/agentlogo/claude.svg', import.meta.url).href,
  codex: new URL('../../../../asset/agentlogo/openai.svg', import.meta.url).href,
  piAgent: new URL('../../../../asset/agentlogo/pi.svg', import.meta.url).href,
}

interface ComponentGalleryProps {
  onClose: () => void
}

/** 组件库仅使用演示数据和本地交互，不接入真实业务能力。 / Gallery uses fixture data and local interactions, never real business operations. */
export function ComponentGallery({ onClose }: ComponentGalleryProps) {
  const { t } = useTranslation()
  const { notification, showToast, dismissToast } = useStatusToast()
  const [overlayPreviewOpen, setOverlayPreviewOpen] = useState(false)
  const [fieldErrorVisible, setFieldErrorVisible] = useState(false)
  const [skillCopyOpen, setSkillCopyOpen] = useState(false)
  const [editorText, setEditorText] = useState('# Instruction\nWrite **clear** answers with `examples`.\n\nSee [reference](https://example.com).')
  const [tagPickerOpen, setTagPickerOpen] = useState(false)
  const [pickerTags, setPickerTags] = useState(['larks'])
  const [availableDemoTags, setAvailableDemoTags] = useState(['doc', 'larks'])
  const [demoTagSelected, setDemoTagSelected] = useState(false)
  const [demoTagVisible, setDemoTagVisible] = useState(true)
  const skillHintAnchor = useRef<HTMLSpanElement>(null)
  const [galleryListActive, setGalleryListActive] = useState<string | null>('skill')
  const [galleryAgent, setGalleryAgent] = useState('all')
  const [gallerySelect, setGallerySelect] = useState('claude')
  const [galleryMiniAgent, setGalleryMiniAgent] = useState('claude')
  const [instructionDialogOpen, setInstructionDialogOpen] = useState(false)
  const instructionDemo = useRef<NativeInstructionServices>({ read: async () => ({ ok: true, value: { body: '# Example instruction\n\nKeep changes focused and review the result.', checksum: 'demo', tags: [] } }), save: async request => ({ ok: true, value: { body: request.body, checksum: 'demo-saved', tags: [] } }), reveal: async () => ({ ok: true, value: undefined }) })
  const instructionDemoTarget = useRef({ agentId: 'claude' as const, scope: 'user' as const, path: '', filePath: '/Users/demo/.claude/CLAUDE.md' })
  const [unsavedOpen, setUnsavedOpen] = useState(false)
  const [editorSaved, setEditorSaved] = useState('')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [sessionBusy, setSessionBusy] = useState(false)
  const [resourceCategory, setResourceCategory] = useState<string | null>('skill')
  const [resourceQuery, setResourceQuery] = useState('')
  const [resourceTag, setResourceTag] = useState('')
  const [resourcePins, setResourcePins] = useState(new Set<string>(['review']))
  const [resourceSelection, setResourceSelection] = useState(new Set(['review']))
  const [gallerySwitch, setGallerySwitch] = useState(false)
  const showTextCopied = () => showToast(t('session.copied'), 'success')

  const [removedExample, setRemovedExample] = useState(false)
  const [restoreExample, setRestoreExample] = useState(true)
  return <main className="component-gallery">

    <StatusToast notification={notification} onDismiss={dismissToast} />
    {instructionDialogOpen && <NativeInstructionContext.Provider value={instructionDemo.current}><EditorSavedContext.Provider value={() => showToast(t('libraryDetail.saved'), 'success')}><NativeInstructionDialog target={instructionDemoTarget.current} onClose={() => setInstructionDialogOpen(false)} onSaved={() => {}} /></EditorSavedContext.Provider></NativeInstructionContext.Provider>}
    {unsavedOpen && <UnsavedChangesDialog onKeepEditing={() => setUnsavedOpen(false)} onDiscard={() => { setEditorText(editorSaved); setUnsavedOpen(false) }} onSave={() => { setEditorSaved(editorText); setUnsavedOpen(false); showToast(t('libraryDetail.saved'), 'success') }} />}
    {dialogOpen && <ActionDialog title="确认操作示例" onClose={() => setDialogOpen(false)} footer={<>
      <Button variant="secondary" onClick={() => setDialogOpen(false)}>取消</Button>
      <Button onClick={() => { setDialogOpen(false); showToast('演示操作已确认') }}>确认</Button>
    </>}><p>仅演示焦点管理、Escape 关闭和确认操作，不修改真实数据。</p><HoverInfo showOnFocus={false} content="保留旧指令，追加写入新内容。"><Button variant="secondary">Append</Button></HoverInfo></ActionDialog>}
    <header className="component-gallery__header">
      <div>
        <p className="component-gallery__eyebrow">development / component reference</p>
        <h1 className="component-gallery__title">Component gallery</h1>
      </div>
      <Button className="component-gallery__close" onClick={onClose} variant="secondary">{t('debug.closeComponentGallery')}</Button>
    </header>

    <div className="component-gallery__content">
      <GallerySection title="基础 UI">
        <ComponentRow name="SVG symbols">
          {['minus', 'plus', 'chevron-right', 'chevron-down', 'check', 'close'].map(name => <span key={name} title={name} aria-label={name} role="img" className={`ui-symbol ui-symbol--${name}`} />)}
        </ComponentRow>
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
        <ComponentRow name="NativeInstructionDialog"><Button onClick={() => setInstructionDialogOpen(true)}>打开 Instruction 编辑弹窗</Button></ComponentRow>
        <ComponentRow name="InstructionEditor"><div style={{ height: 360, width: '100%', display: 'flex' }}><InstructionEditor body={editorText} onChange={setEditorText} dirty={editorText !== editorSaved} onSave={() => { setEditorSaved(editorText); showToast(t('libraryDetail.saved'), 'success') }} /></div><Button onClick={() => setUnsavedOpen(true)}>未保存提示（含 Save）</Button></ComponentRow>
        <ComponentRow name="CodeEditor">
          <p>点击行号选中整行，拖动选择多行；不包含末尾换行，行号本身不可选中。语法高亮仅区分文字颜色。</p>
          <Suspense fallback={<span>Loading…</span>}><CodeEditor value={editorText} onChange={setEditorText} /><CodeEditor language="json" value={'{"enabled": true}'} onChange={() => {}} disabled /></Suspense>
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
        <ComponentRow name="TagPicker">
          <div className="component-gallery__tags">
            {pickerTags.map(tag => <Tag key={tag} label={tag} selected variant="outline" removeLabel={`Remove ${tag}`} onRemove={() => setPickerTags(current => current.filter(value => value !== tag))} />)}
            <TagAddButton label="Choose tags" onClick={() => setTagPickerOpen(true)} />
            {tagPickerOpen && <TagPicker availableTags={availableDemoTags} selectedTags={pickerTags} onClose={() => setTagPickerOpen(false)} onApply={tags => { setPickerTags(tags); setAvailableDemoTags(current => [...new Set([...current, ...tags])]) }} />}
          </div>
        </ComponentRow>
        <ComponentRow name="PanelHeader">
          <div className="component-gallery__panel-headers">
            <PanelHeader title="Project Overview" description="Applies to this project session only." actions={<Button onClick={() => setDialogOpen(true)}>Edit</Button>} />
            <PanelHeader title="Project Sessions" actions={<Button variant="ghost" onClick={() => setDialogOpen(true)}>＋ New</Button>} />
            <PanelHeader title="brand-guidelines" actions={<IconButton disabled iconSrc="/asset/trash.svg" label="Delete resource" />} />
            <PanelHeader title="Long resource name that wraps inside a narrow panel" />
          </div>
        </ComponentRow>
        <ComponentRow name="Button">
          <div className="component-gallery__button-variants">
            <Button onClick={() => undefined}>Primary</Button>
            <Button onClick={() => undefined} variant="secondary">Secondary</Button>
            <Button onClick={() => undefined} variant="ghost">Ghost</Button>
            <Button onClick={() => undefined} variant="text">Text</Button>
            <Button disabled>Disabled</Button>
          </div>
        </ComponentRow>
        <ComponentRow name="IconTextButton"><div className="component-gallery__button-variants"><IconTextButton onClick={() => undefined}>应用指令</IconTextButton><IconTextButton iconSrc="/asset/save.svg" onClick={() => undefined} variant="secondary">保存预设</IconTextButton><IconTextButton disabled>禁用状态</IconTextButton></div></ComponentRow>
        <ComponentRow name="IconButton"><HoverInfo content="Create new copy"><IconButton className="icon-button--borderless library-copy-button" iconSrc="/asset/copy-plus.svg" label="Create new copy" onClick={() => setSkillCopyOpen(true)} /></HoverInfo><IconButton className="icon-button--borderless" iconSrc="/asset/trash.svg" label="Delete resource" disabled /><div className="component-gallery__button-variants"><IconButton label="默认闪耀星图标" onClick={() => undefined} /><IconButton iconSrc="/asset/plus.svg" label="新增" onClick={() => undefined} /><IconButton disabled label="禁用的闪耀星图标" /></div></ComponentRow>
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
        <ComponentRow name="PageScrollbars"><ExistingScrollDemo /></ComponentRow>
        <ComponentRow name="ApiKeyDialog"><ApiKeyDemo /></ComponentRow>
        <ComponentRow name="SkillImportDialog"><SkillImportDemo /></ComponentRow>
        <ComponentRow name="CloseButton"><CloseButton label="Close preview" onClick={() => showToast('Close clicked')} /><CloseButton label="Close unavailable" disabled /></ComponentRow>
        <ComponentRow name="Modal"><Button onClick={() => setOverlayPreviewOpen(true)}>Preview overlay</Button>{overlayPreviewOpen && createPortal(<ActionDialog title={<>Modal overlay<CloseButton placement="dialog" label="Close preview" onClick={() => setOverlayPreviewOpen(false)} /></>} closeOnBackdrop onClose={() => setOverlayPreviewOpen(false)} footer={<Button onClick={() => setOverlayPreviewOpen(false)}>Close</Button>}><p>Shared overlay · 60% black. Click outside or press Escape to close.</p></ActionDialog>, document.body)}<Modal footer={<Button onClick={() => undefined}>Close</Button>} title="Preview modal" titleId="component-gallery-modal-title"><p>Static content only.</p></Modal></ComponentRow>
        <ComponentRow name="ActionDialog"><Button variant="secondary" onClick={() => setDialogOpen(true)}>打开确认弹窗</Button></ComponentRow>
        <ComponentRow name="StatusToast"><div className="component-gallery__button-variants"><Button onClick={() => showToast(t('debug.statusToast.successMessage'), 'success')} variant="secondary">{t('debug.statusToast.showSuccess')}</Button><Button onClick={() => showToast(t('debug.statusToast.normalMessage'))} variant="secondary">{t('debug.statusToast.showNormal')}</Button><Button onClick={() => showToast(t('debug.statusToast.warningMessage'), 'warning')} variant="secondary">{t('debug.statusToast.showWarning')}</Button><Button onClick={() => showToast(t('debug.statusToast.errorMessage'), 'error')} variant="secondary">{t('debug.statusToast.showError')}</Button></div></ComponentRow>
        <ComponentRow name="FormField / Input / SearchInput / Select / Textarea / Checkbox / Radio"><div className="component-gallery__form-showcase"><FormField label="Input"><Input defaultValue={t('form.workspaceNameValue')} /></FormField><FormField label="Input compact"><Input density="compact" placeholder="Compact input" /></FormField><FormField label="Input compact disabled"><Input density="compact" disabled value="Disabled" /></FormField><FormField label="SearchInput"><SearchInput placeholder={t('resourceList.search')} /></FormField><div className="form-field"><span className="form-field__label">Select</span><Select label="Select" onChange={setGallerySelect} options={[{ value: 'claude', label: t('form.claudeCode') }, { value: 'codex', label: t('form.codex') }, { value: 'pi', label: t('form.piAgent') }]} value={gallerySelect} /></div><div className="form-field"><span className="form-field__label">Checkbox</span><div className="component-gallery__checkbox-variants"><label><Checkbox />Default</label><label><Checkbox defaultChecked />Selected</label><label><Checkbox disabled />Disabled</label></div></div><div className="form-field"><span className="form-field__label">Radio</span><div className="component-gallery__checkbox-variants"><label><Radio name="gallery-radio" />Default</label><label><Radio defaultChecked name="gallery-radio" />Selected</label><label><Radio disabled name="gallery-radio-disabled" />Disabled</label></div></div><FormField label="Textarea"><Textarea defaultValue={t('form.descriptionValue')} /></FormField></div></ComponentRow>
        <ComponentRow name="AgentPicker" previewClassName="component-gallery__preview--overflow-visible"><div style={{ width: 220 }}><AgentPicker label={t('projects.filter')} onChange={setGalleryAgent} options={[{ id: 'all', label: t('projects.all') }, ...(['claude', 'codex', 'piAgent'] as const).map((id) => ({ id, icon: galleryAgentIcons[id], label: t(`initialization.agents.${id}`) }))]} value={galleryAgent} /></div></ComponentRow>
        <ComponentRow name="AgentPicker-mini" previewClassName="component-gallery__preview--overflow-visible"><AgentPickerMini label={t('projects.filter')} onChange={setGalleryMiniAgent} options={(['claude', 'codex', 'piAgent'] as const).map((id) => ({ id, icon: galleryAgentIcons[id], label: t(`initialization.agents.${id}`) }))} value={galleryMiniAgent} /></ComponentRow>
        <ComponentRow name="TextDisplay"><div className="component-gallery__text-display-examples"><TextDisplay lines={1} onCopy={showTextCopied} text="/Users/demo/.local/share/claude/versions/2.1.215" /><div className="component-gallery__text-display-multiline"><TextDisplay lines={2} onCopy={showTextCopied} text={'Claude CLI cannot start normally.\nCommand: claude\nExecutable: /Users/demo/.local/share/claude/versions/2.1.215\nDiagnose the issue and propose the smallest fix. Preserve unrelated configuration.'} /><TextDisplay lines={2} onCopy={showTextCopied} overflow="expand" text={'The selected text is limited to two lines. When more content is present, this example provides a control to reveal the entire message without changing the surrounding layout.'} /></div></div></ComponentRow>
        <ComponentRow name="Switch · 30 × 16 px"><div className="component-gallery__switch-variants"><span><Switch checked={gallerySwitch} label="Toggle example" onCheckedChange={enabled => { setGallerySwitch(enabled); showToast(t(enabled ? 'projects.pluginEnabled' : 'projects.pluginDisabled', { name: 'example-plugin' }), enabled ? 'success' : 'error', enabled ? 'success' : 'ban') }} />{gallerySwitch ? 'On' : 'Off'}</span><span><Switch checked label="Enabled example" onCheckedChange={() => undefined} />On</span><span><Switch checked={false} disabled label="Disabled example" onCheckedChange={() => undefined} />Disabled</span></div></ComponentRow>
        <ComponentRow name="LoadingDots"><LoadingDots /></ComponentRow>
      </GallerySection>

      <GallerySection title="应用布局">
        <ComponentRow name="AppTopBar"><AppTopBar><span>static preview</span></AppTopBar></ComponentRow>
        <ComponentRow name="AppNavigation"><AppNavigation activeItem="library" onChange={() => undefined} /></ComponentRow>
      </GallerySection>

      <GallerySection title="业务共享 UI">
        <ComponentRow name="LinkedSkillsRemovalDialog"><LinkedRemovalDemo /></ComponentRow>
        <ComponentRow name="Configuration resource rows"><ConfigurationRowsDemo /></ComponentRow>
        <ComponentRow name="Configuration Overview"><ConfigurationOverviewDemo /></ComponentRow>
        <ComponentRow name="ResourceUsageSection"><div style={{ width: '100%' }}>
          <ResourceUsageSection resourceId="skill/demo" agentConfig={{ schemaVersion: 1, agents: {
            claude: { info: { name: 'Claude', logo: galleryAgentIcons.claude, editions: ['cli'] } },
            codex: { info: { name: 'Codex', logo: galleryAgentIcons.codex, editions: ['cli', 'desktop'] } },
          } }} usage={{ incomplete: false, issues: [], byResourceId: { 'skill/demo': [
            { scope: 'shared', agentId: 'agentsSharedSkills', path: '/Users/demo/.agents/skills', projectId: null, projectName: null, skillMode: 'symlink', target: '/Users/demo/.ageneat/library/skills/demo' },
            { scope: 'user', agentId: 'claude', path: '/Users/demo', projectId: null, projectName: null, skillMode: 'copy' },
            { scope: 'user', agentId: 'codex', path: '/Users/demo', projectId: null, projectName: null, skillMode: 'symlink', target: '/Users/demo/.ageneat/library/skills/demo' },
            { scope: 'project', agentId: 'codex', path: '/Projects/example', projectId: 'example', projectName: 'Example', skillMode: 'symlink', target: '/Users/demo/.ageneat/library/skills/demo' },
          ] } }} />
          <ResourceUsageSection resourceId="mcp/empty" agentConfig={{ schemaVersion: 1, agents: {} }} usage={{ incomplete: false, issues: [], byResourceId: {} }} />
          <ResourceUsageSection resourceId="skill/unavailable" agentConfig={{ schemaVersion: 1, agents: {} }} />
        </div></ComponentRow>
        <ComponentRow name="ProjectManagementIndicator"><div style={{ maxWidth: 280, width: '100%' }}><ListContainer
          activeId={null} label="Project management indicator" onSelect={() => undefined}
          items={[{ id: 'unmanaged', label: <span className="projects-project-label"><span>Ageneat</span><ProjectManagementIndicator managed={false} /></span> }, { id: 'managed', label: <span className="projects-project-label"><span>redbook</span><ProjectManagementIndicator managed /></span> }]}
        /></div></ComponentRow>
        <ComponentRow name="FieldError"><div style={{ width: 360 }}><FormField label="Example input"><Input aria-invalid={fieldErrorVisible} aria-describedby="gallery-field-error" defaultValue="example" /></FormField><FieldError id="gallery-field-error" message={fieldErrorVisible ? 'Use lowercase letters, numbers, and single hyphens (up to 128 characters).' : undefined} /><Button variant="secondary" onClick={() => setFieldErrorVisible(value => !value)}>{fieldErrorVisible ? 'Clear error' : 'Show error'}</Button></div></ComponentRow>
        <ComponentRow name="SkillCopyDialog"><Button onClick={() => setSkillCopyOpen(true)}>Create new copy</Button>{skillCopyOpen && <SkillCopyDialog resource={{ id: 'skill/demo', kind: 'skill', name: 'demo', tags: [], description: '', path: '~/.ageneat/library/skills/demo' }} items={[]} copy={async (_resource, name) => ({ ok: true, value: { resourceId: `skill/${name}`, path: `~/.ageneat/library/skills/${name}` } })} onClose={() => setSkillCopyOpen(false)} onCreated={() => { setSkillCopyOpen(false); showToast('副本创建演示：不写入文件') }} />}</ComponentRow>
        <ComponentRow name="ResourcePreviewCard"><div style={{ display: 'flex', gap: 24, flexWrap: 'wrap' }}>
          <ResourcePreview item={{ name: 'example-skill', kind: 'skill', description: 'Choose Resource / Edit: basic information only.', body: '# Example\nRead-only preview.' }}>Hover or focus for basic preview</ResourcePreview>
          <ResourcePreview showStatus item={{ name: 'example-mcp', kind: 'mcp', description: 'Overview: status and basic information.', body: '{"command":"node","env":{"TOKEN":"demo-value"}}', status: [['Current status', 'Modified'], ['Configuration path', '.mcp.json']] }}>Hover or focus for Overview preview</ResourcePreview>
          <ResourcePreview item={{ name: 'long-preview', kind: 'skill', description: '滚动验证：移入滚动条并拖动，拖动中移出浮窗，松开后检查关闭；也可用滚轮、键盘和 Escape。', body: Array.from({ length: 60 }, (_, index) => `第 ${index + 1} 行：预览长内容，检查滚动条定位与拖动交互。`).join('\n') }}>长内容预览：悬停或聚焦后拖动滚动条</ResourcePreview>
          <AsyncResourcePreviewDemo />
          <div className="resource-preview-card" style={{ position: 'relative', width: 360, zIndex: 'auto' }}><ResourcePreviewCard showStatus item={{ name: 'example-skill', kind: 'skill', status: [['Write mode', 'Symlink'], ['Link target', '/library/skills/example']], description: 'Static visual reference; hover examples above use the same component.' }} /></div>
        </div></ComponentRow>
        <ComponentRow name="ResourceLockIndicator"><div style={{ maxWidth: 280, width: '100%' }}><ListContainer
          activeId="selected" label="Resource lock indicator" onSelect={() => undefined}
          items={[{ id: 'locked', label: <span className="projects-project-label"><span>In Lock</span><ResourceLockIndicator locked hasProjectLock /></span> }, { id: 'unlocked', label: <span className="projects-project-label"><span>New configuration</span><ResourceLockIndicator locked={false} hasProjectLock={false} /></span> }, { id: 'selected', label: <span className="projects-project-label"><span>Edit configuration</span><ResourceLockIndicator locked={false} hasProjectLock /></span> }]}
        /></div></ComponentRow>
        <ComponentRow name="SessionCard"><div style={{ width: '100%', maxWidth: 560 }}>
          <Button variant="secondary" onClick={() => setSessionBusy((value) => !value)}>{sessionBusy ? '显示可用状态' : '显示禁用状态'}</Button>
          <SessionCard busy={sessionBusy} now={Date.parse('2026-08-05T02:00:00Z')} session={{ title: '解释插件缓存目录结构', projectPath: '/demo/ageneat', createdAt: '2026-08-05T00:00:00Z', updatedAt: '2026-08-05T01:00:00Z', preview: '加载个人中心页面，检查当前用户状态与控制台输出。', userMessageCount: 12, resumeCommand: 'claude --resume 12345678-1234-1234-1234-123456789012' }} onResume={() => showToast('恢复会话演示：不启动终端')} onDelete={() => setDialogOpen(true)} onCopy={() => showToast('复制命令演示')} />
        </div></ComponentRow>
        <ComponentRow name="SessionCard · App / unavailable"><div style={{ width: '100%', maxWidth: 560 }}>
          {[true, false].map(available => <SessionCard key={String(available)} busy={sessionBusy} now={Date.parse('2026-08-05T02:00:00Z')} session={{ title: available ? 'Desktop 会话' : '来源未确认', projectPath: null, createdAt: null, updatedAt: null, preview: '', userMessageCount: 0, resumeCommand: available ? 'open "codex://threads/12345678-1234-1234-1234-123456789012"' : '', actions: { resume: available ? { kind: 'appLink', url: 'codex://threads/12345678-1234-1234-1234-123456789012' } : null, delete: false } }} onResume={() => showToast('恢复会话演示：不打开 App')} onDelete={() => {}} onCopy={() => showToast('复制命令演示')} />)}
        </div></ComponentRow>
        <ComponentRow name="PresetControls"><PresetControls current={null} agentIcons={galleryAgentIcons} modified={false} busy={false} canUpdate={false} canSave onUpdate={() => showToast('更新预设演示')} onSave={() => showToast('新建预设演示')} /></ComponentRow>
        <ComponentRow name="ListContainer"><div style={{ height: 150, maxWidth: 560, width: '100%' }}><ListContainer
          activeId={galleryListActive} label={t('resourceList.categories')} onSelect={setGalleryListActive}
          items={[{ id: 'instruction', label: t('newProject.categories.instruction') }, { id: 'skill', label: t('newProject.categories.skill'), trailing: <span>× 6</span> }, { id: 'plugin', label: t('newProject.categories.plugin'), disabled: true }]}
        /></div></ComponentRow>
        <ComponentRow name="ResourceList"><div className="component-gallery__resource-list-demo"><ResourceList
          pinnedIds={resourcePins} onTogglePin={id => setResourcePins(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next })}
          title="Choose Resource" subtitle="Ageneat Library"
          categories={[{ id: 'skill', label: 'skill' }, { id: 'plugin', label: 'plugin' }]}
          activeCategory={resourceCategory} onCategoryChange={setResourceCategory}
          items={orderPinnedResources((resourceCategory === 'plugin' ? [{ id: 'plugin-demo', label: 'demo-plugin' }] : [{ id: 'review', label: 'code-review' }, { id: 'design', label: 'design-review' }, ...Array.from({ length: 16 }, (_, index) => ({ id: `scroll-demo-${index}`, label: `scroll-example-${index + 1}` }))]).filter((item) => item.label.includes(resourceQuery)).map(item => ({ ...item, preview: { name: item.label, kind: resourceCategory === 'plugin' ? 'plugin' as const : 'skill' as const, description: 'Read-only resource preview.' } })), [...resourcePins])}
          selectedIds={resourceSelection} onToggleItem={(id) => setResourceSelection((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next })}
          tags={['engineering']} activeTag={resourceTag} onTagChange={setResourceTag}
          query={resourceQuery} onQueryChange={setResourceQuery} emptyMessage="No resources"
        /></div></ComponentRow>
        <ComponentRow name="DottedDivider"><div className="component-gallery__divider-examples"><DottedDivider /><div className="component-gallery__divider-title"><span>分组标题</span><DottedDivider /></div></div></ComponentRow>
        <ComponentRow name="ResourcePreviewSection"><ResourcePreviewSection title="INSTRUCTION"><span>ageneat-default-project</span></ResourcePreviewSection></ComponentRow>
        <ComponentRow name="ApiKeyValue"><div className="component-gallery__api-key-value-examples">
          <ApiKeyValueExample label="Masked · reveal available"><ApiKeyValue maskedValue="sk_d••••••mnop" value={null} loadValue={async () => 'sk_demo_1234567890abcdefghijkl'} /></ApiKeyValueExample>
          <ApiKeyValueInputDemo />
          <ApiKeyValueExample label="Full value"><ApiKeyValue value="sk_demo_1234567890abcdefghijkl" /></ApiKeyValueExample>
          <ApiKeyValueExample label="Masked · unavailable"><ApiKeyValue maskedValue="sk_d••••••mnop" value={null} /></ApiKeyValueExample>
          <ApiKeyValueExample label="Unavailable"><ApiKeyValue value={null} /></ApiKeyValueExample>
        </div></ComponentRow>
        <ComponentRow name="LocalFileActions"><LocalFileActions displayPath="~/.ageneat/library/demo.md" onReveal={() => undefined} title="/Users/demo/.ageneat/library/demo.md" /></ComponentRow>
        <ComponentRow name="OperationErrorModal"><OperationErrorModal error={previewError} onClose={() => undefined} /></ComponentRow>
      </GallerySection>

      <GallerySection title="整理流程专用">
        <ComponentRow name="FailureCount"><CollapsibleStage title={<>SKILL<FailureCount count={2} /></>} status={<span className="backup-complete organize-stage-complete"><span aria-hidden="true" className="ui-symbol ui-symbol--check" /></span>} /><CollapsibleStage title={<>PLUGIN<FailureCount count={0} /></>} status={<span className="backup-complete organize-stage-complete"><span aria-hidden="true" className="ui-symbol ui-symbol--check" /></span>} /></ComponentRow>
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

function ComponentRow({ children, name, previewClassName = '' }: { children: ReactNode, name: string, previewClassName?: string }) {
  return <section className="component-gallery__row">
    <h3 className="component-gallery__name">{name}</h3>
    <div className={`component-gallery__preview ${previewClassName}`}>{children}</div>
  </section>
}

function ConfigurationRowsDemo() {
  const [removed, setRemoved] = useState(false)
  const [mode, setMode] = useState<'copy' | 'symlink'>('copy')
  const resource = { id: 'skill/demo', kind: 'skill' as const, name: 'demo', description: 'Preview example', path: '~/.ageneat/library/skills/demo', tags: [], estimatedTokens: 20, skillMode: mode, skillMetrics: { skillTotalBytes: 4096, preloadBytes: 80, fullLoadBytes: 1024, extraFileCount: 1 } }
  return <div style={{ width: '100%' }}><ResourcePreviewSection title="SKILL"><SkillMetricsHeader overview />
    <ReadonlyResource resource={resource} showStatus managed />
    <ReadonlyResource resource={{ ...resource, skillMetrics: undefined, discovery: { managed: false, status: 'inLibrary' } }} showStatus />
    <ReadonlyResource resource={{ ...resource, skillMetrics: undefined, discovery: { managed: false, status: 'notInLibrary' } }} showStatus />
    <ReadonlyResource resource={{ ...resource, modified: true }} showStatus managed />
    <ReadonlyResource resource={{ ...resource, skillMode: 'symlink', modified: true }} showStatus managed={false} />
    <span>Library link<ResourceLinkIndicator target=".ageneat/library/skills/demo" /></span>
    <span>External link<ResourceLinkIndicator target="/home/demo/.agents/skills/demo" /></span>
    <SkillMetricsHeader />
    <NativeResourceRow resource={{ kind: 'skill', resourceId: resource.id, name: resource.name, path: '.agents/skills/demo', expectedHash: 'demo', target: '.ageneat/library/skills/demo', action: removed ? 'remove' : 'retain', managed: false, symlink: true, status: 'existing', skillMetrics: resource.skillMetrics }} mode={mode} disabled={false} onRemove={() => setRemoved(!removed)} onModeChange={setMode} />
    <NativeResourceRow resource={{ kind: 'skill', resourceId: 'skill/existing', name: 'existing', path: '.agents/skills/existing', expectedHash: 'existing', action: 'retain', managed: false, symlink: true, linkedToLibrary: true, status: 'existing' }} disabled onRemove={() => {}} onModeChange={() => {}} />
    <PreviewResource resource={{ ...resource, skillMode: 'symlink' }} showPath={false} disabled onRemove={() => {}} />
  </ResourcePreviewSection></div>
}

function LinkedRemovalDemo() {
  const [open, setOpen] = useState(false)
  return <><Button onClick={() => setOpen(true)}>移除共享 Skill 提示</Button>{open && <LinkedSkillsRemovalDialog groups={[{ name: 'demo', paths: ['~/.claude/skills/demo', '~/.codex/skills/demo'] }]} onCancel={() => setOpen(false)} onConfirm={() => setOpen(false)} />}</>
}

function ConfigurationOverviewDemo() {
  const [status, setStatus] = useState<'notInLibrary' | 'importing' | 'added' | 'failed'>('notInLibrary')
  return <div style={{ width: '100%' }}><Button onClick={() => setStatus(current => current === 'notInLibrary' ? 'importing' : current === 'importing' ? 'added' : current === 'added' ? 'failed' : 'notInLibrary')}>Change status</Button><ManagedResources hideEmpty showLockIndicators hasProjectLock modifiedResources={[{ id: 'skill/modified', kind: 'skill', name: 'Modified native skill', description: '', path: '', previewPath: '.claude/skills/modified', tags: [], estimatedTokens: 0, modified: true, skillMode: 'copy' }]} resources={[{ id: 'skill/managed', kind: 'skill', name: 'Managed skill', description: '', path: '', tags: [], estimatedTokens: 0 }]} autoImports={{ rows: [{ resourceId: 'skill/native', kind: 'skill', name: 'Native skill', path: 'skills/native', status, ...(status === 'failed' ? { error: 'permissionDenied' } : {}) }], issues: [] }} /></div>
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
    <ResourcePreview key={revision} item={{ name: 'async-preview', kind: 'skill', source: { path: 'gallery/async-preview', resourceId: 'skill/async-preview', native: true } }}>异步预览：比较首次加载与再次打开的滚动方向</ResourcePreview>
  </ResourcePreviewReaderContext.Provider><Button variant="secondary" onClick={() => setRevision(value => value + 1)}>重置首次加载</Button></div>
}

function ExistingScrollDemo() {
  const root = useRef<HTMLDivElement>(null)
  const [enabled, setEnabled] = useState(true)
  const [long, setLong] = useState(true)
  return <div ref={root} data-scrollbar-scope><PageScrollbars enabled={enabled} root={root} /><label><Checkbox checked={enabled} onChange={event => setEnabled(event.target.checked)} />启用替换</label><label><Checkbox checked={long} onChange={event => setLong(event.target.checked)} />长内容</label><div data-scrollbar-preview style={{ width: 300, height: 140, padding: '8px 20px 12px 6px', overflow: 'auto', border: '1px solid var(--border)', borderRadius: 14 }}>{Array.from({ length: long ? 20 : 1 }, (_, index) => <p key={index}>保留不对称边距 · 示例 {index + 1}</p>)}<Input placeholder="定位到底部，检查圆角避让" /></div></div>
}

function ApiKeyValueInputDemo() {
  const [value, setValue] = useState('sk_demo_1234567890abcdefghijkl')
  const [emptyValue, setEmptyValue] = useState('')
  return <><ApiKeyValueExample label="Editable · empty"><ApiKeyValue value={emptyValue} onValueChange={setEmptyValue} inputProps={{ density: 'compact', placeholder: 'Enter API key', 'aria-label': 'Empty API key' }} /></ApiKeyValueExample><ApiKeyValueExample label="Editable"><ApiKeyValue value={value} onValueChange={setValue} inputProps={{ density: 'compact', 'aria-label': 'Editable API key' }} /></ApiKeyValueExample><ApiKeyValueExample label="Editable · disabled"><ApiKeyValue value={value} onValueChange={setValue} inputProps={{ density: 'compact', disabled: true, 'aria-label': 'Disabled API key' }} /></ApiKeyValueExample></>
}

function ApiKeyValueExample({ children, label }: { children: ReactNode, label: string }) {
  return <div className="component-gallery__api-key-value-example"><span>{label}</span>{children}</div>
}
