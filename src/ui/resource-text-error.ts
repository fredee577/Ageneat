import type { TFunction } from 'i18next'
import type { AppError } from '../contracts/app-error'

export function resourceTextError(error: AppError, t: TFunction): string | null {
  const reason = error.params.reason
  if (reason === 'invalidFileName') return t('instructionFiles.invalidName', { characters: error.params.characters })
  if (reason === 'nameRequired') return t('resourceText.nameRequired')
  if (reason === 'textTooLong') return t('resourceText.tooLong', { limit: error.params.limit })
  if (reason === 'invalidCharacters') return t('resourceText.invalidCharacters', { characters: String(error.params.characters).split(',').map(name => t(`resourceText.characters.${name}`)).join(', ') })
  if (reason === 'duplicateName') return t('resourceText.duplicateName')
  if (reason === 'stalePreset' || reason === 'sourceChanged') return t('resourceText.changed')
  return null
}
