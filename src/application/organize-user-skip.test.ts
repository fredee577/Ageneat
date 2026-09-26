import { describe, expect, it, vi } from 'vitest'
import { applyUserSkips, userSkipItems } from './organize-user-skip'
import { createOrganizeWorkflow } from './organize-workflow'
import { organizeItem } from '../contracts/organize-report'
import type { PreparedSkillCandidate } from '../contracts/skill-organize'
import type { NativePrepareResourceOrganizeResult } from '../contracts/resource-organize'
import { ClaudeCliAdapter } from '../adapters/claude-cli/adapter'
import { CodexCliAdapter } from '../adapters/codex-cli/adapter'
import { initializationOrganizeOptions } from './initialization-workflow'
import { createAdapterRegistry } from '../app/adapter-registry'
import { createResourceSourceRegistry } from '../app/resource-source-registry'
import type { NativeGateway } from './ports/native-gateway'

const skill: PreparedSkillCandidate = { agentId: 'codexCli', originalPath: '.codex/skills/demo', expectedEntryType: 'directory', sourceMode: 'move', removeSource: true, checksum: 'hash', description: 'demo', entityScope: 'source', importOrigin: 'native', libraryStatus: 'new', resolvedEntityPath: '.codex/skills/demo', resourceId: 'skill/demo', skillName: 'demo' }
const instructions = { candidates: [{ agentId: 'codexCli' as const, originalPath: '.codex/AGENTS.md', sourceType: 'main' as const, checksum: 'hash', moduleFileName: 'main.md', resourceId: 'instruction/main' }] }
const source = { agentId: 'claudeCli' as const, path: '.claude.json', checksum: 'hash', content: '{"mcpServers":{"demo":{"command":"node"},"keep":{"command":"node"}},"enabledPlugins":{"demo":true,"keep":true}}', files: [], textFiles: {} }
const resources: NativePrepareResourceOrganizeResult = { conflicts: [], apiKeys: [],
  mcps: [{ agentId: 'claudeCli', originalPath: source.path, name: 'demo', source, definition: { command: 'node' }, definitionTransport: 'stdio', checksum: 'hash', libraryStatus: 'new', resourceId: 'mcp/demo', transport: 'stdio' }],
  plugins: [{ agentId: 'claudeCli', originalPath: '.claude/plugins/demo', settingsPath: source.path, identifier: 'demo', name: 'demo', source, settings: source, manifest: {}, catalog: {}, libraryResourceId: 'plugin/demo', nativeEnabled: true, checksum: 'hash', libraryStatus: 'new', resourceId: 'plugin/demo', libraryAction: 'register', userEnabled: true }],
}
const instructionId = organizeItem('instruction', 'codexCli', '.codex/AGENTS.md').itemId
const skillId = organizeItem('skill', skill.agentId, skill.originalPath).itemId
const mcpId = organizeItem('mcp', 'claudeCli', source.path, 'demo').itemId
const pluginId = organizeItem('plugin', 'claudeCli', '.claude/plugins/demo', 'demo').itemId

describe('用户主动跳过', () => {
  it('只排除 Instruction，Skill 改为 copy，Plugin/MCP 保留入库，原预检数据不变', () => {
    const plan = applyUserSkips(instructions, { candidates: [skill], conflicts: [] }, resources, Object.fromEntries([instructionId, skillId, mcpId, pluginId].map((id) => [id, true])))
    expect(plan.instructions?.candidates).toEqual([])
    expect(plan.skills?.candidates[0]).toMatchObject({ sourceMode: 'copy', removeSource: false })
    expect(plan.resources?.mcps[0]).toMatchObject({ userSkip: true, resourceId: 'mcp/demo' })
    expect(plan.resources?.plugins[0]).toMatchObject({ userSkip: true, libraryAction: 'register' })
    expect(skill).toMatchObject({ sourceMode: 'move', removeSource: true })
    expect(resources.mcps[0].userSkip).toBeUndefined()
  })

  it('软链接及冲突双方不接受 userSkip', () => {
    expect(userSkipItems({ candidates: [{ ...instructions.candidates[0], isSymlink: true }] }, null, null).has(instructionId)).toBe(false)
    const link = { ...skill, originalPath: '.codex/skills/link', expectedEntryType: 'symlink' as const, entityScope: 'scannedTarget' as const }
    const skills = { candidates: [skill, link], conflicts: [{ candidate: skill, existingName: 'demo', existingPath: 'demo', existingRevealPath: 'demo', existingChecksum: 'old', existingResourceId: skill.resourceId, existingSource: 'library', candidateRevealPath: 'demo' }] }
    const conflictResources = { ...resources, mcps: [...resources.mcps, { ...resources.mcps[0], agentId: 'codexCli' as const }], conflicts: [{ candidateKey: 'mcp:claudeCli:.claude.json:demo', existingChecksum: 'old', existingName: 'demo', existingPath: 'demo', existingRevealPath: 'demo', existingSource: 'library', candidateRevealPath: 'demo', kind: 'mcp' as const, name: 'demo' }] }
    const eligible = userSkipItems(null, skills, conflictResources)
    expect(eligible.has(skillId)).toBe(false)
    expect(eligible.has(organizeItem('skill', link.agentId, link.originalPath).itemId)).toBe(false)
    expect(eligible.has(mcpId)).toBe(false)
    expect(eligible.has(organizeItem('mcp', 'codexCli', source.path, 'demo').itemId)).toBe(false)
    expect(applyUserSkips(null, skills, conflictResources, { [skillId]: true, [mcpId]: true }).skills?.candidates[0].sourceMode).toBe('move')
  })

  it('选择可撤销且不重建备份；执行开始后锁定', async () => {
    const backup = { backupId: 'fixture', backupPath: '', agentIds: [], agentBackups: [], entries: [] }
    const onCreateBackup = vi.fn(async () => ({ ok: true as const, value: backup }))
    const onOrganizeInstructions = vi.fn(async (_backup, prepared) => { expect(prepared.candidates).toEqual([]); return { ok: true as const, value: { modules: [] } } })
    const workflow = createOrganizeWorkflow({ onPrepareInstructions: async () => ({ ok: true, value: instructions }), onCreateBackup, onOrganizeInstructions })
    workflow.changeUserSkip(instructionId, true)
    expect(workflow.getSnapshot().userSkips).toEqual({})
    await workflow.start()
    workflow.changeUserSkip(instructionId, true)
    workflow.changeUserSkip(instructionId, false)
    expect(workflow.getSnapshot().userSkips[instructionId]).toBe(false)
    workflow.changeUserSkip(instructionId, true)
    const execution = workflow.startOrganize()
    workflow.changeUserSkip(instructionId, false)
    await execution
    expect(workflow.getSnapshot().userSkips[instructionId]).toBe(true)
    expect(workflow.getSnapshot()).toMatchObject({ completed: true, issues: [] })
    expect(onCreateBackup).toHaveBeenCalledTimes(1)
  })

  it('Claude 同文件混合选择只禁用未勾选项', () => {
    const prepared = { ...resources,
      mcps: [{ ...resources.mcps[0], userSkip: true }, { ...resources.mcps[0], name: 'keep' }],
      plugins: [{ ...resources.plugins[0], userSkip: true }, { ...resources.plugins[0], identifier: 'keep' }],
    }
    const request = new ClaudeCliAdapter().createResourceOrganizeRequest({ agentId: 'claudeCli', resources: [], rootAvailable: true, skippedPaths: [] }, [], 'backup', prepared, [])
    expect(request.mcps).toHaveLength(2)
    expect(JSON.parse(request.nativeWrites[0].content)).toEqual({ mcpServers: { demo: { command: 'node' } }, enabledPlugins: { demo: true, keep: false } })
  })

  it('Codex copy 保留 Skill 配置，userSkip 保留 MCP/Plugin 配置', () => {
    const adapter = new CodexCliAdapter()
    const report = { agentId: 'codexCli' as const, resources: [], rootAvailable: true, skippedPaths: [] }
    expect(adapter.skillOrganizeSourceReferences(report, { candidates: [{ ...skill, sourceMode: 'copy', removeSource: false }], conflicts: [] })).toEqual([])
    const config = { ...source, agentId: 'codexCli' as const, path: '.codex/config.toml', content: '[mcp_servers.demo]\ncommand = "node"\n[plugins.demo]\nenabled = true\n' }
    const prepared = { ...resources, mcps: [{ ...resources.mcps[0], source: config, agentId: 'codexCli' as const, userSkip: true }], plugins: [{ ...resources.plugins[0], settings: config, agentId: 'codexCli' as const, userSkip: true }] }
    expect(adapter.createResourceOrganizeRequest(report, [], 'backup', prepared, []).nativeWrites).toEqual([])
  })

  it('Skill 改为 copy 不会改变同批软链接自身的处理策略', () => {
    const link = { ...skill, originalPath: '.codex/skills/link', expectedEntryType: 'symlink' as const, entityScope: 'scannedTarget' as const, sourceMode: 'copy' as const, removeSource: false }
    const plan = applyUserSkips(null, { candidates: [skill, link], conflicts: [] }, null, { [skillId]: true })
    expect(plan.skills?.candidates[1]).toEqual(link)
    expect(plan.skills?.candidates.every((item) => item.sourceMode === 'copy' && !item.removeSource)).toBe(true)
  })

  it.each([false, true])('Skill 配置先写入时，仅接受本轮已知的后续配置快照（外部变更=%s）', async (externalChange) => {
    const content = '[[skills.config]]\npath = "/home/test/.codex/skills/demo/SKILL.md"\nenabled = true\n[mcp_servers.demo]\ncommand = "node"\n'
    const config = { ...source, agentId: 'codexCli' as const, path: '.codex/config.toml', content }
    let current = config
    const organizeResources = vi.fn(async () => ({ ok: true as const, value: { mcps: [], plugins: [], apiKeys: [] } }))
    const gateway = {
      setInitializationStatus: async () => ({ ok: true, value: {} }),
      readSourceSnapshots: async () => ({ ok: true, value: [current] }),
      organizeSkills: async (request: import('../contracts/skill-organize').NativeOrganizeSkillsRequest) => {
        expect(request.nativeWrites).toHaveLength(1)
        current = { ...config, checksum: 'new-hash', content: request.nativeWrites![0].content + (externalChange ? '# external\n' : '') }
        return { ok: true, value: { skills: [] } }
      },
      organizeResources,
    } as unknown as NativeGateway
    const options = initializationOrganizeOptions({
      report: { agentId: 'codexCli', rootAvailable: true, skippedPaths: [], resources: [{ kind: 'skill', id: 'skill:demo', name: 'demo', description: null, sourcePath: '/home/test/.codex/skills/demo', resolvedPath: '/home/test/.codex/skills/demo', preloadBytes: 1, preloadTokens: 1, extraFileBytes: 0, extraFileCount: 0, fullLoadBytes: 1, fullLoadTokens: 1 }] },
      selectedKinds: ['skill', 'mcp'], sharedSkillsSelected: false, adapters: createAdapterRegistry(), sources: createResourceSourceRegistry(), gateway, onBackupCreated: vi.fn(), onCompleted: vi.fn(),
    })
    const preparedResources = { ...resources, plugins: [], mcps: [{ ...resources.mcps[0], source: config, originalPath: config.path, agentId: 'codexCli' as const, userSkip: true }] }
    const backup = { backupId: 'fixture', backupPath: '', agentIds: [], agentBackups: [], entries: [] }
    await options.onOrganizeSkills!(backup, { candidates: [skill], conflicts: [] }, [], preparedResources)
    const result = await options.onOrganizeResources!(backup, preparedResources, [])
    expect(result.ok).toBe(!externalChange)
    if (externalChange) expect(organizeResources).not.toHaveBeenCalled()
    else expect(organizeResources).toHaveBeenCalledWith(expect.objectContaining({ nativeWrites: [], mcps: [expect.objectContaining({ userSkip: true, source: expect.objectContaining({ checksum: 'new-hash' }) })] }))
  })
})
