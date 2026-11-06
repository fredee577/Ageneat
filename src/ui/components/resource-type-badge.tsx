export function ResourceTypeBadge({ kind }: { kind: string }) {
  return <span className={`resource-preview-card__type resource-preview-card__type--${kind}`}>{kind === 'apiKey' ? 'API Key' : kind}</span>
}
