//! Karen: Tauri v2 backend. Rust owns all Ollama traffic, the agent loop, tool policy,
//! filesystem, process and Git work (roadmap §Architecture).

pub mod allowlist;
pub mod state;

use tauri::Manager;

pub use state::AppState;

/// Log rotation (§1 Logging): rotate at 10 MB, keep 7 files. Task 1.1 adds the redaction layer.
const LOG_MAX_FILE_BYTES: u128 = 10 * 1024 * 1024;
const LOG_KEEP_FILES: usize = 7;

fn log_plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    use tauri_plugin_log::{RotationStrategy, Target, TargetKind};
    tauri_plugin_log::Builder::new()
        .clear_targets()
        .targets([
            Target::new(TargetKind::Stdout),
            Target::new(TargetKind::LogDir { file_name: Some("karen".into()) }),
        ])
        .level(if cfg!(debug_assertions) { log::LevelFilter::Debug } else { log::LevelFilter::Info })
        .max_file_size(LOG_MAX_FILE_BYTES)
        .rotation_strategy(RotationStrategy::KeepSome(LOG_KEEP_FILES))
        .build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Must be registered first: a second launch focuses the existing window and exits.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(log_plugin())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .run(tauri::generate_context!())
        .expect("error while running the Karen application");
}

#[cfg(test)]
mod tests {
    #[test]
    fn smoke() {
        assert_eq!(2 + 2, 4);
    }
}
