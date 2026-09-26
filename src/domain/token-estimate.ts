/** 统一按 UTF-8 字节估算 token，供展示层与扫描适配器共享。 / Estimate tokens from UTF-8 bytes consistently across UI and scan adapters. */
export const TOKEN_ESTIMATE_BYTES_PER_TOKEN = 4

export function estimateTokensFromBytes(bytes: number): number {
  const safeBytes = Number.isFinite(bytes) && bytes > 0 ? bytes : 0
  return Math.ceil(safeBytes / TOKEN_ESTIMATE_BYTES_PER_TOKEN)
}
