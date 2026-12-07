import { PiAdapter } from '../../../adapters/pi/adapter'
import { CodexAdapter } from '../../../adapters/codex/adapter'
import { findModel } from '../../../domain/providers/models'
import { ClaudeAdapter } from '../../../adapters/claude/adapter'
import { useMemo, useState } from 'react'
import { AgentApiOverview } from '../agents/agent-api-overview'
import type { AgentApiSettingsServices } from '../../../application/agent-api-settings'
import type { AgentApiSettings } from '../../../contracts/agent-api-settings'
import { Checkbox } from '../../components/form-controls'
export function AgentApiDemo({ agentId = 'claude', projectPath }: { agentId?: 'claude' | 'codex' | 'piAgent'; projectPath?: string }) {
  const agent = agentId === 'claude' ? {name:'Claude',logo:new URL('../../../../asset/agentlogo/claude.svg',import.meta.url).href} : agentId === 'piAgent' ? {name:'Pi',logo:new URL('../../../../asset/agentlogo/pi.svg',import.meta.url).href} : {name:'Codex',logo:new URL('../../../../asset/agentlogo/openai.svg',import.meta.url).href}
  const [failure,setFailure]=useState(false)
  const services=useMemo<AgentApiSettingsServices>(()=>{
    let state:AgentApiSettings={slots:[],activeId:null,revision:'demo',archivedIds:[]}
    const keys=['one','two','three','four'].map(id=>({recordId:id,displayName:`DeepSeek-${id}`,providerId:'deepseek',serviceId:'deepseek-payg',maskedValue:'••••••••',note:'演示数据，不写入文件',usages:[]}))
    const adapter = agentId === 'claude' ? new ClaudeAdapter() : agentId === 'piAgent' ? new PiAdapter() : new CodexAdapter()
    const roles: Record<string, string> =agentId !== 'claude' ? {} : {opus:'deepseek-v4-pro',sonnet:'deepseek-flash',haiku:'deepseek-flash',fable:'deepseek-v4-pro',subagent:'deepseek-flash'}
    return {
      supportsProject: () => adapter.apiConfiguration.supportedScopes.includes('project'),
      catalogOptions: (_agent, key) => (adapter.apiConfiguration.setup?.services[key.serviceId]?.catalogModels ?? []).map(id => ({ id, effortLevels: findModel(key.providerId, id, key.serviceId)?.capabilityOptions?.reasoning?.effortLevels ?? [] })),
      defaultDisplayName: (_agent, serviceId, modelId) => adapter.apiConfiguration.defaultDisplayName?.(serviceId, modelId) ?? modelId,
      loadPins:async()=>({ok:true,value:{pinnedResourceIds:['apiKey/two']}}),
      setup:()=>adapter.apiConfiguration.setup,
      eligible:()=>true,load:async()=>({ok:true,value:{settings:state,keys}}),
      fetchModels:async()=>failure?{ok:false,error:{code:'operationFailed',params:{}}}:{ok:true,value:[{id:'deepseek-flash',name:'Flash'},{id:'deepseek-v4-pro',name:'Pro'}]},
      apply:async(_agent,_revision,input,slotId,displayNames={},confirm,onCatalogStatus,onInitialPreview)=>{
        if (input.adaptationMode === 'official') onInitialPreview?.({token:'',needsConfirmation:false,path:'.pi/agent/models.json',removed:'{}',written:JSON.stringify({providers:{deepseek:{apiKey:'demo-key'}}},null,2)})
        await new Promise(resolve => setTimeout(resolve, 800))
        if (input.adaptationMode === 'official') onCatalogStatus?.(failure ? {source:'cache',modelIds:['deepseek-flash'],failure:'network'} : {source:'official',modelIds:['deepseek-flash']})
        if (!state.activeId && !await confirm?.({token:"demo",needsConfirmation:true,path:".claude/settings.json",removed:JSON.stringify({model:"previous-model"},null,2),written:JSON.stringify({model:input.model??"deepseek-flash"},null,2)})) return {ok:true,value:null}
        await new Promise(resolve => setTimeout(resolve, 800))
        const id=slotId??`slot-${Date.now()}`
        state={...state,activeId:id,slots:[...state.slots.filter(s=>s.id!==id),{id,displayNames,request:adapter.apiConfiguration.resolve({...input, roles: input.roles ?? roles})}]}
        return {ok:true,value:state}
      },
      activate:async(_agent,_revision,slot)=>{state={...state,activeId:slot.id};return {ok:true,value:state}},
      official:async(_agent,_revision,confirm)=>{if (!state.activeId && !await confirm?.({token:'demo',needsConfirmation:true,path:'.claude/settings.json',removed:JSON.stringify({model:'previous-model'},null,2),written:'{}'})) return {ok:true,value:null};state={...state,activeId:'official'};return {ok:true,value:state}},
      remove:async(_agent,_revision,id)=>{state={...state,slots:state.slots.filter(s=>s.id!==id)};return {ok:true,value:state}},
    }
  },[failure,agentId])
  return <><label><Checkbox checked={failure} onChange={e=>setFailure(e.target.checked)} />模拟 Fetch models 失败（切换时重置演示）</label><AgentApiOverview projectPath={projectPath} key={String(failure)} agentId={agentId} agent={agent} services={services} /></>
}
