import builtInPolicy from './resource-policy.json'
import { emptyResourcePolicy, parseResourcePolicy } from '../application/resource-policy'
import type { ResourcePolicies } from '../contracts/resource-policy'
import type { NativeGateway } from '../application/ports/native-gateway'

export async function loadResourcePolicies(gateway: NativeGateway): Promise<ResourcePolicies> {
  const builtIn = parseResourcePolicy(builtInPolicy)
  if (!gateway.readResourcePolicy) return { builtIn, user: emptyResourcePolicy }
  const result = await gateway.readResourcePolicy()
  return { builtIn, user: result.ok ? parseResourcePolicy(result.value) : emptyResourcePolicy }
}
