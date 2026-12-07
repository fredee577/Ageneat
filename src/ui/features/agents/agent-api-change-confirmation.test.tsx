import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import type { ReactElement, ReactNode } from 'react'
import { useAgentApiChangeConfirmation } from './agent-api-change-confirmation'
const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const i = hooks.cursor++
    if (!(i in hooks.values)) hooks.values[i] = initial
    return [hooks.values[i], (value: unknown) => { hooks.values[i] = value }]
  },
  useRef: (initial: unknown) => {
    const i = hooks.cursor++
    if (!(i in hooks.values)) hooks.values[i] = { current: initial }
    return hooks.values[i]
  },
  useEffect: () => {},
}))
vi.mock('react-dom', () => ({ createPortal: (node: unknown) => node }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('../../components/status-toast', () => ({ useStatusToast: () => ({}), StatusToast: () => null }))
const render = () => { hooks.cursor = 0; return useAgentApiChangeConfirmation() }
function footer(result: ReturnType<typeof render>) {
  const dialog = result.dialog as ReactElement<{footer: ReactElement<{children: ReactNode[]}>}>
  return dialog.props.footer.props.children as ReactElement<{disabled: boolean; onClick: () => void; children: ReactNode}>[]
}
beforeEach(() => { hooks.values = []; vi.stubGlobal('document', { body: {} }) })
afterEach(() => vi.unstubAllGlobals())
it('下载和写入时锁定确认，写入结果需确认后才结束', async () => {
  render().start('downloading')
  expect(footer(render())[2].props.disabled).toBe(true)
  const decision = render().confirm({token:'t',needsConfirmation:true,path:'.pi/agent/models.json',removed:'{}',written:'{}'})
  expect(footer(render())[2].props.disabled).toBe(false)
  footer(render())[2].props.onClick()
  expect(await decision).toBe(true)
  expect(footer(render())[2].props.disabled).toBe(true)
  let closed = false
  const completion = render().finish('saved').then(() => { closed = true })
  expect(footer(render())[0].props.children).toContain('saved')
  expect(closed).toBe(false)
  footer(render())[2].props.onClick()
  await completion
  expect(closed).toBe(true)
  expect(render().dialog).toBeNull()
})
it('下载阶段失败也可以显示结果并确认关闭', async () => {
  render().start('downloading')
  const completion = render().finish('failed: pi update --models')
  expect(footer(render())[0].props.children).toContain('failed: pi update --models')
  expect(footer(render())[2].props.disabled).toBe(false)
  footer(render())[2].props.onClick()
  await completion
})

it('下载预览可见但不可确认，结果状态区分成功和失败', async () => {
  render().start('downloading')
  render().showPreview({token:'',needsConfirmation:false,path:'.pi/agent/models.json',removed:'{}',written:'{}'})
  expect(footer(render())[2].props.disabled).toBe(true)
  render().report('download failed', 'error')
  expect((footer(render())[0].props as {className?:string}).className).toContain('is-error')
  const completion = render().finish('download successful', 'success')
  expect((footer(render())[0].props as {className?:string}).className).toContain('is-success')
  footer(render())[2].props.onClick()
  await completion
})

it('一次确认触发写入，成功后直接关闭，不再等待第二次确认', async () => {
  render().start('downloading')
  const decision = render().confirm({token:'t',needsConfirmation:true,path:'.pi/agent/models.json',removed:'{}',written:'{}'})
  const click = footer(render())[2].props.onClick
  click()
  expect(await decision).toBe(true)
  expect(footer(render())[2].props.disabled).toBe(true)
  click()
  render().complete()
  expect(render().dialog).toBeNull()
})

it('无下载流程的预览不显示就绪文案，写入失败仍显示错误', async () => {
  render().start('')
  const decision = render().confirm({token:'t',needsConfirmation:true,path:'.codex/config.toml',removed:'{}',written:'{}'})
  expect(footer(render())[0].props.children).toEqual([false, null])
  footer(render())[2].props.onClick()
  expect(await decision).toBe(true)
  const completion = render().finish('write failed', 'error')
  expect(footer(render())[0].props.children).toContain('write failed')
  footer(render())[2].props.onClick()
  await completion
})
it('官方下载结果在确认及写入阶段保留，不被就绪或写入文案覆盖', async () => {
  render().start('downloading')
  render().report('download successful', 'success')
  const decision = render().confirm({token:'t',needsConfirmation:true,path:'.pi/agent/models.json',removed:'{}',written:'{}'})
  expect(footer(render())[0].props.children).toContain('download successful')
  footer(render())[2].props.onClick()
  expect(await decision).toBe(true)
  expect(footer(render())[0].props.children).toEqual([false, 'download successful'])
  render().complete()
})
