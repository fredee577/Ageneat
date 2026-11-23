use crate::errors::AppError;
use serde_json::json;

// 名称与备注按 Unicode 码点计数，不按 UTF-8 字节。 / Count Unicode scalars, not UTF-8 bytes.
pub(crate) fn validate(field: &str, value: &str) -> Result<(), AppError> {
    let limit = if field == "name" { 50 } else { 500 };
    let mut controls = Vec::new();
    for ch in value.chars().filter(|ch| ch.is_control()) {
        let name = match ch { '\r' | '\n' => "lineBreak", '\t' => "tab", '\0' => "null", '\u{8}' => "backspace", '\u{7f}' => "delete", _ => "other" };
        if !controls.contains(&name) { controls.push(name); }
    }
    let reason = if !controls.is_empty() { "invalidCharacters" } else if field == "name" && value.trim().is_empty() { "nameRequired" } else if value.trim().chars().count() > limit { "textTooLong" } else { return Ok(()); };
    let mut error = AppError::invalid_request().with_reason(reason);
    error.params.insert("field".into(), json!(field));
    error.params.insert("limit".into(), json!(limit));
    if !controls.is_empty() { error.params.insert("characters".into(), json!(controls.join(","))); }
    Err(error)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unicode_limits_and_controls() {
        assert!(validate("name", &"中".repeat(50)).is_ok());
        assert!(validate("name", &"😀".repeat(50)).is_ok());
        assert_eq!(validate("name", &"中".repeat(51)).unwrap_err().params["reason"], "textTooLong");
        assert!(validate("note", &"中".repeat(500)).is_ok());
        assert!(validate("note", &"中".repeat(501)).is_err());
        assert!(validate("note", "").is_ok());
        assert_eq!(validate("note", "private\n\t").unwrap_err().params["characters"], "lineBreak,tab");
    }
}
