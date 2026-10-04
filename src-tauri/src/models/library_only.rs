use super::{
    backup::BackupEntryType,
    resource_organize::{
        NativeApiKeyOrganizeCandidate, NativeMcpOrganizeCandidate, NativePluginOrganizeCandidate,
    },
};
use serde::Deserialize;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LibraryOnlySkill {
    pub agent_id: String,
    pub original_path: String,
    pub expected_entry_type: BackupEntryType,
}

// 契约不接受备份、删除或配置写入指令。 / No backup, deletion, or settings-write instructions.
#[derive(Debug, Deserialize)]
#[serde(
    rename_all = "camelCase",
    tag = "kind",
    content = "candidate",
    deny_unknown_fields
)]
pub enum LibraryOnlyRequest {
    Skill(LibraryOnlySkill),
    Mcp(NativeMcpOrganizeCandidate),
    Plugin(NativePluginOrganizeCandidate),
    ApiKey(NativeApiKeyOrganizeCandidate),
}
