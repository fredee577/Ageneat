import { invoke, isTauri } from '@tauri-apps/api/core'
import { loadModelCatalog } from '../application/load-model-catalog'

export function initializeModelCatalog() {
  return loadModelCatalog(async () => {
    if (isTauri()) return invoke<string>('read_model_catalog')
    const response = await fetch('/__models-dev-catalog')
    if (!response.ok) throw new Error('Unable to load model catalog')
    return response.text()
  })
}
