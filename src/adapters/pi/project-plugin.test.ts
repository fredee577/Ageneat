import { describe, expect, it } from 'vitest'
import { document, encode, projectPlugins, toggleProjectPlugin } from './project-plugin'

describe('Pi 扩展重复引用', () => {
  for (const user of [true, false]) {
    it(`合并并同步 ${user ? 'Agent' : 'Project'} 的路径别名`, () => {
      const context = { home: '/Users/test', projectPath: '/work/demo' }
      const base = user ? '/Users/test/.pi/agent' : '/work/demo/.pi'
      const entries = [`${base}/learning/hello.ts`, '-learning/./hello.ts', '+learning/nested/../hello.ts', 'package/hello.ts']
      const file = { path: user ? '.pi/agent/settings.json' : '.pi/settings.json', hash: 'hash', bytes: encode({ extensions: entries, other: 'preserved' }) }
      const rows = projectPlugins([file], context)
      expect(rows).toHaveLength(2)
      expect(rows[0].enabled).toBe(false)
      for (const enabled of [true, false]) {
        const changed = toggleProjectPlugin(file, rows[0].identifier, enabled, context)
        const result = document(changed)
        expect(result.extensions).toEqual(entries.map((entry, i) => i < 3 ? `${enabled ? '+' : '-'}${entry.replace(/^[+-]/u, '')}` : entry))
        expect(result.other).toBe('preserved')
        expect(projectPlugins([changed], context)[0].enabled).toBe(enabled)
      }
    })
  }
  it('项目内的家目录引用与绝对路径合并，包内同名资源不合并', () => {
    const file = { path: '.pi/settings.json', hash: 'hash', bytes: encode({ packages: ['/Users/test/pkg'], extensions: ['~/learning/hello.ts', '/Users/test/learning/hello.ts', '/Users/test/pkg/hello.ts'] }) }
    expect(projectPlugins([file], { home: '/Users/test', projectPath: '/work/demo' })).toHaveLength(3)
  })
  it('支持 Windows 路径别名', () => {
    const file = { path: '.pi/agent/settings.json', hash: 'hash', bytes: encode({ extensions: ['C:\\Users\\test\\.pi\\agent\\hello.ts', './hello.ts'] }) }
    expect(projectPlugins([file], { home: 'C:/Users/test' })).toHaveLength(1)
  })
})
