import { expect, it } from 'vitest'
import { normalizePluginPath } from './plugin-validation'

it('插件路径统一 Windows 扩展前缀和 UNC，保留 POSIX 反斜杠和大小写', () => {
  expect(normalizePluginPath('\\\\?\\C:\\Users\\demo\\plugin')).toBe('C:/Users/demo/plugin')
  expect(normalizePluginPath('\\\\?\\UNC\\server\\share\\plugin')).toBe('//server/share/plugin')
  expect(normalizePluginPath('/Users/demo/Plugin\\Name')).toBe('/Users/demo/Plugin\\Name')
  expect(normalizePluginPath('/Users/demo/Plugin/')).toBe('/Users/demo/Plugin')
})
