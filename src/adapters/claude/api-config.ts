import defaults from '../../domain/providers/integrations/claude.json'
import { createApiConfigurationAdapter } from '../api-configuration'
export const apiConfiguration = createApiConfigurationAdapter('claude', true, defaults)
