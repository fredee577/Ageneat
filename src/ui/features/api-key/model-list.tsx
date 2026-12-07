import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ApiModel } from '../../../contracts/api-key-registry'
import { findModel } from '../../../domain/providers/models'
import { findApiService } from '../../../domain/providers/catalog'
import { resolveModelInfo } from '../../../application/model-info'

export function ModelList({ models, serviceId }: { models: ApiModel[]; serviceId: string }) {
  const { t } = useTranslation()
  const [expandedModel, setExpandedModel] = useState<string | null>(null)
  const service = findApiService(serviceId)
  // 发布日期倒序，未知日期置后；同日期按型号排序，不修改接口结果。 / Newest releases first, unknown dates last; tie-break by ID without mutating the response.
  const releaseDate = (id: string) => service ? findModel(service.providerId, id, service.id)?.releaseDate ?? '' : ''
  const sortedModels = [...models].sort((a, b) => releaseDate(b.id).localeCompare(releaseDate(a.id)) || a.id.localeCompare(b.id, 'en', { numeric: true }))
  return <ul className="api-model-list">{sortedModels.map(model => {
    const { metadata, capabilities, category } = resolveModelInfo(service?.providerId, model.id, model.metadata, service?.id)
    if (category || capabilities.length || (metadata.inputModalities?.length || metadata.outputModalities?.length || metadata.contextWindow || metadata.maxInputTokens || metadata.maxOutputTokens || metadata.reasoning || metadata.effortLevels?.length || metadata.thinkingTypes?.length || metadata.shutdownDate)) return <li key={model.id}><details open={expandedModel === `${serviceId}:${model.id}`}>
      <summary onClick={event => { event.preventDefault(); const key = `${serviceId}:${model.id}`; setExpandedModel(current => current === key ? null : key) }}><span aria-hidden="true" className="ui-symbol ui-symbol--chevron-right api-model-list__chevron" />{model.id}</summary>
      <dl className="api-model-list__details">
        {category && <><dt>{t('modelInfo.category')}</dt><dd>{category}</dd></>}
        {(['inputModalities', 'outputModalities'] as const).map((key, index) => metadata[key]?.length ? <div className="api-model-list__parameter" key={key}><dt>{t(index ? 'modelInfo.output' : 'modelInfo.input')}</dt><dd>{metadata[key]!.map(value => t(`modelInfo.modalities.${value}`, { defaultValue: value })).join(' · ')}</dd></div> : null)}
        {(['contextWindow', 'maxInputTokens', 'maxOutputTokens'] as const).map(key => metadata[key] === undefined ? null : <div className="api-model-list__parameter" key={key}><dt>{t(`modelInfo.${key}`)}</dt><dd>{metadata[key]!.toLocaleString()} tokens</dd></div>)}
        {!!capabilities.length && <><dt>{t('modelInfo.capabilities')}</dt><dd>{capabilities.map(value => t(`modelInfo.features.${value}`)).join(' · ')}</dd></>}
        {!!metadata.effortLevels?.length && <><dt>{t('modelInfo.effort')}</dt><dd>{metadata.effortLevels.join(' · ')}</dd></>}
        {!!metadata.thinkingTypes?.length && <><dt>{t('modelInfo.thinkingTypes')}</dt><dd>{metadata.thinkingTypes.join(' · ')}</dd></>}
        {metadata.shutdownDate && <><dt>{t('modelInfo.shutdownDate')}</dt><dd>{metadata.shutdownDate}</dd></>}
      </dl>
    </details></li>
    return <li key={model.id}>{model.id}</li>
  })}</ul>
}
