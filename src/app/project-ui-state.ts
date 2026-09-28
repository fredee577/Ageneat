import type { NativeGateway } from '../application/ports/native-gateway'
import { defaultProjectUiState, type ProjectUiState } from '../contracts/ui-state'

export async function loadProjectUiState(gateway: NativeGateway): Promise<ProjectUiState> {
  if (!gateway.readProjectUiState) return defaultProjectUiState
  const result = await gateway.readProjectUiState()
  return result.ok ? result.value : defaultProjectUiState
}

export async function saveProjectUiState(state: ProjectUiState, gateway: NativeGateway): Promise<boolean> {
  if (!gateway.saveProjectUiState) return false
  return (await gateway.saveProjectUiState(state)).ok
}
