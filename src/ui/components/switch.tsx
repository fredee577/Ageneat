export function Switch({ checked, className, disabled = false, label, onCheckedChange }: { checked: boolean; className?: string; disabled?: boolean; label: string; onCheckedChange: (checked: boolean) => void }) {
  return <button aria-checked={checked} aria-label={label} className={`toggle-switch${checked ? ' is-checked' : ''}${className ? ` ${className}` : ''}`} disabled={disabled} onClick={() => onCheckedChange(!checked)} role="switch" type="button"><span aria-hidden="true" className="toggle-switch__thumb" /></button>
}
