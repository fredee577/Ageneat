use crate::errors::AppError;
use std::{fs::File, io::Read};

// 仅在路径已校验后调用；限制压缩窗口，输出预算由调用方控制。 / Call after path validation; bound decoder memory and let callers limit output.
pub(crate) fn reader(file: File, compressed: bool) -> Result<Box<dyn Read>, AppError> {
    if !compressed { return Ok(Box::new(file)); }
    let mut decoder = zstd::stream::read::Decoder::new(file).map_err(|_| AppError::scan_failed())?;
    decoder.window_log_max(27).map_err(|_| AppError::scan_failed())?;
    Ok(Box::new(decoder))
}
