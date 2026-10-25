import { useEffect, useState } from 'react'
import type { ProjectAutoImportServices } from '../../application/project-auto-import'
import type { AutoImportView } from '../../contracts/project-auto-import'
import type { AgentId } from '../../domain/agent'

export function useResourceAutoImport(service: ProjectAutoImportServices | undefined, enabled: boolean, agent: AgentId | null, revision = 0) {
  const [result, setResult] = useState<{ agent: AgentId; view: AutoImportView } | null>(null)
  useEffect(() => {
    if (!service || !agent) return
    service.setEnabled(enabled)
    return service.open('', agent, view => setResult({ agent, view }))
  }, [service, enabled, agent, revision])
  return enabled && result?.agent === agent ? result.view : undefined
}
