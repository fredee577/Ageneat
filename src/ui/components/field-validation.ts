// 统一错误定位与提醒；校验规则和错误状态由表单负责。 / Share error focus and feedback; forms own validation and error state.
export function notifyFieldError(field: HTMLElement | null | undefined) {
  if (!field) return
  field.focus()
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
  field.animate?.([
    { boxShadow: '0 0 0 0 transparent' },
    { boxShadow: '0 0 0 3px color-mix(in srgb, var(--danger) 30%, transparent)' },
    { boxShadow: '0 0 0 0 transparent' },
  ], { duration: 450, iterations: 2 })
}
