export function DottedDivider({ className = '' }: { className?: string }) {
  return <span aria-hidden="true" className={`dotted-divider${className ? ` ${className}` : ''}`} />
}
