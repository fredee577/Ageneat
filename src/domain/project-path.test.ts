import { expect, it } from 'vitest'
import { isAbsoluteProjectPath, projectPathKey } from './project-path'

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
