import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

function listRuns(repository, sha) {
  return JSON.parse(execFileSync('gh', [
    'api', '--method', 'GET', `repos/${repository}/actions/workflows/rust-tests.yml/runs`,
    '-f', `head_sha=${sha}`, '-f', 'branch=main', '-f', 'event=push', '-f', 'status=success', '-f', 'per_page=100',
  ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 }))
}

export function checkReleaseCi(repository, sha, query = listRuns) {
  if (!/^[\w-]+\/[\w.-]+$/.test(repository) || !/^[a-f\d]{40}$/i.test(sha)) throw new Error('Invalid release repository or commit')
  try {
    const data = query(repository, sha)
    // 只复用同仓库、同提交的 main 推送成功记录；查询异常时重新验证。 / Reuse only successful main pushes at the same repository and commit; revalidate on lookup errors.
    return data.workflow_runs.find(run => Number.isSafeInteger(run.id) && run.id > 0
      && run.head_sha === sha && run.head_branch === 'main' && run.event === 'push'
      && run.status === 'completed' && run.conclusion === 'success'
      && run.path?.split('@')[0] === '.github/workflows/rust-tests.yml'
      && run.head_repository?.full_name?.toLowerCase() === repository.toLowerCase()) ?? null
  } catch {
    return null
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const run = checkReleaseCi(process.env.GITHUB_REPOSITORY ?? '', process.env.GITHUB_SHA ?? '')
  appendFileSync(process.env.GITHUB_OUTPUT, `reuse=${Boolean(run)}\n`)
  console.log(run ? `Reuse successful main CI run ${run.id}.` : 'No reusable main CI result; run release validation.')
}
