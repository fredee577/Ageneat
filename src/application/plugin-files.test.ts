import { expect, it, vi } from 'vitest'
import { loadPluginFiles } from './plugin-files'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { NativeGateway } from './ports/native-gateway'
function setup(resources: unknown[]) {
  const adapters = {get: () => ({createUserScanRequest: () => ({agentId:'claude',relativePaths:[]}),interpretUserScan: () => ({resources})})} as unknown as AdapterRegistry
  const readNativePluginTree = vi.fn(async (_agent: string, path: string) => ({ok:true,value:{path,nodes:[],components:[]}}))
  const gateway = {readPluginSource:async () => ({ok:true,value:{agentId:'claude',identifier:'demo@market'}}),scanUserResources:async()=>({ok:true,value:{files:[]}}),readNativePluginTree} as unknown as NativeGateway
  return {adapters,gateway,readNativePluginTree}
}
it('按 Adapter 当前安装标识读取真实目录，不使用 Library 路径',async()=>{
  const {adapters,gateway,readNativePluginTree}=setup([{kind:'plugin',id:'plugin:demo@market',resolvedPath:'/home/.claude/plugins/cache/demo/v2'}])
  expect(await loadPluginFiles('plugin/claude/demo','~/.ageneat/library/plugins/claude/demo',adapters,gateway)).toEqual({ok:true,value:{path:'/home/.claude/plugins/cache/demo/v2',nodes:[],components:[]}})
  expect(readNativePluginTree).toHaveBeenCalledWith('claude','/home/.claude/plugins/cache/demo/v2')
})
it('未安装或路径不唯一时不读取 Library 作为替代',async()=>{
  for(const resources of [[],[1,2].map(()=>({kind:'plugin',id:'plugin:demo@market',resolvedPath:'/ambiguous'}))]) {
    const {adapters,gateway,readNativePluginTree}=setup(resources)
    expect(await loadPluginFiles('plugin/claude/demo','library',adapters,gateway)).toEqual({ok:true,value:null})
    expect(readNativePluginTree).not.toHaveBeenCalled()
  }
})

it('复用扫描组件数量，仅显示非零类型及 Hook 数量', async () => {
  const { adapters, gateway } = setup([{kind:'plugin',id:'plugin:demo@market',resolvedPath:'/plugin',skillCount:2,mcpCount:1,agentCount:0,hookFileCount:3}])
  const result = await loadPluginFiles('plugin/claude/demo', 'library', adapters, gateway)
  expect(result.ok && result.value?.components).toEqual([
    {label:'Skill',count:2}, {label:'MCP',count:1}, {label:'Hook',count:3},
  ])
})
