const logos = import.meta.glob('../../../../asset/provider-logo/*.svg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>
export const providerLogos: Record<string, string> = Object.fromEntries(Object.entries(logos).map(([path, url]) => [path.split('/').at(-1)!.replace(/\.svg$/, ''), url]))
export const apiProviderLogo = (id: string) => logos[`../../../../asset/provider-logo/${id}.svg`]
