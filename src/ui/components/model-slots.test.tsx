import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ModelSlots } from './model-slots'
import { Input, Select } from './form-controls'
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => ({ 'agentApi.defaultModelHint': 'default model', 'agentApi.optionalModel': 'optional' }[key] ?? key) }) }))

const choices = [{ id: 'a', effortLevels: ['low', 'high', 'max'] }, { id: 'b' }]
it('Fetch 前五行输入不显示箭头，首项标注默认，未知档位留空', () => {
  const html = renderToStaticMarkup(<ModelSlots values={['a', 'b']} choices={choices} fetched={false} onChange={() => {}} />)
  expect(html.match(/<input /g)).toHaveLength(5)
  expect(html).not.toContain('agent-picker__chevron')
  expect(html).toContain('default model')
  expect(html).toContain('low  high  max')
  expect(html).toContain('placeholder="optional"')
})
it('Fetch 成功后五行均可下拉，禁用状态覆盖所有控件', () => {
  const html = renderToStaticMarkup(<ModelSlots values={['a']} choices={choices} fetched disabled onChange={() => {}} />)
  expect(html.match(/agent-picker__chevron/g)).toHaveLength(5)
  expect(html.match(/disabled=""/g)).toHaveLength(5)
})
it('选择排除其他槽位占用的型号，并保持空槽位置', () => {
  const onChange = vi.fn()
  const tree = ModelSlots({ values: ['a', '', 'b'], choices, fetched: true, onChange })
  const rows = tree.props.children
  const select = rows[1].props.children[0].props.children[0]
  expect(select.type).toBe(Select)
  expect(select.props.options.find((option: {value:string}) => option.value === 'a').disabled).toBe(true)
  select.props.onChange('c')
  expect(onChange).toHaveBeenCalledWith(1, 'c')
  const input = ModelSlots({ values: ['a'], choices, fetched: false, onChange }).props.children[0].props.children[0].props.children[0]
  expect(input.type).toBe(Input)
  expect(input.props.readOnly).toBe(true)
  expect(input.props.onChange).toBeUndefined()
})
