import { useTranslation } from 'react-i18next'
import { Input, Select } from './form-controls'

export interface ModelSlotChoice { id: string; available?: boolean; effortLevels?: string[] }

export function ModelSlots({ values, choices, fetched, disabled = false, count = 5, onChange }: {
  values: string[]; choices: ModelSlotChoice[]; fetched: boolean; disabled?: boolean; count?: number;
  onChange: (index: number, value: string) => void;
}) {
  const { t } = useTranslation()
  return <div className="model-slots">{Array.from({ length: count }, (_, index) => {
    const value = values[index] ?? ''
    const label = index === 0 ? t('agentApi.defaultModel') : `${t('agentApi.optionalModel')} ${index + 1}`
    const options = [{ value: '', label: t('agentApi.optionalModel') }, ...choices.map(choice => ({ value: choice.id, label: choice.id, disabled: choice.available === false || (choice.id !== value && values.includes(choice.id)) }))]
    if (value && !options.some(option => option.value === value)) options.push({ value, label: value })
    return <div className="model-slots__row" key={index}>
      <div className={`model-slots__control${value ? '' : ' is-empty'}`}>
        {fetched ? <Select label={label} value={value} options={options} disabled={disabled} onChange={next => onChange(index, next)} />
          : <Input density="compact" aria-label={label} value={value} disabled={disabled} readOnly placeholder={t('agentApi.optionalModel')} maxLength={256} />}
        {index === 0 && value && <span className="model-slots__default" aria-hidden="true"><span>{value}</span><span>（{t('agentApi.defaultModelHint')}）</span></span>}
      </div>
      <span className="model-slots__efforts">{choices.find(choice => choice.id === value)?.effortLevels?.join('  ')}</span>
    </div>
  })}</div>
}
