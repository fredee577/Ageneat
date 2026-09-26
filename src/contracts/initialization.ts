export type InitializationStatus = 'findAgent' | 'scan' | 'backup' | 'conflictCheck' | 'organize' | 'newInstruction' | 'done'

export interface NativeInitializationStatus {
  status: InitializationStatus
  backupId?: string
  backupPath?: string
}

export interface NativeSetInitializationStatusRequest {
  status: InitializationStatus
  backupId?: string
}

export interface NativeDiscardPreparedBackupRequest {
  backupId: string
}
