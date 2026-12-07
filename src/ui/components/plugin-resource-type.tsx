import type { ProjectPlugin } from '../../contracts/project-plugin'

export function PluginResourceType({ type }: { type: ProjectPlugin['resourceType'] }) {
  return type ? <span className="plugin-resource-type">[ {type} ]</span> : null
}
