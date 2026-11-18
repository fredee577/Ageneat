const logos = import.meta.glob('../../../../asset/provider-logo/*.svg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>
export const apiProviderLogo = (id: string) => logos[`../../../../asset/provider-logo/${id}.svg`]
