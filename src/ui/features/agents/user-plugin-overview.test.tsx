import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
vi.mock('../../../app/development-diagnostics', () => ({ isDevelopmentDiagnostics: false }))
import '../../i18n'
import { UserPluginRows } from './user-plugin-overview'
import { ManagedResources } from '../projects/project-overview'
import type { UserPlugin } from '../../../application/user-plugin'
function plugin(status: 'enabled' | 'disabled' | 'unconfigured', passed = true): UserPlugin {
  return { identifier: 'demo@market', name: 'demo', enabled: status === 'unconfigured' ? null : status === 'enabled', filePath: '.codex/config.toml', hash: 'hash', validation: {
    identifier: 'demo@market', scope: 'user', passed,
    installationCheck: { passed, ...(!passed ? { reason: 'missingFiles' as const } : {}) },
    configuration: { status, path: '/home/.codex/config.toml', ...(status === 'unconfigured' ? { reason: 'missingEnabledField' as const } : {}) },
  } }
}
it('状态无法确认不渲染关闭开关，安装异常展示原因并禁用开关', () => {
  const render = (value: UserPlugin) => renderToStaticMarkup(<UserPluginRows data={{ plugins: [value], issues: [], incomplete: false }} busy={false} onToggle={vi.fn()} />)
  const unknown = render(plugin('unconfigured', false))
  expect(unknown).toContain('Unknown')
  expect(unknown).not.toContain('role="switch"')
  const invalid = render(plugin('enabled', false))
  expect(invalid).toContain('Plugin files missing')
  expect(invalid).toContain('disabled')
  expect(invalid).toContain('aria-checked="true"')
  const disabled = render(plugin('disabled'))
  expect(disabled).not.toContain('title="demo@market"')
  expect(disabled).toContain('aria-checked="false"')
  expect(disabled).not.toContain('disabled=""')
})
it('用户原生列表覆盖 Library 内容，空列表仍保留 Plugin 栏目', () => {
  const html = renderToStaticMarkup(<ManagedResources pluginContent={<></>} hideEmpty resources={[{ id: 'plugin/old', kind: 'plugin', name: 'old-lock-plugin', path: '', description: '', tags: [], estimatedTokens: 0 }]} />)
  expect(html).toContain('PLUGIN')
  expect(html).not.toContain('old-lock-plugin')
})

it('处理中保留开关状态，目标标记为 progress，其他有效开关等待', () => {
  const first = plugin('enabled')
  const second = { ...plugin('disabled'), identifier: 'other@market' }
  const html = renderToStaticMarkup(<UserPluginRows data={{ plugins: [first, second], issues: [], incomplete: false }} busy pending={first.identifier} onToggle={vi.fn()} />)
  expect(html).toContain('user-plugin-switch--pending')
  expect(html).toContain('user-plugin-switch--waiting')
  expect(html).toContain('aria-checked="true"')
  expect(html).toContain('aria-checked="false"')
  expect((html.match(/disabled=""/gu) ?? [])).toHaveLength(2)
})
