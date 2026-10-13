use super::{
    constants::MAX_TEXT_FILE_BYTES,
    filesystem::{replace_file_atomically, sha256},
    library::{
        frontmatter_value, guarded_library_path, read_resource, read_text, split_frontmatter,
    },
};
use crate::errors::AppError;
use std::path::Path;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct InstructionDocument {
    pub body: String,
    pub tags: Vec<String>,
    pub checksum: String,
}
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SaveInstructionRequest {
    pub resource_id: String,
    pub path: String,
    pub expected_checksum: String,
    pub body: Option<String>,
    pub tags: Option<Vec<String>>,
}
fn source(
    home: &Path,
    id: &str,
    path: &str,
) -> Result<(std::path::PathBuf, String, Vec<String>), AppError> {
    let relative = path
        .strip_prefix("~/.ageneat/library/")
        .ok_or_else(AppError::path_out_of_bounds)?;
    let mut budget = 3 * MAX_TEXT_FILE_BYTES;
    let resource = read_resource(
        home,
        id,
        &serde_json::json!({"type":"instruction","path":relative}),
        &mut budget,
    )?;
    let path = guarded_library_path(home, relative)?;
    let text = read_text(&path, &mut budget)?;
    let (header, _) = split_frontmatter(&text);
    if frontmatter_value(header, "resourceId").as_deref() != Some(id)
        || frontmatter_value(header, "type").as_deref() != Some("instruction")
    {
        return Err(AppError::precondition_failed());
    }
    Ok((path, text, resource.tags))
}
pub(crate) fn read(home: &Path, id: &str, path: &str) -> Result<InstructionDocument, AppError> {
    let (_, text, tags) = source(home, id, path)?;
    Ok(InstructionDocument {
        body: split_frontmatter(&text).1.to_owned(),
        tags,
        checksum: sha256(text.as_bytes()),
    })
}
pub(crate) fn save(
    home: &Path,
    request: &SaveInstructionRequest,
) -> Result<InstructionDocument, AppError> {
    let (path, text, _) = source(home, &request.resource_id, &request.path)?;
    if sha256(text.as_bytes()) != request.expected_checksum {
        return Err(AppError::precondition_failed());
    }
    let (header, body) = split_frontmatter(&text);
    let mut header = header.to_owned();
    if let Some(tags) = &request.tags {
        let mut tags: Vec<_> = tags
            .iter()
            .map(|tag| tag.trim())
            .filter(|tag| !tag.is_empty())
            .collect();
        tags.sort();
        tags.dedup();
        // 仅替换顶层标签字段，保留身份和其他头部内容。 / Replace only top-level tags, preserving identity and other metadata.
        let mut in_tags = false;
        let lines: Vec<_> = header
            .lines()
            .filter(|line| {
                if line.starts_with("tags:") {
                    in_tags = true;
                    return false;
                }
                if in_tags
                    && (line.starts_with(' ') || line.starts_with('\t') || line.starts_with("- "))
                {
                    return false;
                }
                if !line.trim().is_empty() {
                    in_tags = false;
                }
                true
            })
            .collect();
        header = format!(
            "{}\ntags: {}\n",
            lines.join("\n"),
            serde_json::to_string(&tags).map_err(|_| AppError::invalid_request())?
        );
    }
    let output = format!(
        "---\n{}---\n{}",
        header,
        request.body.as_deref().unwrap_or(body)
    );
    if output.len() as u64 > MAX_TEXT_FILE_BYTES {
        return Err(AppError::invalid_request());
    }
    replace_file_atomically(&path, output.as_bytes())?;
    read(home, &request.resource_id, &request.path)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn edits_body_and_tags_preserves_identity_and_rejects_stale_paths() {
        let home =
            std::env::temp_dir().join(format!("instruction-editor-{}", uuid::Uuid::new_v4()));
        let dir = home.join(".ageneat/library/instructions/user");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("demo.md"),
            "---\nresourceId: instruction/demo\ntype: instruction\nscope: user\ntags: []\n---\nOld",
        )
        .unwrap();
        let path = "~/.ageneat/library/instructions/user/demo.md";
        let original = read(&home, "instruction/demo", path).unwrap();
        let mut request = SaveInstructionRequest {
            resource_id: "instruction/demo".into(),
            path: path.into(),
            expected_checksum: original.checksum,
            body: Some("# New\n中文".into()),
            tags: Some(vec!["coding".into()]),
        };
        let saved = save(&home, &request).unwrap();
        assert_eq!(saved.body, "# New\n中文");
        assert_eq!(saved.tags, vec!["coding"]);
        assert!(save(&home, &request).is_err());
        request.expected_checksum = saved.checksum;
        request.body = None;
        request.tags = Some(vec![]);
        assert_eq!(save(&home, &request).unwrap().body, saved.body);
        assert!(std::fs::read_to_string(dir.join("demo.md"))
            .unwrap()
            .contains("scope: user"));
        let latest = read(&home, "instruction/demo", path).unwrap();
        request.expected_checksum = latest.checksum;
        request.tags = Some(vec!["a,b".into(), "quote\"tag".into()]);
        let tagged = save(&home, &request).unwrap();
        assert_eq!(tagged.tags, vec!["a,b", "quote\"tag"]);
        request.expected_checksum = tagged.checksum;
        request.body = Some("x".repeat(MAX_TEXT_FILE_BYTES as usize));
        assert!(save(&home, &request).is_err());
        assert_eq!(
            read(&home, "instruction/demo", path).unwrap().body,
            saved.body
        );
        assert!(read(&home, "instruction/other", path).is_err());
        request.path = "~/.ageneat/library/../outside".into();
        assert!(save(&home, &request).is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(dir.join("demo.md"), dir.join("link.md")).unwrap();
            assert!(read(
                &home,
                "instruction/demo",
                "~/.ageneat/library/instructions/user/link.md"
            )
            .is_err());
        }
        std::fs::remove_dir_all(home).unwrap();
    }
}
