use std::sync::atomic::AtomicU64;

pub(crate) const MAX_TEXT_FILE_BYTES: u64 = 1024 * 1024;
pub(crate) const MAX_SCAN_DEPTH: usize = 32;
pub(crate) const MAX_SCANNED_FILE_COUNT: usize = 5_000;
pub(crate) const DATA_SCHEMA_VERSION: &str = "1.0";
pub(crate) static ATOMIC_FILE_SEQUENCE: AtomicU64 = AtomicU64::new(0);
