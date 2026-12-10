const externalLinkIcon = new URL('../../../asset/arrow-up-right.svg', import.meta.url).href

export function ExternalDomainLink({ url, onOpen, label, className = '' }: { url: string; onOpen: (url: string) => void; label?: string; className?: string }) {
  return <button className={`external-domain-link ${className}`.trim()} type="button" onClick={() => onOpen(url)} title={url}><span>{label ?? new URL(url).hostname}</span><img src={externalLinkIcon} alt="" /></button>
}
