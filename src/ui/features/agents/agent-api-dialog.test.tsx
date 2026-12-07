import { afterEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'
import { PiAdapter } from '../../../adapters/pi/adapter'
import type { AgentApiSettingsServices } from '../../../application/agent-api-settings'
import { AgentApiDialog } from './agent-api-dialog'
import '../../i18n'
vi.mock('react-dom', async importOriginal => ({ ...await importOriginal<typeof import('react-dom')>(), createPortal: (node: ReactNode) => node }))
vi.mock('../../components/action-dialog', () => ({ ActionDialog: ({ children }: { children: ReactNode }) => <div>{children}</div> }))
vi.mock('./agent-api-change-confirmation', () => ({ useAgentApiChangeConfirmation: () => ({ confirm: vi.fn(), dialog: null }) }))
afterEach(() => vi.unstubAllGlobals())
function render(mode: 'official' | 'custom', serviceId = 'deepseek-payg') {
  vi.stubGlobal('document', { body: {} })
  const adapter = new PiAdapter()
  const services = {setup:()=>adapter.apiConfiguration.setup, eligible:()=>true, loadPins:vi.fn(), apply:vi.fn()} as unknown as AgentApiSettingsServices
  const html = renderToStaticMarkup(<AgentApiDialog agentId="piAgent" agent={{name:'Pi',logo:''}} services={services} settings={{slots:[],activeId:null,revision:'r',archivedIds:[]}} keys={[{recordId:'demo',serviceId,providerId:'deepseek',displayName:'Demo',maskedValue:'•••',note:'',usages:[]}]} slot={{id:'slot',displayNames:{},request:{agentId:'piAgent',scope:'user',resourceId:'apiKey/demo',serviceId,model:'deepseek-flash',roles:{},protocol:'openaiChat',adaptationMode:mode}}} onClose={()=>{}} onSaved={()=>{}} onReload={async()=>{}} />)
  return {html,services}
}
it('官方模式展示单选和说明，不渲染自定义槽位或发起请求', () => {
  const {html,services}=render('official')
  expect(html).toContain('role="radiogroup"')
  expect(html).not.toContain('hover-info--black')
  expect(html).toContain('Pi official adaptation')
  expect(html).toContain('pi update --models')
  expect(html).not.toContain('Fetch models to customize')
  expect(services.apply).not.toHaveBeenCalled()
})
it('自定义模式复用通用预设，不展示官方说明', () => {
  const {html}=render('custom')
  expect(html).toContain('Fetch models to customize')
  expect(html).not.toContain('pi update --models')
})
it('无官方映射的服务只能显示自定义模块', () => {
  const {html}=render('official','qwen-payg-china')
  expect(html).toContain('Fetch models to customize')
  expect(html).toContain('disabled=""')
  expect(html).not.toContain('pi update --models')
})
