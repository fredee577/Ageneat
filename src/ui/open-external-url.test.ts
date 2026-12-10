import agentConfig from '../app/agent-config.json'
import { expect, it } from 'vitest'
import capabilities from '../../src-tauri/capabilities/default.json'
import catalog from '../domain/providers/provider-catalog.json'

it('官网与 Platform 链接均在桌面原生外链白名单内', () => {
  const permission = capabilities.permissions.find(item => typeof item !== 'string' && item.identifier === 'opener:allow-open-url')
  if (!permission || typeof permission === 'string') throw new Error('缺少外链权限')
  const allowed = new Set(permission.allow.map(item => item.url))
  for (const url of [...Object.values(agentConfig.agents).flatMap(agent => agent.links.map(link => link.url)), ...catalog.providers.map(provider => provider.websiteUrl), ...catalog.services.map(service => service.platformUrl)]) {
    expect(allowed.has(url), url).toBe(true)
  }
  expect(allowed.has('https://github.com/fredee577/Ageneat')).toBe(true)
  expect([...allowed].every(url => url.startsWith('https://') && !url.includes('*'))).toBe(true)
})
