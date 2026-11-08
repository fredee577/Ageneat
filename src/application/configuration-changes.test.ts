import { expect, it } from 'vitest'
import type { ProjectPlan } from '../contracts/project-write'
import { isReapplyOnly } from './configuration-changes'

function fixture(agentId: 'claude' | 'codex' | 'agentsSharedSkills'): ProjectPlan {
  const path = agentId === 'agentsSharedSkills' ? '.agents/skills/demo' : `.${agentId}/skills/demo`
  const target = '.ageneat/library/skills/demo'
  const resources = [{ resourceId: 'skill/demo' }]
  return {
    resources, writes: [], skills: [{ resourceId: 'skill/demo', path, mode: 'symlink', replace: true }],
    snapshot: {
      input: { path: '/project', agentId, resources }, projectId: 'test', lockHash: 'lock',
      lock: { schemaVersion: '1.0', projectId: 'test', agentId, updatedAt: '', resources, outputs: [{ path, mode: 'symlink', target, ownedKeys: [] }] },
      files: [{ path, hash: 'link', bytes: null, directory: true, target, directTarget: '/shared/demo' }],
      resources: [{ resourceId: 'skill/demo', kind: 'skill', files: [{ path: target, hash: 'content', bytes: null, directory: true }] }],
    },
  }
}

it.each(['claude', 'codex', 'agentsSharedSkills'] as const)('%s 的间接 Library 链接不会被 No changes 拦截', agent => {
  const plan = fixture(agent)
  expect(isReapplyOnly(plan)).toBe(false)
  plan.snapshot.files[0].directTarget = plan.snapshot.files[0].target
  expect(isReapplyOnly(plan)).toBe(true)
})

it('明确保留现状时不强制改指，Copy 模式切换仍是变更', () => {
  const plan = fixture('claude')
  plan.skills[0].keepExisting = true
  expect(isReapplyOnly(plan)).toBe(true)
  plan.skills[0].keepExisting = false
  plan.skills[0].mode = 'copy'
  expect(isReapplyOnly(plan)).toBe(false)
  plan.snapshot.lock!.outputs[0].mode = 'copy'
  expect(isReapplyOnly(plan)).toBe(true)
})

it('新增和删除资源仍进入 Apply 流程', () => {
  const plan = fixture('claude')
  plan.snapshot.files[0].directTarget = plan.snapshot.files[0].target
  plan.resources = []
  plan.skills[0].resourceId = null
  expect(isReapplyOnly(plan)).toBe(false)
  plan.resources = [{ resourceId: 'skill/new' }]
  plan.skills = []
  expect(isReapplyOnly(plan)).toBe(false)
})
