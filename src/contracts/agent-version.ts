export type LatestVersionSource =
  | { readonly kind: 'npmDistTag'; readonly packageName: string; readonly tag: 'latest' }
  | { readonly kind: 'pypi'; readonly packageName: string }

export type LatestVersionCheck =
  | { readonly status: 'available'; readonly version: string }
  | { readonly status: 'timeout' | 'failed' | 'unsupported' | 'notChecked' }
