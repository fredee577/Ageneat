import { expect, it } from 'vitest'
import { isAbsoluteProjectPath, projectPathKey, trimProjectPath, resolveProjectPath } from './project-path'

it.each([
  [String.raw`C:\work\demo`, String.raw`\\?\C:\work\demo`],
  [String.raw`\\server\share\demo`, String.raw`\\?\UNC\server\share\demo`],
  ['C:/', '\\\\?\\C:\\'],
])('merges equivalent Windows spellings without changing case: %s', (plain, extended) => {
  expect(isAbsoluteProjectPath(extended)).toBe(true)
  expect(projectPathKey(extended)).toBe(projectPathKey(plain))
  expect(projectPathKey(projectPathKey(extended))).toBe(projectPathKey(extended))
})

it('preserves POSIX literal backslashes and roots when trimming and joining', () => {
  const path = '/Users/demo/project\\'
  expect(trimProjectPath(path)).toBe(path)
  expect(trimProjectPath(path + '/')).toBe(path)
  expect(resolveProjectPath(path, 'AGENTS.md')).toBe(path + '/AGENTS.md')
  expect(resolveProjectPath('/', 'AGENTS.md')).toBe('/AGENTS.md')
  expect(trimProjectPath('C:\\')).toBe('C:\\')
  expect(resolveProjectPath('C:\\', 'AGENTS.md')).toBe('C:\\AGENTS.md')
  expect(projectPathKey('/Users/Demo')).not.toBe(projectPathKey('/Users/demo'))
  expect(projectPathKey('C:\\Demo')).not.toBe(projectPathKey('C:\\demo'))
})

it('recognizes drive and UNC paths, rejecting relative Windows paths', () => {
  for (const path of [String.raw`C:\work\demo`, String.raw`\\server\share\demo`, '/Users/test/demo']) expect(isAbsoluteProjectPath(path)).toBe(true)
  for (const path of ['C:demo', String.raw`\demo`, 'demo', String.raw`\\server`]) expect(isAbsoluteProjectPath(path)).toBe(false)
})

it('preserves POSIX backslashes and directory case', () => {
  const posix = String.raw`/work/a\b`
  expect(projectPathKey(posix)).toBe(posix)
  expect(projectPathKey(String.raw`c:\Work\demo`)).toBe('C:/Work/demo')
  expect(projectPathKey(String.raw`\\server\share\demo`)).toBe('//server/share/demo')
})
