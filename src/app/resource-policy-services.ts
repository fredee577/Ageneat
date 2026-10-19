import builtInPolicy from './resource-policy.json'
import { emptyUserResourcePolicy, parseBuiltInResourcePolicy, parseUserResourcePolicy } from '../application/resource-policy'
import type { ResourcePolicies } from '../contracts/resource-policy'
import type { NativeGateway } from '../application/ports/native-gateway'

export const builtInResourcePolicies: ResourcePolicies = { builtIn: parseBuiltInResourcePolicy(builtInPolicy), user: emptyUserResourcePolicy }

export async function loadResourcePolicies(gateway: NativeGateway): Promise<ResourcePolicies> {
  const builtIn = parseBuiltInResourcePolicy(builtInPolicy)
  if (!gateway.readResourcePolicy) return { builtIn, user: emptyUserResourcePolicy }
  const result = await gateway.readResourcePolicy()
  return { builtIn, user: result.ok ? parseUserResourcePolicy(result.value) : emptyUserResourcePolicy }
}
