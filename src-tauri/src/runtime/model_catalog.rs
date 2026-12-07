use std::{fs, io::{self, Read}, path::Path};
use serde::Deserialize;
use sha2::{Digest, Sha256};

const SNAPSHOT: &[u8] = include_bytes!("../../resources/models-dev/catalog.json.br");
const MANIFEST: &str = include_str!("../../resources/models-dev/manifest.json");
const MAX_BYTES: u64 = 50_000_000;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest { sha256: String, bytes: usize }

fn valid(bytes: &[u8], manifest: &Manifest) -> bool {
    bytes.len() == manifest.bytes && format!("{:x}", Sha256::digest(bytes)) == manifest.sha256
}

fn decode() -> io::Result<(Manifest, Vec<u8>)> {
    let manifest: Manifest = serde_json::from_str(MANIFEST)?;
    let mut bytes = Vec::new();
    brotli::Decompressor::new(SNAPSHOT, 4096).take(MAX_BYTES + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_BYTES || !valid(&bytes, &manifest) {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "Invalid bundled model catalog"));
    }
    let value: serde_json::Value = serde_json::from_slice(&bytes)?;
    if !value.is_object() { return Err(io::Error::new(io::ErrorKind::InvalidData, "Invalid model catalog root")); }
    Ok((manifest, bytes))
}

pub(crate) fn for_service(service: &serde_json::Value) -> io::Result<serde_json::Value> {
    use serde_json::{json, Value};
    static DATA: std::sync::OnceLock<Value> = std::sync::OnceLock::new();
    let data = match DATA.get() {
        Some(data) => data,
        None => {
            let (_, bytes) = decode()?;
            let value = serde_json::from_slice(&bytes)?;
            let _ = DATA.set(value);
            DATA.get().unwrap()
        }
    };
    let source = service["modelsDevProvider"].as_str().unwrap_or_default();
    let provider = service["providerId"].as_str().unwrap_or_default();
    let mut models = serde_json::Map::new();
    if let Some(entries) = data[source]["models"].as_object() {
        // 执行端独立读取受校验快照，避免信任前端传入的能力。 / Validate execution against the bundled snapshot, not frontend claims.
        for (id, model) in entries {
            let output = model["modalities"]["output"].as_array();
            if model["type"].as_str().is_some_and(|kind| kind != "chat")
                || !output.is_some_and(|items| items.iter().any(|v| v == "text") && !items.iter().any(|v| v == "image" || v == "video")) { continue; }
            let mut definition = json!({"parameters": {}, "capabilityOptions": {"reasoning": {}}});
            for (from, to) in [("context", "contextWindow"), ("output", "maxOutputTokens")] {
                if let Some(value) = model["limit"][from].as_u64().filter(|n| *n > 0 && *n <= MAX_BYTES * 2) {
                    definition["parameters"][to] = json!(value);
                }
            }
            if let Some(input) = model["modalities"]["input"].as_array() {
                definition["inputModalities"] = json!(input.iter().filter(|v| v.as_str().is_some_and(|s| ["text", "image", "audio", "video"].contains(&s))).collect::<Vec<_>>());
            }
            if model["reasoning"] == true {
                if let Some(effort) = model["reasoning_options"].as_array().and_then(|options| options.iter().find(|option| option["type"] == "effort")) {
                    if let Some(values) = effort["values"].as_array() {
                        let mut levels = Vec::new();
                        for value in values {
                            if value.as_str().is_some_and(|s| ["none", "minimal", "low", "medium", "high", "xhigh", "max"].contains(&s)) && !levels.contains(value) { levels.push(value.clone()); }
                        }
                        definition["capabilityOptions"]["reasoning"]["effortLevels"] = json!(levels);
                    }
                }
            }
            models.insert(id.clone(), definition);
        }
    }
    Ok(json!({"providers": {provider: {"models": models}}}))
}

fn ensure_directory(path: &Path) -> io::Result<()> {
    // 缓存路径仅由后端决定，逐级拒绝符号链接。 / Backend-owned paths only; reject symlinks at every level.
    if let Some(parent) = path.parent().filter(|parent| *parent != path) { ensure_directory(parent)?; }
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_dir() && !meta.file_type().is_symlink() => Ok(()),
        Ok(_) => Err(io::Error::new(io::ErrorKind::InvalidInput, "Unsafe catalog cache directory")),
        Err(error) if error.kind() == io::ErrorKind::NotFound => fs::create_dir(path),
        Err(error) => Err(error),
    }
}

fn cache_path(root: &Path, manifest: &Manifest) -> std::path::PathBuf {
    root.join(format!("models-dev-{}.json", manifest.sha256))
}

pub(crate) fn load(root: &Path) -> io::Result<String> {
    let manifest: Manifest = serde_json::from_str(MANIFEST)?;
    let path = cache_path(root, &manifest);
    let safe_directory = ensure_directory(root).is_ok();
    let safe_file = match fs::symlink_metadata(&path) {
        Ok(meta) => meta.is_file() && !meta.file_type().is_symlink(),
        Err(error) => error.kind() == io::ErrorKind::NotFound,
    };
    if safe_directory && safe_file {
        if let Ok(file) = fs::File::open(&path) {
            let mut bytes = Vec::new();
            if file.take(MAX_BYTES + 1).read_to_end(&mut bytes).is_ok() && valid(&bytes, &manifest) {
                return String::from_utf8(bytes).map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error));
            }
        }
    }
    let (_, bytes) = decode()?;
    // 哈希命名避免升级复用旧快照；缓存不可写时仍使用内置数据。 / Content addressing avoids stale upgrades; a read-only cache must not block startup.
    if safe_directory && safe_file {
        if let Err(error) = super::filesystem::replace_file_atomically(&path, &bytes) {
            eprintln!("Model catalog cache write failed: {}", error.code);
        }
    }
    String::from_utf8(bytes).map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn root() -> std::path::PathBuf {
        fs::canonicalize(std::env::temp_dir()).unwrap().join(format!("ageneat-model-catalog-{}", uuid::Uuid::new_v4()))
    }
    #[test]
    fn expands_reuses_and_repairs_cache() {
        let root = root();
        let first = load(&root).unwrap();
        let manifest: Manifest = serde_json::from_str(MANIFEST).unwrap();
        let path = cache_path(&root, &manifest);
        assert_eq!(fs::read_to_string(&path).unwrap(), first);
        let modified = fs::metadata(&path).unwrap().modified().unwrap();
        assert_eq!(load(&root).unwrap(), first);
        assert_eq!(fs::metadata(&path).unwrap().modified().unwrap(), modified);
        fs::write(&path, b"{}").unwrap();
        assert_eq!(load(&root).unwrap(), first);
        assert!(valid(&fs::read(&path).unwrap(), &manifest));
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn unusable_cache_falls_back_without_overwriting() {
        let root = root();
        fs::write(&root, b"keep").unwrap();
        assert!(load(&root).unwrap().contains("MiniMax-M4"));
        assert_eq!(fs::read(&root).unwrap(), b"keep");
        fs::remove_file(root).unwrap();
    }
    #[test]
    fn execution_metadata_uses_exact_service_and_declared_efforts() {
        let payg = for_service(&serde_json::json!({"providerId":"kimi", "modelsDevProvider":"moonshotai-cn"})).unwrap();
        let coding = for_service(&serde_json::json!({"providerId":"kimi", "modelsDevProvider":"kimi-code-plan-cn"})).unwrap();
        assert!(payg["providers"]["kimi"]["models"]["k3"].is_null());
        assert_eq!(coding["providers"]["kimi"]["models"]["k3"]["capabilityOptions"]["reasoning"]["effortLevels"][0], "none");
        assert!(coding["providers"]["kimi"]["models"]["k3"]["capabilityOptions"]["reasoning"]["defaultEffort"].is_null());
        let m4 = for_service(&serde_json::json!({"providerId":"minimax", "modelsDevProvider":"minimax-cn"})).unwrap();
        assert_eq!(m4["providers"]["minimax"]["models"]["MiniMax-M4"]["parameters"]["maxOutputTokens"], 262144);
    }
    #[cfg(unix)]
    #[test]
    fn rejects_symlink_cache_file() {
        let root = root(); fs::create_dir(&root).unwrap();
        let target = root.join("untouched"); fs::write(&target, b"keep").unwrap();
        let manifest: Manifest = serde_json::from_str(MANIFEST).unwrap();
        std::os::unix::fs::symlink(&target, cache_path(&root, &manifest)).unwrap();
        assert!(load(&root).is_ok());
        assert_eq!(fs::read(&target).unwrap(), b"keep");
        fs::remove_dir_all(root).unwrap();
    }
}
