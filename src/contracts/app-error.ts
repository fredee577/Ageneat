export type ErrorParamValue = boolean | number | string | null

export type ErrorParams = Record<string, ErrorParamValue>

export type AppErrorCode =
  | 'invalidRequest'
  | 'notFound'
  | 'unsupported'
  | 'scanFailed'
  | 'backupFailed'
  | 'filePermissionDenied'
  | 'symlinkPermissionRequired'
  | 'filesystemReadOnly'
  | 'filesystemIoFailed'
  | 'pathOutOfBounds'
  | 'preconditionFailed'
  | 'operationFailed'
  | 'restoreFailed'
  | 'unknown'

export interface AppError {
  code: AppErrorCode
  diagnostic?: string
  params: ErrorParams
}
