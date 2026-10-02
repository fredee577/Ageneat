import source from './agent-config.json'
import { parseAgentConfig } from '../application/agent-ui-policy'

export const agentConfig = parseAgentConfig(source)
