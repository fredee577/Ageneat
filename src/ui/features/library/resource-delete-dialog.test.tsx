import { beforeEach, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import type { ResourceDeletePreview } from '../../../contracts/resource-delete'
import { ResourceDeleteDialog } from './resource-delete-dialog'
import { ActionDialog } from '../../components/action-dialog'
const state = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, effects: [] as (() => void)[], mounted: false, ref: { current: false } }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: () => state.ref,
  useEffect: (effect: () => void) => { if (!state.mounted) state.effects.push(effect) },
  useState: (initial: unknown) => { const i=state.cursor++; if (!(i in state.values)) state.values[i]=initial; return [state.values[i],(next: unknown)=>{state.values[i]=typeof next==='function'?next(state.values[i]):next}] },
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
function find(node: unknown, match: (element: ReactElement<Record<string, any>>) => boolean): ReactElement<Record<string, any>> | undefined {
  if (Array.isArray(node)) return node.map(n=>find(n,match)).find(Boolean)
  if (!node || typeof node!=='object' || !('props' in node)) return
  const element=node as ReactElement<Record<string,any>>
  return match(element)?element:Object.values(element.props).map(n=>find(n,match)).find(Boolean)
}
beforeEach(()=>{state.values=[];state.cursor=0;state.effects=[];state.mounted=false;state.ref.current=false})
async function fixture(items: ResourceDeletePreview['items'] = [{scope:'library',item:'files',path:'/library/demo'}], resourceId = 'skill/demo', readOnly = false) {
  const preview={readOnly,resourceId,checksum:'fresh',items}
  const prepare=vi.fn(async()=>({ok:true as const,value:preview}))
  const remove=vi.fn(async()=>({ok:true as const,value:undefined}))
  const onDeleted=vi.fn(),onClose=vi.fn(),onArchive=vi.fn(async()=>true)
  const props: Parameters<typeof ResourceDeleteDialog>[0]={resourceId,name:'Demo',services:{prepare,remove},onDeleted,onClose,onArchive}
  const render=()=>{state.cursor=0;return ResourceDeleteDialog(props)}
  const initial=render(); expect(find(initial,e=>e.props.children==='projects.clearDelete')!.props.disabled).toBe(true)
  state.effects.forEach(e=>e());state.mounted=true;await new Promise(resolve=>setTimeout(resolve,0))
  return {render,prepare,remove,onDeleted,onClose,onArchive,props}
}
it('展示三列清单并提交经确认的校验值，双击不重复删除', async()=>{
  const f=await fixture();const tree=f.render()
  expect(find(tree,e=>e.type==='table')).toBeDefined()
  expect(find(tree,e=>e.props.className==='resource-delete-path')!.props.children).toBe('/library/demo')
  const button=find(tree,e=>e.props.children==='projects.clearDelete')!
  expect(button.props.disabled).toBe(false)
  button.props.onClick();button.props.onClick();await new Promise(resolve=>setTimeout(resolve,0))
  expect(f.remove).toHaveBeenCalledExactlyOnceWith({resourceId:'skill/demo',checksum:'fresh',ignoreAutoImport:false})
  expect(f.onDeleted).toHaveBeenCalledOnce()
})
it('取消不删除，Archive 只调用归档',async()=>{
  const f=await fixture();const dialog=find(f.render(),e=>e.type===ActionDialog)!
  find(dialog.props.footer,e=>e.props.children==='projects.clearCancel')!.props.onClick()
  expect(f.onClose).toHaveBeenCalledOnce();expect(f.remove).not.toHaveBeenCalled()
  find(dialog.props.footer,e=>e.props.children==='libraryPage.archive')!.props.onClick();await new Promise(resolve=>setTimeout(resolve,0))
  expect(f.onArchive).toHaveBeenCalledOnce();expect(f.remove).not.toHaveBeenCalled()
})
it('失败保留弹窗，禁止复用旧清单继续删除',async()=>{
  const f=await fixture();f.remove.mockResolvedValueOnce({ok:false,error:{code:'preconditionFailed',params:{reason:'skillDeleteChanged'}}} as never)
  find(f.render(),e=>e.props.children==='projects.clearDelete')!.props.onClick();await new Promise(resolve=>setTimeout(resolve,0))
  expect(f.onDeleted).not.toHaveBeenCalled();expect(find(f.render(),e=>e.props.role==='alert')).toBeDefined()
  expect(find(f.render(),e=>e.props.children==='projects.clearDelete')!.props.disabled).toBe(true)
})

it.each([
  [[], false, false],
  [[{scope:'preset',item:'reference',path:'/preset/demo.json'}], true, false],
  [[{scope:'project',item:'copy',path:'/project/demo'}], false, true],
  [[{scope:'user',item:'link',path:'/agent/demo'}], false, true],
  [[{scope:'preset',item:'reference',path:'/preset/demo.json'},{scope:'shared',item:'link',path:'/shared/demo'}], true, true],
] as [ResourceDeletePreview['items'], boolean, boolean][])('说明仅展示清单包含的引用类型 %j', async(items,preset,copyOrLink)=>{
  const f=await fixture([{scope:'library',item:'files',path:'/library/demo'},...items])
  const tree=f.render()
  for (const [number,visible] of [[1,true],[2,preset],[3,copyOrLink],[4,false]] as const) {
    expect(Boolean(find(tree,e=>e.type==='li' && e.props.children===`libraryPage.deleteSkillNote${number}`))).toBe(visible)
  }
})

it('MCP 表格显示条目并说明保留其他设置，不显示删除副本说明', async () => {
  const f = await fixture([{ scope: 'library', item: 'files', path: '/library/mcp/demo' }, { scope: 'user', item: 'entry', path: '/home/.claude.json' }], 'mcp/demo')
  const tree = f.render()
  expect(find(tree, e => e.props.children === 'libraryPage.deleteMcpEntryNote')).toBeDefined()
  expect(find(tree, e => e.props.children === 'libraryPage.deleteMcpResource')).toBeDefined()
  expect(find(tree, e => e.props.children === 'libraryPage.deleteSkillItem.entry')).toBeDefined()
  expect(find(tree, e => e.props.children === 'libraryPage.deleteSkillNote3')).toBeUndefined()
})

it.each([false, true])('Plugin 提示按实际引用显示，不展示不可撤销提示：%s', async references => {
  const f = await fixture([{ scope: 'library', item: 'files', path: '/library/plugin/demo' }, ...(references ? [{ scope: 'project' as const, item: 'entry' as const, path: '/project/settings.json' }, { scope: 'preset' as const, item: 'reference' as const, path: '/preset/demo.json' }] : [])], 'plugin/claude/demo')
  const tree = f.render()
  expect(find(tree, e => e.props.children === 'libraryPage.deletePluginInstalled')).toBeUndefined()
  expect(Boolean(find(tree, e => e.props.children === 'libraryPage.deletePluginProjects'))).toBe(references)
  expect(Boolean(find(tree, e => e.props.children === 'libraryPage.deletePluginPresets'))).toBe(references)
  expect(find(tree, e => e.props.children === 'libraryPage.deleteSkillNote4')).toBeUndefined()
  expect(find(tree, e => e.props.children === 'libraryPage.deletePluginUninstallHint')).toBeDefined()
})

it('缺失插件确认使用保留与移除，恢复后复检阻止清理', async () => {
  const f = await fixture([], 'plugin/codex/gone')
  f.props.missingPlugin = true
  f.props.beforeRemove = vi.fn(async () => false)
  const tree = f.render()
  expect(find(tree, e => e.type === ActionDialog)!.props.title).toBe('missingPlugin.title')
  expect(find(tree, e => e.props.children === 'libraryPage.archive')).toBeUndefined()
  find(tree, e => e.props.children === 'missingPlugin.keep')!.props.onClick()
  expect(f.remove).not.toHaveBeenCalled()
  find(tree, e => e.props.children === 'missingPlugin.remove')!.props.onClick()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(f.props.beforeRemove).toHaveBeenCalledOnce()
  expect(f.remove).not.toHaveBeenCalled()
  f.props.beforeRemove = vi.fn(async () => true)
  find(f.render(), e => e.props.children === 'missingPlugin.remove')!.props.onClick()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(f.remove).toHaveBeenCalledOnce()
})

it.each([['skill/demo', false, false], ['mcp/demo', false, false], ['plugin/codex/demo', false, false], ['mcp/demo', true, true], ['plugin/codex/demo', true, true]])('忽略选项默认值与只读范围一致 %s %s', async (id, readOnly, expected) => {
  const f = await fixture(undefined, id as string, readOnly as boolean)
  const tree = f.render()
  const label = find(tree, e => e.props.className === 'resource-delete-ignore')!
  const checkbox = find(label.props.children, e => typeof e.props.onChange === 'function')!
  expect(checkbox.props.checked).toBe(expected)
  expect(Boolean(find(tree, e => e.props.children === 'libraryPage.deleteReadonlyKeep'))).toBe(readOnly)
  checkbox.props.onChange({ target: { checked: !expected } })
  find(f.render(), e => e.props.children === 'projects.clearDelete')!.props.onClick()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(f.remove).toHaveBeenCalledWith(expect.objectContaining({ ignoreAutoImport: !expected }))
})
