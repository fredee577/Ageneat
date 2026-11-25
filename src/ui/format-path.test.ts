import { expect, it } from 'vitest'
import { formatPath } from './format-path'

it.each([
  [String.raw`\\?\C:\Users\fred_\.codex\config.toml`, String.raw`C:\Users\fred_\.codex\config.toml`],
  [String.raw`\\?\UNC\server\share\配置.json`, String.raw`\\server\share\配置.json`],
  ['//?/C:/Users/demo/.claude/CLAUDE.md', String.raw`C:\Users\demo\.claude\CLAUDE.md`],
  ['//?/UNC/server/share/file', String.raw`\\server\share\file`],
  ['C:/Users/测试 folder/.claude/settings.json', String.raw`C:\Users\测试 folder\.claude\settings.json`],
  [String.raw`C:\Users\demo/.claude/CLAUDE.md`, String.raw`C:\Users\demo\.claude\CLAUDE.md`],
  [String.raw`\\server\share/file`, String.raw`\\server\share\file`],
  ['/Users/demo/.claude/CLAUDE.md', '/Users/demo/.claude/CLAUDE.md'],
  ['~/.ageneat/library/demo', '~/.ageneat/library/demo'],
  ['.claude/CLAUDE.md', '.claude/CLAUDE.md'],
  ['https://example.com/file', 'https://example.com/file'],
  [String.raw`\\?\Volume{guid}\file`, String.raw`\\?\Volume{guid}\file`],
  ['', ''],
])('formats only recognized filesystem paths: %s', (input, expected) => {
  expect(formatPath(input)).toBe(expected)
  expect(formatPath(formatPath(input))).toBe(expected)
})

it('handles absent optional paths', () => {
  expect(formatPath(null)).toBe('')
  expect(formatPath(undefined)).toBe('')
})
