use super::{
    constants::MAX_TEXT_FILE_BYTES,
    filesystem::{replace_file_atomically, sha256},
    library::{
        frontmatter_value, guarded_library_path, read_resource, read_text, split_frontmatter,
    },
};
use crate::errors::AppError;
use std::{io::Read, path::Path};

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct InstructionDocument {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tools_catalog: Option<serde_json::Value>,
    pub body: String,
    pub name: Option<String>,
    pub note: Option<String>,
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
    pub name: Option<String>,
    pub note: Option<String>,
    pub tags: Option<Vec<String>>,
}
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct CreateInstructionRequest {
    pub name: String,
    pub note: String,
    pub tags: Vec<String>,
    pub body: String,
}

fn instruction_slug(name: &str) -> String {
    if name.trim_start().chars().next().is_some_and(|ch| matches!(ch, '\u{3400}'..='\u{4dbf}' | '\u{4e00}'..='\u{9fff}' | '\u{f900}'..='\u{faff}' | '\u{20000}'..='\u{323af}')) {
        return "instruction".to_owned();
    }
    let mut slug = String::new();
    for ch in name.chars() {
        if ch.is_ascii_alphanumeric() { slug.push(ch.to_ascii_lowercase()); }
        else if !slug.is_empty() && !slug.ends_with('-') { slug.push('-'); }
        if slug.len() >= 80 { break; }
    }
    let slug = slug.trim_end_matches('-');
    if slug.is_empty() { "instruction".to_owned() } else { slug.to_owned() }
}

pub(crate) fn create(home: &Path, request: &CreateInstructionRequest) -> Result<String, AppError> {
    use std::io::Write;
    let name = request.name.trim();
    let note = request.note.trim();
    super::resource_text::validate("name", &request.name)?;
    super::resource_text::validate("note", &request.note)?;
    let mut tags: Vec<_> = request.tags.iter().map(|value| value.trim()).filter(|value| !value.is_empty()).collect();
    tags.sort();
    tags.dedup();
    if tags.iter().any(|value| value.contains(['\r', '\n', '\0'])) { return Err(AppError::invalid_request()); }
    // 创建时生成安全标识，改名不改变身份。 / Generate a safe ID on creation; preserve it on rename.
    let base = instruction_slug(name);
    recover_delete(home)?;
    let inventory = super::library::discover_library(home)?;
    ensure_unique_name(home, name, None)?;
    let mut index = if base == "instruction" { 1u32 } else { 0u32 };
    let (id, relative) = loop {
        let slug = if index == 0 { base.clone() } else { format!("{base}-{index:02}") };
        let id = format!("instruction/{slug}");
        let relative = format!("instructions/{slug}.md");
        let path = guarded_library_path(home, &relative)?;
        let occupied = match std::fs::symlink_metadata(&path) {
            Ok(_) => true,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
            Err(_) => return Err(AppError::operation_failed()),
        };
        if !occupied && matches!(inventory.path(&id), Ok(None)) { break (id, relative); }
        index = index.checked_add(1).ok_or_else(AppError::operation_failed)?;
    };
    let scalar = |value: &str| serde_json::to_string(value).map_err(|_| AppError::invalid_request());
    let text = format!("---\nresourceId: {id}\ntype: instruction\nname: {}\nnote: {}\ntags: {}\n---\n{}", scalar(name)?, scalar(note)?, serde_json::to_string(&tags).map_err(|_| AppError::invalid_request())?, request.body);
    if text.len() as u64 > MAX_TEXT_FILE_BYTES { return Err(AppError::invalid_request()); }
    let path = guarded_library_path(home, &relative)?;
    std::fs::create_dir_all(path.parent().ok_or_else(AppError::invalid_request)?).map_err(|_| AppError::operation_failed())?;
    guarded_library_path(home, &relative)?;
    let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(&path).map_err(|_| AppError::operation_failed())?;
    if file.write_all(text.as_bytes()).and_then(|_| file.sync_all()).is_err() {
        let _ = std::fs::remove_file(&path);
        return Err(AppError::operation_failed());
    }
    Ok(id)
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ReferencingPreset {
    pub resource_id: String,
    pub name: String,
    pub checksum: String,
}
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct InstructionDeletePreview {
    pub checksum: String,
    pub presets: Vec<ReferencingPreset>,
}
#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct DeleteInstructionRequest {
    pub resource_id: String,
    pub path: String,
    pub expected_checksum: String,
    pub expected_presets: Vec<ReferencingPreset>,
}
#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PresetRemoval {
    relative: String,
    before: String,
    after: String,
}
#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DeleteJournal {
    request: DeleteInstructionRequest,
    instruction: String,
    presets: Vec<PresetRemoval>,
}
const DELETE_JOURNAL: &str = "instruction-delete.json";

fn without_reference(text: &str, id: &str) -> Result<String, AppError> {
    let mut value: serde_json::Value =
        serde_json::from_str(text).map_err(|_| AppError::precondition_failed())?;
    let resources = value
        .get_mut("resources")
        .and_then(|value| value.as_array_mut())
        .ok_or_else(AppError::invalid_request)?;
    resources.retain(|reference| {
        reference.get("resourceId").and_then(|value| value.as_str()) != Some(id)
    });
    let mut orders: Vec<u64> = resources
        .iter()
        .filter(|item| {
            item["resourceId"]
                .as_str()
                .is_some_and(|id| id.starts_with("instruction/"))
        })
        .filter_map(|item| item["order"].as_u64())
        .collect();
    orders.sort_unstable();
    for item in resources.iter_mut().filter(|item| {
        item["resourceId"]
            .as_str()
            .is_some_and(|id| id.starts_with("instruction/"))
    }) {
        let order = item["order"]
            .as_u64()
            .ok_or_else(AppError::invalid_request)?;
        item["order"] = serde_json::json!(orders
            .binary_search(&order)
            .map_err(|_| AppError::invalid_request())?);
    }
    serde_json::to_string_pretty(&value).map_err(|_| AppError::operation_failed())
}
fn referencing(home: &Path, id: &str) -> Result<Vec<(ReferencingPreset, PresetRemoval)>, AppError> {
    let dir = guarded_library_path(home, "presets")?;
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
        Err(_) => return Err(AppError::operation_failed()),
    };
    let mut result = vec![];
    let mut budget = 16 * MAX_TEXT_FILE_BYTES;
    for (count, entry) in entries.enumerate() {
        if count >= 5000 {
            return Err(AppError::precondition_failed());
        }
        let entry = entry.map_err(|_| AppError::operation_failed())?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if !name.ends_with(".json") {
            continue;
        }
        let relative = format!("presets/{name}");
        let before = read_text(&guarded_library_path(home, &relative)?, &mut budget)?;
        let preset: crate::models::preset::PresetDefinition =
            serde_json::from_str(&before).map_err(|_| AppError::precondition_failed())?;
        super::preset::validate_definition(&preset)?;
        if super::preset::preset_relative_path(&preset.resource_id)? != relative {
            return Err(AppError::precondition_failed());
        }
        if preset
            .resources
            .iter()
            .any(|reference| reference.resource_id == id)
        {
            let after = without_reference(&before, id)?;
            result.push((
                ReferencingPreset {
                    resource_id: preset.resource_id,
                    name: preset.name,
                    checksum: sha256(before.as_bytes()),
                },
                PresetRemoval {
                    relative,
                    before,
                    after,
                },
            ));
        }
    }
    result.sort_by(|a, b| a.0.resource_id.cmp(&b.0.resource_id));
    Ok(result)
}
pub(crate) fn prepare_delete(
    home: &Path,
    id: &str,
    path: &str,
) -> Result<InstructionDeletePreview, AppError> {
    recover_delete(home)?;
    super::preset::recover_pending(home)?;
    let (_, text, _) = source(home, id, path)?;
    Ok(InstructionDeletePreview {
        checksum: sha256(text.as_bytes()),
        presets: referencing(home, id)?
            .into_iter()
            .map(|item| item.0)
            .collect(),
    })
}
fn optional_text(home: &Path, relative: &str) -> Result<Option<String>, AppError> {
    let path = guarded_library_path(home, relative)?;
    if !path
        .try_exists()
        .map_err(|_| AppError::operation_failed())?
    {
        return Ok(None);
    }
    read_text(&path, &mut (16 * MAX_TEXT_FILE_BYTES)).map(Some)
}
// 日志保留删除前内容，执行前校验所有目标；中断后继续完成同一操作。 / Retain originals and validate every target before replaying an interrupted deletion.
pub(crate) fn recover_delete(home: &Path) -> Result<(), AppError> {
    let journal_path = super::filesystem::operation_temp_path(home, DELETE_JOURNAL)?;
    if !journal_path
        .try_exists()
        .map_err(|_| AppError::operation_failed())?
    {
        return Ok(());
    }
    let mut text = String::new();
    std::fs::File::open(&journal_path)
        .map_err(|_| AppError::operation_failed())?
        .take(40 * MAX_TEXT_FILE_BYTES + 1)
        .read_to_string(&mut text)
        .map_err(|_| AppError::operation_failed())?;
    if text.len() as u64 > 40 * MAX_TEXT_FILE_BYTES {
        return Err(AppError::precondition_failed());
    }
    let journal: DeleteJournal =
        serde_json::from_str(&text).map_err(|_| AppError::precondition_failed())?;
    let relative = journal
        .request
        .path
        .strip_prefix("~/.ageneat/library/")
        .ok_or_else(AppError::path_out_of_bounds)?;
    if !relative.starts_with("instructions/")
        || !relative.ends_with(".md")
        || sha256(journal.instruction.as_bytes()) != journal.request.expected_checksum
    {
        return Err(AppError::precondition_failed());
    }
    let header = split_frontmatter(&journal.instruction).0;
    if frontmatter_value(header, "resourceId").as_deref() != Some(&journal.request.resource_id)
        || frontmatter_value(header, "type").as_deref() != Some("instruction")
    {
        return Err(AppError::precondition_failed());
    }
    let current = optional_text(home, relative)?;
    if current
        .as_ref()
        .is_some_and(|text| text != &journal.instruction)
    {
        return Err(AppError::precondition_failed());
    }
    if journal.presets.len() != journal.request.expected_presets.len()
        || journal.presets.len() > 5000
    {
        return Err(AppError::precondition_failed());
    }
    let mut seen = std::collections::BTreeSet::new();
    for (preset, expected) in journal
        .presets
        .iter()
        .zip(&journal.request.expected_presets)
    {
        if !seen.insert(&preset.relative)
            || sha256(preset.before.as_bytes()) != expected.checksum
            || preset.after.len() as u64 > MAX_TEXT_FILE_BYTES
        {
            return Err(AppError::precondition_failed());
        }
        let definition: crate::models::preset::PresetDefinition =
            serde_json::from_str(&preset.before).map_err(|_| AppError::precondition_failed())?;
        super::preset::validate_definition(&definition)?;
        if definition.resource_id != expected.resource_id || definition.name != expected.name {
            return Err(AppError::precondition_failed());
        }
        if super::preset::preset_relative_path(&definition.resource_id)? != preset.relative
            || without_reference(&preset.before, &journal.request.resource_id)? != preset.after
        {
            return Err(AppError::precondition_failed());
        }
        let current = optional_text(home, &preset.relative)?;
        if current.as_ref() != Some(&preset.before) && current.as_ref() != Some(&preset.after) {
            return Err(AppError::precondition_failed());
        }
    }
    if referencing(home, &journal.request.resource_id)?
        .iter()
        .any(|(preset, _)| !journal.request.expected_presets.contains(preset))
    {
        return Err(AppError::precondition_failed());
    }
    for preset in &journal.presets {
        replace_file_atomically(
            &guarded_library_path(home, &preset.relative)?,
            preset.after.as_bytes(),
        )?;
    }
    super::library_archive::set(home, &journal.request.resource_id, false)?;
    if current.is_some() {
        std::fs::remove_file(guarded_library_path(home, relative)?)
            .map_err(|_| AppError::operation_failed())?;
    }
    std::fs::remove_file(journal_path).map_err(|_| AppError::operation_failed())
}
pub(crate) fn delete(home: &Path, request: &DeleteInstructionRequest) -> Result<(), AppError> {
    recover_delete(home)?;
    super::preset::recover_pending(home)?;
    let (_, text, _) = source(home, &request.resource_id, &request.path)?;
    let presets = referencing(home, &request.resource_id)?;
    if sha256(text.as_bytes()) != request.expected_checksum
        || presets
            .iter()
            .map(|item| item.0.clone())
            .collect::<Vec<_>>()
            != request.expected_presets
    {
        return Err(AppError::precondition_failed());
    }
    let journal = DeleteJournal {
        request: DeleteInstructionRequest {
            resource_id: request.resource_id.clone(),
            path: request.path.clone(),
            expected_checksum: request.expected_checksum.clone(),
            expected_presets: request.expected_presets.clone(),
        },
        instruction: text,
        presets: presets.into_iter().map(|item| item.1).collect(),
    };
    let bytes = serde_json::to_vec(&journal).map_err(|_| AppError::operation_failed())?;
    if bytes.len() as u64 > 40 * MAX_TEXT_FILE_BYTES {
        return Err(AppError::precondition_failed());
    }
    replace_file_atomically(&super::filesystem::operation_temp_path(home, DELETE_JOURNAL)?, &bytes)?;
    recover_delete(home)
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
    recover_delete(home)?;
    let (_, text, tags) = source(home, id, path)?;
    Ok(InstructionDocument { tools_catalog: None,
        name: frontmatter_value(split_frontmatter(&text).0, "name"),
        body: split_frontmatter(&text).1.to_owned(),
        note: Some(frontmatter_value(split_frontmatter(&text).0, "note").unwrap_or_default()),
        tags,
        checksum: sha256(text.as_bytes()),
    })
}
pub(crate) fn save(
    home: &Path,
    request: &SaveInstructionRequest,
) -> Result<InstructionDocument, AppError> {
    recover_delete(home)?;
    let (path, text, _) = source(home, &request.resource_id, &request.path)?;
    if sha256(text.as_bytes()) != request.expected_checksum {
        return Err(AppError::precondition_failed().with_reason("sourceChanged"));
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
    // 显示名称与备注不改变资源身份或正文。 / Display metadata preserves resource identity and body.
    for (field, value) in [("name", &request.name), ("note", &request.note)] {
        if let Some(value) = value {
            super::resource_text::validate(field, value)?;
            let value = value.trim();
            if field == "name" { ensure_unique_name(home, value, Some(&request.resource_id))?; }
            let prefix = format!("{field}:");
            let mut in_field = false;
            let lines: Vec<_> = header.lines().filter(|line| {
                if line.starts_with(&prefix) { in_field = true; return false; }
                if in_field && (line.starts_with(' ') || line.starts_with('\t')) { return false; }
                if !line.trim().is_empty() { in_field = false; }
                true
            }).collect();
            header = format!("{}\n{field}: {}\n", lines.join("\n"), serde_json::to_string(value).map_err(|_| AppError::invalid_request())?);
        }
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
    fn names_new_files_and_avoids_nested_identity_conflicts() {
        let home = std::env::temp_dir().join(format!("instruction-names-{}", uuid::Uuid::new_v4()));
        let mut request = CreateInstructionRequest { name: "Code Review".into(), note: String::new(), tags: vec![], body: "body".into() };
        assert_eq!(instruction_slug(" ../Code REVIEW!! "), "code-review");
        assert_eq!(instruction_slug("中文"), "instruction");
        assert_eq!(instruction_slug("中文 Review"), "instruction");
        let mut chinese = CreateInstructionRequest { name: "中文 Review".into(), note: String::new(), tags: vec![], body: String::new() };
        assert_eq!(create(&home, &chinese).unwrap(), "instruction/instruction-01");
        assert_eq!(create(&home, &chinese).unwrap_err().params["reason"], "duplicateName");
        chinese.name = "中文 Second".into();
        assert_eq!(create(&home, &chinese).unwrap(), "instruction/instruction-02");
        assert_eq!(create(&home, &request).unwrap(), "instruction/code-review");
        let root = home.join(".ageneat/library/instructions");
        std::fs::create_dir(root.join("project")).unwrap();
        std::fs::rename(root.join("code-review.md"), root.join("project/code-review.md")).unwrap();
        request.name = "Code Review!".into();
        assert_eq!(create(&home, &request).unwrap(), "instruction/code-review-01");
        request.name = "Code Review!!".into();
        assert_eq!(create(&home, &request).unwrap(), "instruction/code-review-02");
        assert!(root.join("code-review-01.md").is_file());
        std::fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn creates_independent_instruction_and_rejects_unsafe_root() {
        let home = std::env::temp_dir().join(format!("instruction-create-{}", uuid::Uuid::new_v4()));
        let mut request = CreateInstructionRequest { name: " 我的指令 ".into(), note: "备注".into(), tags: vec!["one".into(), "one".into()], body: "# 正文\n".into() };
        let id = create(&home, &request).unwrap();
        let relative = format!("instructions/{}.md", id.strip_prefix("instruction/").unwrap());
        let path = format!("~/.ageneat/library/{relative}");
        let document = read(&home, &id, &path).unwrap();
        assert_eq!(document.name.as_deref(), Some("我的指令"));
        assert_eq!(document.note.as_deref(), Some("备注"));
        assert_eq!(document.body, request.body);
        assert_eq!(document.tags, vec!["one"]);
        let resource = read_resource(&home, &id, &serde_json::json!({ "type": "instruction", "path": relative }), &mut { MAX_TEXT_FILE_BYTES }).unwrap();
        assert_eq!(resource.name, "我的指令");
        assert_eq!(resource.note.as_deref(), Some("备注"));
        assert!(resource.description.is_empty());
        assert!(!std::fs::read_to_string(home.join(".ageneat/library").join(&relative)).unwrap().contains("\ndescription:"));
        assert_eq!(create(&home, &request).unwrap_err().params["reason"], "duplicateName");
        request.name = " ".into();
        assert!(create(&home, &request).is_err());
        request.name = "bad\nname".into();
        assert!(create(&home, &request).is_err());
        std::fs::remove_dir_all(&home).unwrap();
        #[cfg(unix)] {
            std::fs::create_dir_all(home.join(".ageneat/library")).unwrap();
            let outside = home.join("outside");
            std::fs::create_dir(&outside).unwrap();
            std::os::unix::fs::symlink(&outside, home.join(".ageneat/library/instructions")).unwrap();
            request.name = "Valid".into();
            assert!(create(&home, &request).is_err());
            assert_eq!(std::fs::read_dir(outside).unwrap().count(), 0);
            std::fs::remove_dir_all(home).unwrap();
        }
    }

    #[test]
    fn saves_note_preserving_body_and_rejects_stale_or_invalid_edits() {
        let home = std::env::temp_dir().join(format!("instruction-note-{}", uuid::Uuid::new_v4()));
        let root = home.join(".ageneat/library/instructions");
        std::fs::create_dir_all(&root).unwrap();
        let path = "~/.ageneat/library/instructions/demo.md";
        std::fs::write(root.join("demo.md"), "---\nresourceId: instruction/demo\ntype: instruction\nscope: project\nnote: Old\ntags: [doc]\n---\n# 保留正文\n").unwrap();
        let before = read(&home, "instruction/demo", path).unwrap();
        let mut request = SaveInstructionRequest { name: Some("新名称".into()), resource_id: "instruction/demo".into(), path: path.into(), expected_checksum: before.checksum, body: None, tags: None, note: Some("含 \"引号\"、路径 C:\\demo 与冒号: 描述".into()) };
        let saved = save(&home, &request).unwrap();
        assert_eq!(saved.name, request.name);
        let stored = std::fs::read_to_string(root.join("demo.md")).unwrap();
        assert_eq!(frontmatter_value(split_frontmatter(&stored).0, "resourceId").as_deref(), Some("instruction/demo"));
        assert_eq!(read(&home, "instruction/demo", path).unwrap().name, request.name);
        assert_eq!(saved.note, request.note);
        assert_eq!(saved.body, before.body);
        assert_eq!(saved.tags, before.tags);
        assert!(save(&home, &request).is_err());
        request.expected_checksum = saved.checksum;
        for invalid in ["bad\nvalue".to_owned(), "x".repeat(2001)] {
            request.note = Some(invalid);
            assert!(save(&home, &request).is_err());
        }
        request.note = None;
        for invalid in ["".to_owned(), "bad\nname".to_owned(), "x".repeat(101)] {
            request.name = Some(invalid);
            assert!(save(&home, &request).is_err());
        }
        request.name = None;
        request.note = Some(String::new());
        assert_eq!(save(&home, &request).unwrap().note.as_deref(), Some(""));
        request.path = "~/.ageneat/library/../outside.md".into();
        assert!(save(&home, &request).is_err());
        std::fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn removes_references_preserves_empty_presets_and_recovers_interruption() {
        let home = std::env::temp_dir().join(format!("instruction-refs-{}", uuid::Uuid::new_v4()));
        let root = home.join(".ageneat/library");
        std::fs::create_dir_all(root.join("instructions")).unwrap();
        std::fs::create_dir_all(root.join("presets")).unwrap();
        let body = "---\nresourceId: instruction/demo\ntype: instruction\ntags: []\n---\nPrompt";
        let path = "~/.ageneat/library/instructions/demo.md";
        std::fs::write(root.join("instructions/demo.md"), body).unwrap();
        for name in ["one", "two"] {
            let resources = if name == "one" {
                serde_json::json!([{"resourceId":"instruction/demo","order":0}])
            } else {
                serde_json::json!([{"resourceId":"instruction/demo","order":0},{"resourceId":"instruction/other","order":1},{"resourceId":"skill/demo"}])
            };
            let preset = serde_json::json!({"resourceId":format!("preset/{name}"),"type":"preset","name":name,"agentId":"claude","resources":resources});
            std::fs::write(
                root.join(format!("presets/{name}.json")),
                preset.to_string(),
            )
            .unwrap();
        }
        let preview = prepare_delete(&home, "instruction/demo", path).unwrap();
        assert_eq!(preview.presets.len(), 2);
        let mut request = DeleteInstructionRequest {
            resource_id: "instruction/demo".into(),
            path: path.into(),
            expected_checksum: preview.checksum,
            expected_presets: vec![],
        };
        assert!(delete(&home, &request).is_err());
        assert!(root.join("instructions/demo.md").exists());
        request.expected_presets = preview.presets;
        let changes = referencing(&home, "instruction/demo").unwrap();
        let journal = DeleteJournal {
            request,
            instruction: body.into(),
            presets: changes.into_iter().map(|item| item.1).collect(),
        };
        std::fs::write(
            crate::runtime::filesystem::operation_temp_path(&home, DELETE_JOURNAL).unwrap(),
            serde_json::to_vec(&journal).unwrap(),
        )
        .unwrap();
        std::fs::write(
            root.join(&journal.presets[0].relative),
            &journal.presets[0].after,
        )
        .unwrap();
        std::fs::write(root.join(&journal.presets[1].relative), "external change").unwrap();
        assert!(recover_delete(&home).is_err());
        assert!(root.join("instructions/demo.md").exists());
        std::fs::write(
            root.join(&journal.presets[1].relative),
            &journal.presets[1].before,
        )
        .unwrap();
        recover_delete(&home).unwrap();
        assert!(!root.join("instructions/demo.md").exists());
        assert!(!crate::runtime::filesystem::operation_temp_path(&home, DELETE_JOURNAL).unwrap().exists());
        let one: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(root.join("presets/one.json")).unwrap())
                .unwrap();
        assert_eq!(one["resources"], serde_json::json!([]));
        let two: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(root.join("presets/two.json")).unwrap())
                .unwrap();
        assert_eq!(
            two["resources"],
            serde_json::json!([{"resourceId":"instruction/other","order":0},{"resourceId":"skill/demo"}])
        );
        assert!(super::super::library::read_library_at_home(&home)
            .unwrap()
            .resources
            .iter()
            .any(|r| r.id == "preset/one"));
        std::fs::write(root.join("instructions/demo.md"), body).unwrap();
        for preset in &journal.presets {
            std::fs::write(root.join(&preset.relative), &preset.before).unwrap();
        }
        let preview = prepare_delete(&home, "instruction/demo", path).unwrap();
        let request = DeleteInstructionRequest {
            resource_id: "instruction/demo".into(),
            path: path.into(),
            expected_checksum: preview.checksum,
            expected_presets: preview.presets,
        };
        let changed = format!("{}\n", journal.presets[0].before);
        std::fs::write(root.join(&journal.presets[0].relative), &changed).unwrap();
        assert!(delete(&home, &request).is_err());
        assert!(!crate::runtime::filesystem::operation_temp_path(&home, DELETE_JOURNAL).unwrap().exists());
        assert!(root.join("instructions/demo.md").exists());
        std::fs::write(
            root.join(&journal.presets[0].relative),
            &journal.presets[0].before,
        )
        .unwrap();
        delete(&home, &request).unwrap();
        assert!(!root.join("instructions/demo.md").exists());
        assert!(root.join("presets/one.json").exists());
        std::fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn deletes_only_verified_template_and_rejects_changed_or_linked_files() {
        let home =
            std::env::temp_dir().join(format!("instruction-delete-{}", uuid::Uuid::new_v4()));
        let dir = home.join(".ageneat/library/instructions/user");
        std::fs::create_dir_all(&dir).unwrap();
        let body = "---\nresourceId: instruction/demo\ntype: instruction\ntags: []\n---\nPrompt";
        std::fs::write(dir.join("demo.md"), body).unwrap();
        std::fs::write(home.join("AGENTS.md"), "Written copy").unwrap();
        let path = "~/.ageneat/library/instructions/user/demo.md";
        let mut request = DeleteInstructionRequest {
            resource_id: "instruction/demo".into(),
            path: path.into(),
            expected_presets: vec![],
            expected_checksum: sha256(body.as_bytes()),
        };
        std::fs::write(dir.join("demo.md"), format!("{body} changed")).unwrap();
        assert!(delete(&home, &request).is_err());
        assert!(dir.join("demo.md").exists());
        std::fs::write(dir.join("demo.md"), body).unwrap();
        request.resource_id = "instruction/other".into();
        assert!(delete(&home, &request).is_err());
        request.resource_id = "instruction/demo".into();
        request.path = "~/.ageneat/library/../outside".into();
        assert!(delete(&home, &request).is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(dir.join("demo.md"), dir.join("linked.md")).unwrap();
            request.path = "~/.ageneat/library/instructions/user/linked.md".into();
            assert!(delete(&home, &request).is_err());
            std::fs::remove_file(dir.join("linked.md")).unwrap();
        }
        request.path = path.into();
        delete(&home, &request).unwrap();
        assert!(!dir.join("demo.md").exists());
        assert_eq!(
            std::fs::read_to_string(home.join("AGENTS.md")).unwrap(),
            "Written copy"
        );
        assert!(super::super::library::read_library_at_home(&home)
            .unwrap()
            .resources
            .is_empty());
        std::fs::remove_dir_all(home).unwrap();
    }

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
            name: None,
            note: None,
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

fn ensure_unique_name(home: &Path, name: &str, current: Option<&str>) -> Result<(), AppError> {
    let catalog = super::library::read_library_at_home(home)?;
    if catalog.resources.iter().any(|resource| resource.kind == "instruction" && Some(resource.id.as_str()) != current && resource.name.to_lowercase() == name.to_lowercase()) {
        return Err(AppError::precondition_failed().with_reason("duplicateName"));
    }
    Ok(())
}
