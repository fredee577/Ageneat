pub(crate) mod model_catalog;
mod plugin_state;
pub(crate) mod api_configuration;
pub(crate) mod api_provider;
pub(crate) mod agent_discovery;
pub(crate) mod backup;
pub(crate) mod api_key_registry;
pub(crate) mod constants;
pub(crate) mod filesystem;
pub(crate) mod initialization;
pub(crate) mod instruction;
pub(crate) mod local_file;
pub(crate) mod new_instruction;
pub(crate) mod path_guard;
pub(crate) mod resource;
pub(crate) mod scanner;
pub(crate) mod skill;
mod skill_checksum;
pub(crate) mod link_inspection;
pub(crate) mod storage;

pub(crate) mod source_snapshot;
#[cfg(test)]
mod tests;

pub(crate) fn with_write_lock<T>(
    operation: impl FnOnce() -> Result<T, crate::errors::AppError>,
) -> Result<T, crate::errors::AppError> {
    if UPDATE_ACTIVE.load(std::sync::atomic::Ordering::SeqCst) {
        return Err(crate::errors::AppError::operation_failed());
    }
    let _guard = WRITE_LOCK
        .lock()
        .map_err(|_| crate::errors::AppError::operation_failed())?;
    if UPDATE_ACTIVE.load(std::sync::atomic::Ordering::SeqCst) {
        return Err(crate::errors::AppError::operation_failed());
    }
    operation()
}

#[cfg(test)]
mod plan_tests;

pub(crate) mod library;

pub(crate) mod preset;

pub(crate) mod project;
pub(crate) mod project_filters;
pub(crate) mod project_history;
pub(crate) mod session;
pub(crate) mod ui_state;
pub(crate) mod window_settings;

pub(crate) mod organize_error;

pub(crate) mod library_only;
pub(crate) mod plugin_import;

pub(crate) mod library_tree;

pub(crate) mod library_tags;
pub(crate) mod library_note;

pub(crate) mod resource_usage;

pub(crate) mod library_instruction;

pub(crate) mod library_mcp;

pub(crate) mod instruction_overview;
pub(crate) mod native_mcp;

pub(crate) mod preferences;

pub(crate) mod project_plugin;

pub(crate) mod resource_policy;

pub(crate) mod session_reader;

pub(crate) mod library_skill_copy;

pub(crate) mod agent_settings;

pub(crate) mod skill_import;

pub(crate) mod import_source;

pub(crate) mod library_archive;

pub(crate) mod library_skill_delete;

pub(crate) mod mcp_probe;

pub(crate) mod mcp_transport;
pub(crate) mod library_mcp_import;

pub(crate) mod auto_import_ignore;

pub(crate) mod resource_text;

static WRITE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
static UPDATE_ACTIVE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

// 更新期间拒绝新写入，已持锁操作完整结束。 / Block new writes while allowing the active operation to finish.
pub(crate) struct UpdateWritePause<'a> {
    active: &'a std::sync::atomic::AtomicBool,
    lock: &'a std::sync::Mutex<()>,
}
impl UpdateWritePause<'static> {
    pub(crate) fn begin() -> Result<Self, String> {
        Self::acquire(&UPDATE_ACTIVE, &WRITE_LOCK)
    }
}
impl<'a> UpdateWritePause<'a> {
    fn acquire(active: &'a std::sync::atomic::AtomicBool, lock: &'a std::sync::Mutex<()>) -> Result<Self, String> {
        active.compare_exchange(false, true, std::sync::atomic::Ordering::SeqCst, std::sync::atomic::Ordering::SeqCst).map_err(|_| "busy")?;
        Ok(Self { active, lock })
    }
    pub(crate) fn drained(&self) -> Result<bool, String> {
        match self.lock.try_lock() {
            Ok(_) => Ok(true),
            Err(std::sync::TryLockError::WouldBlock) => Ok(false),
            Err(_) => Err("writesBusy".into()),
        }
    }
}
impl Drop for UpdateWritePause<'_> {
    fn drop(&mut self) { self.active.store(false, std::sync::atomic::Ordering::SeqCst); }
}

#[cfg(test)]
mod update_pause_tests {
    use super::*;
    #[test]
    fn waits_for_current_write_and_releases_pause_on_exit() {
        let lock = std::sync::Mutex::new(());
        let active = std::sync::atomic::AtomicBool::new(false);
        let writing = lock.lock().unwrap();
        let pause = UpdateWritePause::acquire(&active, &lock).unwrap();
        assert!(active.load(std::sync::atomic::Ordering::SeqCst));
        assert!(!pause.drained().unwrap());
        assert!(UpdateWritePause::acquire(&active, &lock).is_err());
        drop(writing);
        assert!(pause.drained().unwrap());
        drop(pause);
        assert!(!active.load(std::sync::atomic::Ordering::SeqCst));
        assert!(UpdateWritePause::acquire(&active, &lock).is_ok());
    }
}

pub(crate) mod native_model_catalog;
