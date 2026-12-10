import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseAgentConfig, resolveAgentUi } from './agent-ui-policy'
import { agentConfig } from '../app/agent-config'
import { useAgentUI } from '../ui/hooks/use-agent-ui'
import type { AgentInstallationState } from '../contracts/agent-config'

const fixture = () => ({ schemaVersion: 2, agents: { codex: {
  resources: {}, info: { name: 'Codex', logo: '/asset/agentlogo/openai.svg', editions: ['cli', 'desktop'] },
  ui: { projects: { sessionDelete: { when: 'desktopInstalled', availability: 'hidden', reason: '请在客户端管理' } } },
} } })

describe('Agent UI 配置', () => {
  it('读取实际配置，并隔离 Agent、页面和控件', () => {
    expect(resolveAgentUi(agentConfig, 'codex', 'projects', 'sessionDelete', { desktop: true })).toMatchObject({ visible: false, disabled: true })
    expect(resolveAgentUi(agentConfig, 'claude', 'projects', 'sessionDelete', { desktop: true })).toEqual({ visible: true, disabled: false })
    expect(resolveAgentUi(agentConfig, 'codex', 'projects', 'sessionResume', { desktop: true })).toEqual({ visible: true, disabled: false })
    expect(resolveAgentUi(agentConfig, 'codex', 'newProject', 'apply')).toEqual({ visible: true, disabled: false })
  })
  it.each([undefined, {}, { desktop: null }, { desktop: false }, { cli: true }])('未确认安装 Desktop 时不应用条件限制：%j', (installation) => {
    expect(resolveAgentUi(parseAgentConfig(fixture()), 'codex', 'projects', 'sessionDelete', installation)).toEqual({ visible: true, disabled: false })
  })
  it('支持无条件禁用及原因，无条件隐藏不依赖原生版本声明', () => {
    const config = parseAgentConfig({ schemaVersion: 2, agents: { codex: {
      resources: {}, info: { name: 'Codex', logo: '/logo.svg', editions: ['cli'] },
      ui: { projects: { sessionDelete: { availability: 'disabled', reason: '暂停' }, modelInfo: { availability: 'hidden' } } },
    } } })
    expect(resolveAgentUi(config, 'codex', 'projects', 'sessionDelete')).toEqual({ visible: true, disabled: true, reason: '暂停' })
    expect(resolveAgentUi(config, 'codex', 'projects', 'modelInfo')).toEqual({ visible: false, disabled: true })
  })
  it.each([
    ['未知根字段', (value: any) => { value.version = 1 }],
    ['错误版本', (value: any) => { value.schemaVersion = 1 }],
    ['未知 Agent', (value: any) => { value.agents.codexCli = value.agents.codex }],
    ['未知字段', (value: any) => { value.agents.codex.defaults = {} }],
    ['重复版本形态', (value: any) => { value.agents.codex.info.editions = ['cli', 'cli'] }],
    ['未知版本形态', (value: any) => { value.agents.codex.info.editions = ['web'] }],
    ['未知页面', (value: any) => { value.agents.codex.ui.project = {} }],
    ['未知控件', (value: any) => { value.agents.codex.ui.projects.sessionDelte = {} }],
    ['未知条件', (value: any) => { value.agents.codex.ui.projects.sessionDelete.when = 'anything' }],
    ['不支持 enabled', (value: any) => { value.agents.codex.ui.projects.sessionDelete.availability = 'enabled' }],
    ['错误原因类型', (value: any) => { value.agents.codex.ui.projects.sessionDelete.reason = false }],
    ['未知规则字段', (value: any) => { value.agents.codex.ui.projects.sessionDelete.class = 'delete' }],
    ['未知资源', (value: any) => { value.agents.codex.resourcePicker = { plugins: { load: false } } }],
    ['资源条件不在本轮范围', (value: any) => { value.agents.codex.resourcePicker = { plugin: { load: false, when: 'desktopInstalled' } } }],
  ])('配置错误明确报错：%s', (_, mutate) => {
    const value = fixture()
    mutate(value)
    expect(() => parseAgentConfig(value)).toThrow('Invalid agent-config:')
  })
  it('校验资源声明但不将其隐式映射为 UI 限制', () => {
    expect(agentConfig.agents.codex?.resources.project?.plugin).toEqual({})
    expect(resolveAgentUi(agentConfig, 'codex', 'newProject', 'apply')).toEqual({ visible: true, disabled: false })
  })
  it('Hook 使用调用方提供的当前 Agent 安装状态', () => {
    function Probe({ installation }: { installation: AgentInstallationState }) {
      const ui = useAgentUI('codex', 'projects', installation)
      return createElement('span', null, JSON.stringify(ui.get('sessionDelete')))
    }
    expect(renderToStaticMarkup(createElement(Probe, { installation: { desktop: true } }))).toContain('&quot;visible&quot;:false')
    expect(renderToStaticMarkup(createElement(Probe, { installation: { desktop: false } }))).toContain('&quot;visible&quot;:true')
  })
})

// 仅编译检查业务 ID，禁止通过任意字符串绕过类型约束。 / Compile-check business IDs rather than accepting arbitrary strings.
function checkControlTypes() {
  // @ts-expect-error 页面不匹配 / Wrong page.
  resolveAgentUi(agentConfig, 'codex', 'newProject', 'sessionDelete')
  // @ts-expect-error 控件拼写错误 / Misspelled control.
  resolveAgentUi(agentConfig, 'codex', 'projects', 'sessionDelte')
}
void checkControlTypes

it('常用链接保持配置顺序，拒绝非 HTTPS、重复标识和未知字段', () => {
  const valid = () => ({ ...fixture(), agents: { pi: { info: { name: 'Pi', logo: '/pi.svg', editions: ['cli'] }, resources: {}, links: [{ id: 'website', url: 'https://pi.dev/' }, { id: 'marketplace', url: 'https://pi.dev/packages' }] } } })
  expect(parseAgentConfig(valid()).agents.pi?.links?.map(link => link.id)).toEqual(['website', 'marketplace'])
  for (const url of ['javascript:alert(1)', 'file:///tmp/demo', 'http://pi.dev/', 'https://user:secret@pi.dev/']) {
    const config = valid(); config.agents.pi.links[0].url = url
    expect(() => parseAgentConfig(config)).toThrow('Invalid agent-config')
  }
  const duplicate = valid(); duplicate.agents.pi.links[1].id = 'website'
  expect(() => parseAgentConfig(duplicate)).toThrow('Invalid agent-config')
})
