import { useTranslation } from 'react-i18next'
import type { ApiModel } from '../../../contracts/api-key-registry'
import { findApiService } from '../../../domain/providers/catalog'
import { findModel, findModelCategory } from '../../../domain/providers/models'

export function ModelList({ models, serviceId }: { models: ApiModel[]; serviceId: string }) {
  const { t } = useTranslation()
  const service = findApiService(serviceId)
  // 按型号自然顺序展示，不修改接口结果；不代表发布日期。 / Natural model order, not release chronology; preserve the response.
  const sortedModels = [...models].sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }))
  return <ul className="api-model-list">{sortedModels.map(model => {
    const definition = service && findModel(service.providerId, model.id)
    const category = definition && findModelCategory(definition.category)
    if (model.metadata && (model.metadata.inputModalities?.length || model.metadata.outputModalities?.length || model.metadata.contextWindow || model.metadata.maxInputTokens || model.metadata.maxOutputTokens || model.metadata.reasoning || model.metadata.effortLevels?.length || model.metadata.thinkingTypes?.length || model.metadata.shutdownDate)) return <li key={model.id}><details>
      <summary><span aria-hidden="true" className="ui-symbol ui-symbol--chevron-right api-model-list__chevron" />{model.id}</summary>
      <dl className="api-model-list__details">
        {(['inputModalities', 'outputModalities'] as const).map((key, index) => model.metadata![key]?.length ? <div className="api-model-list__parameter" key={key}><dt>{t(index ? 'modelInfo.output' : 'modelInfo.input')}</dt><dd>{model.metadata![key]!.map(value => t(`modelInfo.modalities.${value}`, { defaultValue: value })).join(' · ')}</dd></div> : null)}
        {(['contextWindow', 'maxInputTokens', 'maxOutputTokens'] as const).map(key => model.metadata![key] === undefined ? null : <div className="api-model-list__parameter" key={key}><dt>{t(`modelInfo.${key}`)}</dt><dd>{model.metadata![key]!.toLocaleString()} tokens</dd></div>)}
        {model.metadata.reasoning === true && <><dt>{t('modelInfo.capabilities')}</dt><dd>{t('modelInfo.features.reasoning')}</dd></>}
        {!!model.metadata.effortLevels?.length && <><dt>{t('modelInfo.effort')}</dt><dd>{model.metadata.effortLevels.join(' · ')}</dd></>}
        {!!model.metadata.thinkingTypes?.length && <><dt>{t('modelInfo.thinkingTypes')}</dt><dd>{model.metadata.thinkingTypes.join(' · ')}</dd></>}
        {model.metadata.shutdownDate && <><dt>{t('modelInfo.shutdownDate')}</dt><dd>{model.metadata.shutdownDate}</dd></>}
      </dl>
    </details></li>
    if (!definition || !category) return <li key={model.id}>{model.id}</li>
    const capabilities = category.capabilities.filter(value => definition.capabilities?.includes(value))
    return <li key={model.id}><details>
      <summary><span aria-hidden="true" className="ui-symbol ui-symbol--chevron-right api-model-list__chevron" />{model.id}</summary>
      <dl className="api-model-list__details">
        <dt>{t('modelInfo.category')}</dt><dd>{category.label}</dd>
        {!!definition.inputModalities?.length && <><dt>{t('modelInfo.input')}</dt><dd>{category.inputModalities.filter(value => definition.inputModalities?.includes(value)).map(value => t(`modelInfo.modalities.${value}`)).join(' · ')}</dd></>}
        {!!definition.outputModalities?.length && <><dt>{t('modelInfo.output')}</dt><dd>{category.outputModalities.filter(value => definition.outputModalities?.includes(value)).map(value => t(`modelInfo.modalities.${value}`)).join(' · ')}</dd></>}
        {!!capabilities.length && <><dt>{t('modelInfo.capabilities')}</dt><dd>{capabilities.map(value => t(`modelInfo.features.${value}`)).join(' · ')}</dd></>}
        {category.parameters.map(parameter => {
          const value = definition.parameters?.[parameter]
          return value === undefined ? null : <div className="api-model-list__parameter" key={parameter}><dt>{t(`modelInfo.${parameter}`)}</dt><dd>{value.toLocaleString()} tokens</dd></div>
        })}
      </dl>
    </details></li>
  })}</ul>
}
