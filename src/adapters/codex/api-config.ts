import defaults from '../../domain/providers/integrations/codex.json'
import { createApiConfigurationAdapter } from '../api-configuration'
export const apiConfiguration = createApiConfigurationAdapter('codex', false, defaults)
