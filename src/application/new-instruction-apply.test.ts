import { expect, it, vi } from 'vitest'
import { applyNewInstruction } from './new-instruction-apply'
import type { NativeGateway } from './ports/native-gateway'
import type { PreparedNewInstructionTarget } from '../contracts/new-instruction'

it('仅返回选中且原生层确认写入的 Agent', async () => {
  const targets: PreparedNewInstructionTarget[] = ['claude', 'codex'].map(agentId => ({ agentId: agentId as 'claude' | 'codex', originalPath: `.${agentId}/main.md`, fileName: 'main.md', currentBytes: 4, currentEstimatedTokens: 1, currentChecksum: 'hash', state: 'present' }))
  const apply = vi.fn(async () => ({ ok: true as const, value: { writtenPaths: ['.claude/main.md'] } }))
  const result = await applyNewInstruction('new', targets, { applyNewInstruction: apply } as unknown as NativeGateway)
  expect(result).toEqual({ ok: true, value: { writtenPaths: ['.claude/main.md'], writtenAgentIds: ['claude'] } })
  expect(apply).toHaveBeenCalledWith({ content: 'new', targets: targets.map(({ agentId, fileName, originalPath }) => ({ agentId, fileName, originalPath, expectedChecksum: 'hash' })) })
})

it('写入失败不提供成功统计', async () => {
  const error = { code: 'preconditionFailed', params: {} }
  const gateway = { applyNewInstruction: async () => ({ ok: false, error }) } as unknown as NativeGateway
  expect(await applyNewInstruction('new', [], gateway)).toEqual({ ok: false, error })
})
