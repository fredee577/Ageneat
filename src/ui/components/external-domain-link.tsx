const externalLinkIcon = new URL('../../../asset/arrow-up-right.svg', import.meta.url).href

export function ExternalDomainLink({ url, onOpen, className = '' }: { url: string; onOpen: (url: string) => void; className?: string }) {
  return <button className={`external-domain-link ${className}`.trim()} type="button" onClick={() => onOpen(url)} title={url}>{new URL(url).hostname}<img src={externalLinkIcon} alt="" /></button>
}
