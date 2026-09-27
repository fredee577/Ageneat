import type { ProjectListFilterSettings } from '../contracts/project-discovery'
import type { NativeGateway } from '../application/ports/native-gateway'

export const emptyProjectListFilterSettings: ProjectListFilterSettings = { states: {} }

export async function loadProjectListFilterSettings(gateway: NativeGateway): Promise<ProjectListFilterSettings> {
  if (!gateway.readProjectListFilters) return emptyProjectListFilterSettings
  const result = await gateway.readProjectListFilters()
  return result.ok ? result.value : emptyProjectListFilterSettings
}

export async function saveProjectListFilterSettings(settings: ProjectListFilterSettings, gateway: NativeGateway): Promise<boolean> {
  if (!gateway.saveProjectListFilters) return false
  return (await gateway.saveProjectListFilters(settings)).ok
}
