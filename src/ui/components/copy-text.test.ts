import { afterEach, expect, it, vi } from 'vitest'
import { copyText } from './copy-text'

afterEach(() => vi.unstubAllGlobals())

it('已有明文在点击阶段直接写入', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const result = copyText('test-key')
  expect(writeText).toHaveBeenCalledExactlyOnceWith('test-key')
  await result
})

it('异步读取完成前已调用剪贴板写入，避免丢失用户手势', async () => {
  let data: Record<string, Promise<Blob>> = {}
  vi.stubGlobal('ClipboardItem', class { constructor(items: Record<string, Promise<Blob>>) { data = items } })
  const write = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { write } })
  const read = vi.fn().mockResolvedValue('test-only-key')
  const result = copyText(read)
  expect(write).toHaveBeenCalledOnce()
  expect(read).not.toHaveBeenCalled()
  await result
  expect(await (await data['text/plain']).text()).toBe('test-only-key')
})

it('剪贴板拒绝写入时返回失败', async () => {
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } })
  await expect(copyText('test-key')).rejects.toThrow('denied')
})
