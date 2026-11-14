import type { ApiConfigurationAdapter, ApiConfigurationInput } from '../contracts/api-configuration'

export function createApiConfigurationAdapter(agentId: string, projectSupported: boolean, defaults: Record<string, { defaultModel: string; roles: Record<string, string> }>): ApiConfigurationAdapter {
  return { resolve(input: ApiConfigurationInput) {
    const preset = defaults[input.serviceId]
    if (input.agentId !== agentId || !preset || (input.scope !== 'user' && input.scope !== 'project') || (input.scope === 'project' && (!projectSupported || !input.projectPath))) throw new Error('unsupported')
    if (!input.resourceId.startsWith('apiKey/')) throw new Error('invalidRequest')
    const roles = { ...preset.roles, ...input.roles }
    if (Object.keys(roles).some(role => !(role in preset.roles))) throw new Error('invalidRequest')
    const model = input.model ?? preset.defaultModel
    if ([model, ...Object.values(roles)].some(value => !value.trim() || value.length > 256 || /[\u0000-\u001f\u007f]/u.test(value))) throw new Error('invalidRequest')
    return { ...input, model, roles }
  } }
}
