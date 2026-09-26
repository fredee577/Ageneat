import { AgentPicker, type AgentPickerProps } from './agent-picker'

export function AgentPickerMini(props: Omit<AgentPickerProps, 'variant'>) {
  return <AgentPicker {...props} variant="mini" />
}
