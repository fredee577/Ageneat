import { describe, expect, it } from 'vitest'
import { discardPreparedBackup } from './discard-prepared-backup'
import type { NativeGateway } from './ports/native-gateway'

describe('丢弃待执行备份', () => {
  it('调用原生网关丢弃当前批次的备份', async () => {
    const gateway: NativeGateway = {
      discardPreparedBackup: async ({ backupId }) => ({ ok: true, value: { status: 'scan', backupId } }),
    } as NativeGateway

    await expect(discardPreparedBackup('20260926-000000Z', gateway)).resolves.toEqual({
      ok: true,
      value: { status: 'scan', backupId: '20260926-000000Z' },
    })
  })

  it('不支持的网关返回明确错误', async () => {
    await expect(discardPreparedBackup('20260926-000000Z', {} as NativeGateway)).resolves.toEqual({
      ok: false,
      error: { code: 'unsupported', params: {} },
    })
  })
})
