export interface FieldErrorProps { id?: string; message?: string | null }

// 空状态保留提示空间，校验反馈不改变表单高度。 / Reserve space while empty so validation does not shift the form.
export function FieldError({ id, message }: FieldErrorProps) {
  return <div id={id} className="field-error" aria-live="polite" aria-atomic="true">{message ?? ''}</div>
}
