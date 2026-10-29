import { sharedSkillRules, pathSuffixPattern } from '../agent-rules'
import { skillDescription } from '../skill-metadata'
import { discoverProjectImports } from '../project-auto-import'
import { existingSkills, planExistingResources } from '../project-existing'
import { configurationConflicts, planSkills, modifiedConfigurationResources } from '../configuration-conflicts'
import type { SharedSkillRules } from '../../contracts/shared-skills'
import type { ResourceSourceAdapter } from '../../application/ports/resource-source-adapter'
import type { NativeDanglingLink, NativeScanRequest, NativeScannedFile } from '../../contracts/native-scan'
import type { SharedSkillScanReport, NativeSharedSkillScanResult } from '../../contracts/shared-skill-source'
import type { ScanSkill } from '../../contracts/scan-result'
import type { AgentBackupPlan, BackupPlanEntry } from '../../contracts/backup'
import type { NativePrepareSkillOrganizeRequest, SkillSourceMode } from '../../contracts/skill-organize'
import { estimateTokensFromBytes } from '../../domain/token-estimate'

const skillFilePattern = pathSuffixPattern(sharedSkillRules.skillRoot, '/[^/]+/SKILL\\.md')
const skillLinkPattern = pathSuffixPattern(sharedSkillRules.skillRoot, '/([^/]+)')

const textEncoder = new TextEncoder()

export class SharedSkillAdapter implements ResourceSourceAdapter {
  readonly autoImportRules = { paths: { skillRoot: sharedSkillRules.skillRoot, mcpPaths: [] }, discover: (scan: import('../../contracts/project-auto-import').AutoImportScan) => discoverProjectImports(scan, '', () => ({})) }
  readonly rules: SharedSkillRules = {
    inspect: inspection => existingSkills(inspection, [sharedSkillRules.skillRoot]),
    modified: snapshot => modifiedConfigurationResources(snapshot, id => [`${sharedSkillRules.skillRoot}/${id.slice('skill/'.length)}`], () => ({})),
    plan: (snapshot, decisions) => {
      const state = configurationConflicts(snapshot, decisions, id => [`${sharedSkillRules.skillRoot}/${id.slice('skill/'.length)}`])
      const skills = planSkills(snapshot, sharedSkillRules.skillRoot, state, false)
      return planExistingResources(state.finish([], skills), '', '', () => ({}), () => [])
    },
  }
  readonly sourceId = 'agentsSharedSkills' as const
  readonly agentId = 'agentsSharedSkills' as const

  createScanRequest(): NativeScanRequest {
    return { agentId: this.agentId, relativePaths: [sharedSkillRules.skillRoot] }
  }

  createUserBackupPlan(report: SharedSkillScanReport, sourceMode: SkillSourceMode, skillOriginalPaths?: readonly string[]): AgentBackupPlan {
    // 冲突删除可能作用于原本 copy 的来源，传入路径时也必须创建可恢复副本。 / Conflict removal can affect a copy source, so explicit paths still require a recoverable backup.
    if (sourceMode === 'copy' && !skillOriginalPaths) return { agentId: this.agentId, entries: [] }
    const selectedPaths = skillOriginalPaths ? new Set(skillOriginalPaths) : null
    const symlinkPaths = new Set(report.symlinkPaths.map(normalizePath))
    const entries: BackupPlanEntry[] = report.resources.flatMap((resource) => {
      const originalPath = sharedSkillPath(resource.sourcePath)
      if (!originalPath || (selectedPaths && !selectedPaths.has(originalPath))) return []
      return [{
        expectedEntryType: symlinkPaths.has(normalizePath(resource.sourcePath)) ? 'symlink' as const : undefined,
        modules: ['skill'],
        originalPath,
        plannedOperation: symlinkPaths.has(normalizePath(resource.sourcePath)) ? 'remove' as const : 'move' as const,
      }]
    })
    return { agentId: this.agentId, entries: entries.sort((left, right) => left.originalPath.localeCompare(right.originalPath)) }
  }

  createSkillOrganizeCandidates(report: SharedSkillScanReport, sourceMode: SkillSourceMode): NativePrepareSkillOrganizeRequest {
    const symlinkPaths = new Set(report.symlinkPaths.map(normalizePath))
    const candidates = report.resources.flatMap((resource) => {
      const originalPath = sharedSkillPath(resource.sourcePath)
      if (!originalPath) return []
      const isSymlink = symlinkPaths.has(normalizePath(resource.sourcePath))
      return [{
        agentId: this.agentId,
        expectedEntryType: isSymlink ? 'symlink' as const : 'directory' as const,
        originalPath,
        // 共享软链接只复制目标，避免影响目录外或其他来源的 Skill 实体。 / Shared links copy only their target so external or other-source entities remain untouched.
        sourceMode: isSymlink ? 'copy' as const : sourceMode,
        removeSource: sourceMode === 'move',
      }]
    })
    return { candidates: candidates.sort((left, right) => left.originalPath.localeCompare(right.originalPath)) }
  }

  interpretScan(result: NativeSharedSkillScanResult): SharedSkillScanReport {
    const files = result.files.map((file) => ({ ...file, normalizedPath: normalizePath(file.sourcePath) }))
    const resources = files
      .filter((file) => skillFilePattern.test(file.normalizedPath))
      .map((skillFile) => toSharedSkill(skillFile, files))
      .concat((result.danglingLinks ?? []).flatMap((link) => unavailableSharedSkill(link)))
      .sort((left, right) => left.name.localeCompare(right.name))

    return {
      agentsRootAvailable: result.agentsRootAvailable,
      resources,
      skippedPaths: result.skippedPaths,
      sourceId: this.sourceId,
      symlinkPaths: result.symlinkPaths ?? [],
    }
  }
}

interface NormalizedFile extends NativeScannedFile {
  normalizedPath: string
}

function toSharedSkill(skillFile: NormalizedFile, files: NormalizedFile[]): ScanSkill {
  const skillPath = dirname(skillFile.normalizedPath)
  const name = basename(skillPath)
  const description = skillDescription(skillFile.content)
  const extraFiles = files.filter((file) => file.normalizedPath.startsWith(`${skillPath}/`) && file.normalizedPath !== skillFile.normalizedPath)
  const preload = description ? `${name}\n${description}` : name

  return {
    description,
    extraFileBytes: extraFiles.reduce((total, file) => total + file.sizeBytes, 0),
    extraFileCount: extraFiles.length,
    fullLoadBytes: skillFile.sizeBytes,
    fullLoadTokens: estimateTokens(skillFile.content),
    id: `shared-skill:${skillPath}`,
    kind: 'skill',
    name,
    preloadBytes: byteLength(preload),
    preloadTokens: estimateTokens(preload),
    resolvedPath: dirname(skillFile.resolvedPath),
    sourcePath: dirname(skillFile.sourcePath),
  }
}

function normalizePath(path: string): string {
  return path.replaceAll('\\', '/')
}

function sharedSkillPath(path: string): string | null {
  const normalizedPath = normalizePath(path)
  const marker = `/${sharedSkillRules.skillRoot}/`
  const markerIndex = normalizedPath.indexOf(marker)
  if (markerIndex < 0) return null
  const skillName = normalizedPath.slice(markerIndex + marker.length)
  return skillName && !skillName.includes('/') ? `${sharedSkillRules.skillRoot}/${skillName}` : null
}

function unavailableSharedSkill(link: NativeDanglingLink): ScanSkill[] {
  const sourcePath = normalizePath(link.sourcePath)
  const match = sourcePath.match(skillLinkPattern)
  if (!match) return []
  const name = match[1]
  return [{
    description: null,
    extraFileBytes: 0,
    extraFileCount: 0,
    fullLoadBytes: 0,
    fullLoadTokens: 0,
    id: `shared-skill:${sourcePath}`,
    kind: 'skill',
    linkStatus: 'unavailable',
    name,
    preloadBytes: 0,
    preloadTokens: 0,
    resolvedPath: link.sourcePath,
    sourcePath: link.sourcePath,
  }]
}

function dirname(path: string): string {
  return path.slice(0, path.lastIndexOf('/'))
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

function byteLength(value: string): number {
  return textEncoder.encode(value).byteLength
}

function estimateTokens(value: string | null): number { return estimateTokensFromBytes(byteLength(value ?? '')) }
