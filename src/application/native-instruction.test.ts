import { expect, it, vi } from 'vitest'
import { createNativeInstructionServices } from './native-instruction'
import { createAdapterRegistry } from '../app/adapter-registry'
it('按 Adapter 判断改名能力，校验名称并补全 md 后缀', async () => {
  const registry = createAdapterRegistry()
  const renameNativeInstruction = vi.fn().mockResolvedValue({ ok: true, value: '/home/.claude/rules/team.md' })
  const services = createNativeInstructionServices({ renameNativeInstruction }, async () => ({ ok: true, value: undefined }), id => registry.get(id)?.instructionTypes ?? [])
  const target = { agentId: 'claude' as const, scope: 'user' as const, path: '', filePath: '/home/.claude/rules/rules.md' }
  expect(services.canRename!(target)).toBe(true)
  expect(services.canRename!({ ...target, filePath: '/home/.claude/CLAUDE.md' })).toBe(false)
  expect(services.canRename!({ ...target, agentId: 'codex', filePath: '/home/.codex/AGENTS.md' })).toBe(false)
  expect(services.canRename!({ ...target, scope: 'project', path: '/project', filePath: '/project/.claude/rules/team.md' })).toBe(true)
  expect(services.canRename!({ ...target, scope: 'project', path: '/project', filePath: '/outside/.claude/rules/team.md' })).toBe(false)
  expect((await services.rename!(target, '../outside', 'base')).ok).toBe(false)
  expect(renameNativeInstruction).not.toHaveBeenCalled()
  await services.rename!(target, 'team', 'base')
  expect(renameNativeInstruction).toHaveBeenCalledWith({ ...target, name: 'team.md', expectedChecksum: 'base' })
})
