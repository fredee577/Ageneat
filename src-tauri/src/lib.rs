mod commands;
mod errors;
mod models;
mod platform;
mod runtime;

pub fn run() {
    let mut context = tauri::generate_context!();
    context.set_default_window_icon(Some(tauri::include_image!("icons/128x128.png")));

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            commands::library_only::import_library_only,
            commands::backup::initialize_ageneat_data,
            commands::backup::read_resource_policy,
            commands::backup::get_initialization_status,
            commands::backup::set_initialization_status,
            commands::backup::discard_prepared_backup,
            commands::backup::recover_interrupted_initialization,
            commands::backup::complete_initialization,
            commands::backup::create_user_backup,
            commands::backup::restore_backup,
            commands::backup::prepare_instructions,
            commands::backup::organize_instructions,
            commands::backup::prepare_skills,
            commands::backup::organize_skills,
            commands::backup::prepare_resources,
            commands::backup::organize_resources,
            commands::backup::prepare_new_instruction,
            commands::backup::apply_new_instruction,
            commands::api_key_registry::create_manual_api_key,
            commands::api_key_registry::list_api_keys,
            commands::agent_version::check_latest_version,
            commands::scan::discover_agents,
            commands::scan::read_agent_installations,
            commands::scan::save_agent_installations,
            commands::scan::read_source_snapshots,
            commands::scan::read_library,
            commands::scan::read_instruction_overview,
            commands::scan::read_resource_usage,
            commands::scan::read_library_tree,
            commands::scan::read_plugin_source,
            commands::scan::read_native_plugin_tree,
            commands::scan::read_library_instruction,
            commands::scan::read_library_mcp,
            commands::scan::save_library_mcp,
            commands::scan::save_library_instruction,
            commands::scan::delete_library_instruction,
            commands::scan::prepare_delete_library_instruction,
            commands::scan::save_library_tags,
            commands::scan::read_project_history,
            commands::session::read_session,
            commands::session::delete_session,
            commands::session::launch_session,
            commands::preset::save_preset,
            commands::agent_configuration::read_agent_lock,
            commands::agent_configuration::ensure_agent_lock,
            commands::agent_configuration::prepare_initial_agent_lock,
            commands::agent_configuration::create_initial_agent_lock,
            commands::agent_configuration::prepare_agent_configuration,
            commands::agent_configuration::apply_agent_configuration,
            commands::agent_configuration::pending_agent_configuration,
            commands::agent_configuration::resume_agent_configuration,
            commands::project::prepare_project,
            commands::project::is_project_managed,
            commands::project::project_git_info_exclude_available,
            commands::project::read_project_lock,
            commands::project::validate_project_folder,
            commands::project::inspect_configuration,
            commands::project::apply_project,
            commands::project::pending_project,
            commands::project::resume_project,
            commands::project::inspect_project_clear,
            commands::project::clear_project,
            commands::project::launch_initial_session,
            commands::project::launch_new_project_session,
            commands::project_filters::read_project_list_filters,
            commands::project_filters::save_project_list_filters,
            commands::ui_state::read_library_ui_state,
            commands::ui_state::set_library_pin,
            commands::ui_state::read_project_ui_state,
            commands::ui_state::save_project_ui_state,
            commands::preferences::read_preferences,
            commands::preferences::save_preferences,
            commands::window_settings::read_window_settings,
            commands::window_settings::save_window_settings,
            commands::scan::scan_user_resources,
            commands::scan::scan_shared_skills,
            commands::local_file::reveal_local_file,
            commands::local_file::open_local_file
        ])
        .run(context)
        .expect("启动 Ageneat 应用失败");
}
