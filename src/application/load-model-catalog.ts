import { installModelsDevCatalog } from '../domain/providers/models'

export async function loadModelCatalog(read: () => Promise<string>): Promise<void> {
  installModelsDevCatalog(JSON.parse(await read()))
}
