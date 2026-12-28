use gmx_core::{
    rpc::{dispatch_studio_rpc, StudioRpcState},
    xtc::XtcSessionRegistry,
};

#[tauri::command]
async fn invoke_studio_rpc_cmd(
    jobs: tauri::State<'_, gmx_core::jobs::Jobs>,
    xtc: tauri::State<'_, XtcSessionRegistry>,
    cmd: String,
    args: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let state = StudioRpcState {
        jobs: jobs.inner().clone(),
        xtc: xtc.inner().clone(),
        allow_shell_scripts: true,
        workspace_root: None,
    };
    dispatch_studio_rpc(&state, &cmd, &args).await
}

#[tauri::command]
fn get_xtc_frame_bin_cmd(
    xtc: tauri::State<'_, XtcSessionRegistry>,
    session_id: String,
    frame_idx: u32,
    unwrap_pbc: Option<bool>,
) -> Result<tauri::ipc::Response, String> {
    let bytes = xtc
        .get_frame_binary(&session_id, frame_idx, unwrap_pbc.unwrap_or(false))
        .map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
async fn pick_folder(initial_path: Option<String>) -> Option<String> {
    let mut dialog = rfd::AsyncFileDialog::new();
    if let Some(p) = initial_path.as_deref().filter(|s| !s.trim().is_empty()) {
        dialog = dialog.set_directory(p);
    }
    dialog
        .pick_folder()
        .await
        .map(|handle| handle.path().display().to_string())
}

#[tauri::command]
async fn pick_file(
    initial_path: Option<String>,
    filter_name: Option<String>,
    extensions: Option<Vec<String>>,
) -> Option<String> {
    let mut dialog = rfd::AsyncFileDialog::new();
    if let Some(p) = initial_path.as_deref().filter(|s| !s.trim().is_empty()) {
        dialog = dialog.set_directory(p);
    }
    if let (Some(name), Some(exts)) = (filter_name, extensions) {
        let ext_slices: Vec<&str> = exts.iter().map(|s| s.as_str()).collect();
        dialog = dialog.add_filter(&name, &ext_slices);
    }
    dialog
        .pick_file()
        .await
        .map(|handle| handle.path().display().to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let jobs = gmx_core::jobs::Jobs::with_shared_default(None);
    let xtc_registry = XtcSessionRegistry::default();
    tauri::Builder::default()
        .manage(jobs)
        .manage(xtc_registry)
        .invoke_handler(tauri::generate_handler![
            invoke_studio_rpc_cmd,
            get_xtc_frame_bin_cmd,
            pick_folder,
            pick_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
