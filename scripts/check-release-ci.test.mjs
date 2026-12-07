import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { checkReleaseCi } from './check-release-ci.mjs'

const repository = 'fredee577/Ageneat'
const sha = 'a'.repeat(40)
const success = { id: 12, head_sha: sha, head_branch: 'main', event: 'push', status: 'completed', conclusion: 'success', path: '.github/workflows/rust-tests.yml', head_repository: { full_name: repository } }
const query = (...runs) => () => ({ workflow_runs: runs })

test('复用同仓库同提交的 main 推送成功记录', () => {
  assert.equal(checkReleaseCi(repository, sha, query(success)).id, 12)
  assert.equal(checkReleaseCi(repository, sha, query({ ...success, path: `${success.path}@main` })).id, 12)
})

test('其他提交、分支、仓库、工作流和非成功结果均不复用', () => {
  for (const change of [
    { head_sha: 'b'.repeat(40) }, { head_branch: 'feature' }, { event: 'pull_request' }, { event: 'workflow_dispatch' },
    { status: 'in_progress', conclusion: null }, { status: 'queued', conclusion: null },
    { conclusion: 'failure' }, { conclusion: 'cancelled' }, { conclusion: 'skipped' },
    { path: '.github/workflows/release.yml' }, { head_repository: { full_name: 'someone/fork' } }, { id: undefined },
  ]) assert.equal(checkReleaseCi(repository, sha, query({ ...success, ...change })), null)
})

test('没有记录、查询失败或响应无效时重新验证', () => {
  assert.equal(checkReleaseCi(repository, sha, query()), null)
  assert.equal(checkReleaseCi(repository, sha, () => { throw new Error('API unavailable') }), null)
  assert.equal(checkReleaseCi(repository, sha, () => ({})), null)
})

test('拒绝无效仓库和提交参数', () => {
  assert.throws(() => checkReleaseCi('../repo', sha, query(success)))
  assert.throws(() => checkReleaseCi(repository, 'main', query(success)))
})

for (const newline of ['\n', '\r\n']) test(`发布任务允许复用验证或重新验证成功，拒绝失败与取消（${JSON.stringify(newline)}）`, () => {
  const workflow = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8').replace(/\r?\n/g, newline)
  const condition = job => workflow.replace(/\r\n/g, '\n').split(`  ${job}:\n`)[1].match(/^    if: \$\{\{ (.+) \}\}$/m)[1]
  const evaluate = (job, reuse, validation, build, artifacts = '', cancelled = false, check = 'success') => Boolean(runInNewContext(condition(job), {
    cancelled: () => cancelled,
    inputs: { artifactsRunId: artifacts },
    needs: { 'check-ci': { result: check, outputs: { reuse } }, validate: { result: validation }, build: { result: build } },
  }))
  for (const [reuse, validation] of [['true', 'skipped'], ['false', 'success']]) {
    assert.equal(evaluate('build', reuse, validation, undefined), true)
    assert.equal(evaluate('release', reuse, validation, 'success'), true)
    assert.equal(evaluate('build', reuse, validation, 'skipped', '123'), false)
    assert.equal(evaluate('release', reuse, validation, 'skipped', '123'), true)
    assert.equal(evaluate('release', reuse, validation, 'failure'), false)
    assert.equal(evaluate('release', reuse, validation, 'skipped'), false)
  }
  for (const job of ['build', 'release']) {
    assert.equal(evaluate(job, 'false', 'failure', 'success'), false)
    assert.equal(evaluate(job, 'false', 'skipped', 'success'), false)
    assert.equal(evaluate(job, 'true', 'skipped', 'success', '', true), false)
    assert.equal(evaluate(job, 'true', 'skipped', 'success', '', false, 'failure'), false)
  }
})
