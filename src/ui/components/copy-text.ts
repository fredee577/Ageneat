export function copyText(value: string | (() => Promise<string>)): Promise<void> {
  if (!navigator.clipboard) return Promise.reject(new Error('Clipboard unavailable'))
  if (typeof value === 'string') return navigator.clipboard.writeText(value)
  // 在点击事件内发起写入，异步读取作为数据承诺交给 WebKit。 / Start writing during the click; pass deferred data to WebKit.
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
    const content = Promise.resolve().then(value).then(text => new Blob([text], { type: 'text/plain' }))
    return navigator.clipboard.write([new ClipboardItem({ 'text/plain': content })])
  }
  return value().then(text => navigator.clipboard.writeText(text))
}
