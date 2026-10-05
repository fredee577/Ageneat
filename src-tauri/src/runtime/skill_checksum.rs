use super::filesystem::{path_to_manifest_string, sha256};
use crate::errors::AppError;
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};

// 入库、目标及恢复共用路径排序与可执行属性，元数据排除由调用方决定。 / Import, target and recovery share path ordering and executable bits; callers decide metadata exclusion.
pub(crate) fn add_file_record(
    records: &mut BTreeMap<String, String>,
    relative: &str,
    hash: &str,
    executable: bool,
) -> Result<(), AppError> {
    let parts = Path::new(relative).components().collect::<Vec<_>>();
    if parts.is_empty()
        || parts
            .iter()
            .any(|part| !matches!(part, std::path::Component::Normal(_)))
    {
        return Err(AppError::invalid_request());
    }
    for index in 1..parts.len() {
        let parent = parts[..index]
            .iter()
            .fold(PathBuf::new(), |mut path, part| {
                path.push(part.as_os_str());
                path
            });
        let parent = path_to_manifest_string(&parent);
        records.insert(parent.clone(), format!("directory:{parent}"));
    }
    records.insert(
        relative.into(),
        format!("file:{relative}:{hash}:{}", u8::from(executable)),
    );
    Ok(())
}

pub(crate) fn finish(records: BTreeMap<String, String>) -> String {
    sha256(
        records
            .into_values()
            .collect::<Vec<_>>()
            .join("\n")
            .as_bytes(),
    )
}

pub(crate) fn executable(meta: &fs::Metadata) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        let _ = meta;
        false
    }
}
