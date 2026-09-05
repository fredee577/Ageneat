import type { LocalFileReference } from '../contracts/local-file-action'
import type { NativeGateway, GatewayResult } from './ports/native-gateway'

export function revealLocalFile(
  reference: LocalFileReference,
  nativeGateway: NativeGateway,
): Promise<GatewayResult<void>> {
  return nativeGateway.revealLocalFile(reference)
}

export function openLocalFile(
  reference: LocalFileReference,
  nativeGateway: NativeGateway,
): Promise<GatewayResult<void>> {
  return nativeGateway.openLocalFile(reference)
}
