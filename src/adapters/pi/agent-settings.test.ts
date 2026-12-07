import { expect, it } from 'vitest'
import type { ProjectFile } from '../../contracts/project-write'
import { readAgentSettings, changeAgentSetting } from './agent-settings'
const file = (value: unknown): ProjectFile => ({path:'.pi/agent/settings.json',bytes:Array.from(new TextEncoder().encode(JSON.stringify(value))),hash:'test'})
it('缺省与 ask/never 均关闭，always 开启', () => {
  for (const value of [{}, {defaultProjectTrust:'ask'}, {defaultProjectTrust:'never'}]) expect(readAgentSettings(file(value))[0].value).toBe(false)
  expect(readAgentSettings(file({defaultProjectTrust:'always'}))[0].value).toBe(true)
})
it('开关仅修改 defaultProjectTrust，关闭回到 ask', () => {
  expect(changeAgentSetting(file({packages:['npm:demo']}),'defaultProjectTrust',true)).toEqual([{path:['defaultProjectTrust'],value:'always'}])
  expect(changeAgentSetting(file({defaultProjectTrust:'always'}),'defaultProjectTrust',false)).toEqual([{path:['defaultProjectTrust'],value:'ask'}])
  expect(() => changeAgentSetting(file({}), 'unknown', true)).toThrow()
  expect(() => changeAgentSetting(file({}), 'defaultProjectTrust', 'always')).toThrow()
  expect(() => readAgentSettings(file({defaultProjectTrust:true}))).toThrow()
})
