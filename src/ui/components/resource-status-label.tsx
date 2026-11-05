export function ResourceStatusLabel({ label, className = '' }: { label: string; className?: string }) {
  return <span className={`resource-status-label ${className}`}>{`( ${label} )`}</span>
}
