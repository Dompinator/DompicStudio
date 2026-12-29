#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::webview::{NewWindowResponse, WebviewWindowBuilder};
use tauri::{Manager, WebviewUrl};

struct SidecarGuard(Mutex<Option<Child>>);

impl Drop for SidecarGuard {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.0.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
            }
        }
    }
}

fn spawn_vst_host(app: &tauri::AppHandle) -> Option<Child> {
    let mut candidates = Vec::new();
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(dir) = exe_path.parent() {
            candidates.push(dir.join("vst-host.exe"));
            candidates.push(dir.join("vst-host-x86_64-pc-windows-msvc.exe"));
            candidates.push(dir.join("binaries").join("vst-host-x86_64-pc-windows-msvc.exe"));
        }
    }
    if let Ok(res_dir) = app.path().resource_dir() {
        candidates.push(res_dir.join("vst-host.exe"));
        candidates.push(res_dir.join("vst-host-x86_64-pc-windows-msvc.exe"));
        candidates.push(res_dir.join("binaries").join("vst-host-x86_64-pc-windows-msvc.exe"));
    }

    for path in candidates {
        if path.exists() {
            let mut cmd = Command::new(path);
            #[cfg(target_os = "windows")]
            {
                use std::os::windows::process::CommandExt;
                // CREATE_NO_WINDOW prevents console flashes & reduces Windows spawn stall
                cmd.creation_flags(0x08000000);
            }
            if let Ok(child) = cmd.spawn() {
                return Some(child);
            }
        }
    }
    None
}

fn sanitize_stem(name: &str) -> String {
    let cleaned: String = name
        .trim()
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            _ if c.is_control() => '_',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim_matches('.').trim().to_string();
    if trimmed.is_empty() {
        "Untitled".to_string()
    } else {
        trimmed
    }
}

fn library_config_file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let cfg_dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Failed to locate app config dir: {}", e))?;
    fs::create_dir_all(&cfg_dir)
        .map_err(|e| format!("Failed to create app config dir: {}", e))?;
    Ok(cfg_dir.join("dompic_studio_root.txt"))
}

fn default_suggested_parent(app: &tauri::AppHandle) -> String {
    if let Ok(docs) = app.path().document_dir() {
        return docs.to_string_lossy().to_string();
    }
    if let Ok(home) = std::env::var("USERPROFILE") {
        let docs = PathBuf::from(&home).join("Documents");
        if docs.exists() {
            return docs.to_string_lossy().to_string();
        }
        return home;
    }
    String::new()
}

fn ensure_dompicwave_subdirs(root: &Path) -> Result<(PathBuf, PathBuf, PathBuf), String> {
    let presets = root.join("DompicWave").join("Presets");
    let wavetables = root.join("DompicWave").join("Wavetables");
    let standalone = root.join("DompicWave").join("Standalone");
    fs::create_dir_all(&presets)
        .map_err(|e| format!("Failed to create Presets folder: {}", e))?;
    fs::create_dir_all(&wavetables)
        .map_err(|e| format!("Failed to create Wavetables folder: {}", e))?;
    fs::create_dir_all(&standalone)
        .map_err(|e| format!("Failed to create Standalone folder: {}", e))?;
    Ok((presets, wavetables, standalone))
}

fn ensure_effects_dir(root: &Path) -> Result<PathBuf, String> {
    let effects = root.join("Effects");
    fs::create_dir_all(&effects)
        .map_err(|e| format!("Failed to create Effects folder: {}", e))?;
    Ok(effects)
}

fn ensure_projects_dir(root: &Path) -> Result<PathBuf, String> {
    let projects = root.join("Projects");
    fs::create_dir_all(&projects)
        .map_err(|e| format!("Failed to create Projects folder: {}", e))?;
    Ok(projects)
}

fn sanitize_dsp_filename(file_name: &str) -> String {
    let raw = file_name.trim();
    let stem = raw
        .strip_suffix(".dsp")
        .or_else(|| raw.strip_suffix(".DSP"))
        .unwrap_or(raw);
    format!("{}.dsp", sanitize_stem(stem))
}

fn resolve_studio_root(app: &tauri::AppHandle) -> Option<PathBuf> {
    if let Ok(cfg_path) = library_config_file(app) {
        if let Ok(saved) = fs::read_to_string(&cfg_path) {
            let trimmed = saved.trim();
            if !trimmed.is_empty() {
                let p = PathBuf::from(trimmed);
                if p.exists() && p.is_dir() {
                    return Some(p);
                }
            }
        }
    }

    // Check common PC locations for an existing DompicStudio folder
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(docs) = app.path().document_dir() {
        candidates.push(docs.join("DompicStudio"));
    }
    if let Ok(desktop) = app.path().desktop_dir() {
        candidates.push(desktop.join("DompicStudio"));
    }
    if let Ok(home) = std::env::var("USERPROFILE") {
        let h = PathBuf::from(&home);
        candidates.push(h.join("Documents").join("DompicStudio"));
        candidates.push(h.join("Music").join("DompicStudio"));
        candidates.push(h.join("DompicStudio"));
    }

    for cand in candidates {
        if cand.exists() && cand.is_dir() {
            if let Ok(cfg_path) = library_config_file(app) {
                let _ = fs::write(cfg_path, cand.to_string_lossy().as_bytes());
            }
            return Some(cand);
        }
    }

    None
}

#[tauri::command]
async fn dompic_get_library_status(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let suggested_parent = default_suggested_parent(&app);
        if let Some(root) = resolve_studio_root(&app) {
            let (presets_dir, wavetables_dir, standalone_dir) = ensure_dompicwave_subdirs(&root)?;
            let effects_dir = ensure_effects_dir(&root)?;
            let projects_dir = ensure_projects_dir(&root)?;
            return Ok(serde_json::json!({
                "isDesktop": true,
                "configured": true,
                "rootPath": root.to_string_lossy(),
                "presetsDir": presets_dir.to_string_lossy(),
                "wavetablesDir": wavetables_dir.to_string_lossy(),
                "standaloneDir": standalone_dir.to_string_lossy(),
                "effectsDir": effects_dir.to_string_lossy(),
                "projectsDir": projects_dir.to_string_lossy(),
                "suggestedParentDir": suggested_parent
            }));
        }

        Ok(serde_json::json!({
            "isDesktop": true,
            "configured": false,
            "rootPath": serde_json::Value::Null,
            "presetsDir": serde_json::Value::Null,
            "wavetablesDir": serde_json::Value::Null,
            "standaloneDir": serde_json::Value::Null,
            "effectsDir": serde_json::Value::Null,
            "projectsDir": serde_json::Value::Null,
            "suggestedParentDir": suggested_parent
        }))
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

#[tauri::command]
async fn dompic_pick_folder() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            let script = r#"
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.FolderBrowserDialog
$dlg.Description = "Choose where to create or select your DompicStudio folder"
$dlg.ShowNewFolderButton = $true
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    Write-Output $dlg.SelectedPath
}
"#;
            let output = Command::new("powershell.exe")
                .args(["-NoProfile", "-STA", "-Command", script])
                .creation_flags(0x08000000)
                .output()
                .map_err(|e| format!("Failed to open folder picker: {}", e))?;
            if !output.status.success() {
                return Ok(None);
            }
            let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if chosen.is_empty() {
                Ok(None)
            } else {
                Ok(Some(chosen))
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            Ok(None)
        }
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

#[tauri::command]
async fn dompic_set_library_root(app: tauri::AppHandle, folder_path: String) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let trimmed = folder_path.trim();
        if trimmed.is_empty() {
            return Err("Folder path cannot be empty.".into());
        }
        let chosen = PathBuf::from(trimmed);
        let is_already_studio = chosen
            .file_name()
            .and_then(|s| s.to_str())
            .map(|s| s.eq_ignore_ascii_case("DompicStudio"))
            .unwrap_or(false);

        let root = if is_already_studio {
            chosen
        } else {
            chosen.join("DompicStudio")
        };

        fs::create_dir_all(&root).map_err(|e| format!("Failed to create DompicStudio folder: {}", e))?;
        let (presets_dir, wavetables_dir, standalone_dir) = ensure_dompicwave_subdirs(&root)?;
        let effects_dir = ensure_effects_dir(&root)?;
        let projects_dir = ensure_projects_dir(&root)?;

        let cfg_path = library_config_file(&app)?;
        fs::write(&cfg_path, root.to_string_lossy().as_bytes())
            .map_err(|e| format!("Failed to save DompicStudio path: {}", e))?;

        Ok(serde_json::json!({
            "isDesktop": true,
            "configured": true,
            "rootPath": root.to_string_lossy(),
            "presetsDir": presets_dir.to_string_lossy(),
            "wavetablesDir": wavetables_dir.to_string_lossy(),
            "standaloneDir": standalone_dir.to_string_lossy(),
            "effectsDir": effects_dir.to_string_lossy(),
            "projectsDir": projects_dir.to_string_lossy(),
            "suggestedParentDir": default_suggested_parent(&app)
        }))
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

fn read_json_dir(dir: &Path) -> Result<Vec<String>, String> {
    let mut items = Vec::new();
    if !dir.exists() {
        return Ok(items);
    }
    let entries = fs::read_dir(dir).map_err(|e| format!("Failed to read folder: {}", e))?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() {
            if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
                if ext.eq_ignore_ascii_case("json") {
                    if let Ok(content) = fs::read_to_string(&path) {
                        items.push(content);
                    }
                }
            }
        }
    }
    Ok(items)
}

#[tauri::command]
async fn dompic_list_wave_presets(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(root) = resolve_studio_root(&app) else {
            return Ok(Vec::new());
        };
        let (presets_dir, _, _) = ensure_dompicwave_subdirs(&root)?;
        read_json_dir(&presets_dir)
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

#[tauri::command]
async fn dompic_save_wave_preset(app: tauri::AppHandle, name: String, json_content: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = resolve_studio_root(&app)
            .ok_or_else(|| "DompicStudio folder has not been created yet.".to_string())?;
        let (presets_dir, _, _) = ensure_dompicwave_subdirs(&root)?;
        let safe = sanitize_stem(&name);
        let target = presets_dir.join(format!("{}.json", safe));
        fs::write(&target, json_content.as_bytes())
            .map_err(|e| format!("Failed to save preset file: {}", e))?;
        Ok(target.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

#[tauri::command]
async fn dompic_delete_wave_preset(app: tauri::AppHandle, name: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(root) = resolve_studio_root(&app) else {
            return Ok(());
        };
        let (presets_dir, _, _) = ensure_dompicwave_subdirs(&root)?;
        let safe = sanitize_stem(&name);
        let target = presets_dir.join(format!("{}.json", safe));
        if target.exists() {
            fs::remove_file(&target).map_err(|e| format!("Failed to delete preset: {}", e))?;
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

#[tauri::command]
async fn dompic_list_wave_wavetables(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(root) = resolve_studio_root(&app) else {
            return Ok(Vec::new());
        };
        let (_, wavetables_dir, _) = ensure_dompicwave_subdirs(&root)?;
        read_json_dir(&wavetables_dir)
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

#[tauri::command]
async fn dompic_save_wave_wavetable(app: tauri::AppHandle, name: String, json_content: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = resolve_studio_root(&app)
            .ok_or_else(|| "DompicStudio folder has not been created yet.".to_string())?;
        let (_, wavetables_dir, _) = ensure_dompicwave_subdirs(&root)?;
        let safe = sanitize_stem(&name);
        let target = wavetables_dir.join(format!("{}.json", safe));
        fs::write(&target, json_content.as_bytes())
            .map_err(|e| format!("Failed to save wavetable file: {}", e))?;
        Ok(target.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

#[tauri::command]
async fn dompic_delete_wave_wavetable(app: tauri::AppHandle, name: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(root) = resolve_studio_root(&app) else {
            return Ok(());
        };
        let (_, wavetables_dir, _) = ensure_dompicwave_subdirs(&root)?;
        let safe = sanitize_stem(&name);
        let target = wavetables_dir.join(format!("{}.json", safe));
        if target.exists() {
            fs::remove_file(&target).map_err(|e| format!("Failed to delete wavetable: {}", e))?;
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

#[tauri::command]
async fn dompic_list_track_fx_presets(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(root) = resolve_studio_root(&app) else {
            return Ok(Vec::new());
        };
        let effects_dir = ensure_effects_dir(&root)?;
        read_json_dir(&effects_dir)
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

#[tauri::command]
async fn dompic_save_track_fx_preset(app: tauri::AppHandle, name: String, json_content: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = resolve_studio_root(&app)
            .ok_or_else(|| "DompicStudio folder has not been created yet.".to_string())?;
        let effects_dir = ensure_effects_dir(&root)?;
        let safe = sanitize_stem(&name);
        let target = effects_dir.join(format!("{}.json", safe));
        fs::write(&target, json_content.as_bytes())
            .map_err(|e| format!("Failed to save Effects preset file: {}", e))?;
        Ok(target.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

#[tauri::command]
async fn dompic_delete_track_fx_preset(app: tauri::AppHandle, name: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(root) = resolve_studio_root(&app) else {
            return Ok(());
        };
        let effects_dir = ensure_effects_dir(&root)?;
        let safe = sanitize_stem(&name);
        let target = effects_dir.join(format!("{}.json", safe));
        if target.exists() {
            fs::remove_file(&target).map_err(|e| format!("Failed to delete Effects preset: {}", e))?;
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

#[tauri::command]
async fn dompic_list_projects(app: tauri::AppHandle) -> Result<Vec<serde_json::Value>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(root) = resolve_studio_root(&app) else {
            return Ok(Vec::new());
        };
        let projects_dir = ensure_projects_dir(&root)?;
        let mut items = Vec::new();
        let entries = fs::read_dir(&projects_dir)
            .map_err(|e| format!("Failed to read Projects folder: {}", e))?;
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let is_dsp = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("dsp"))
                .unwrap_or(false);
            if !is_dsp {
                continue;
            }
            let Some(file_name) = path.file_name().and_then(|s| s.to_str()).map(|s| s.to_string()) else {
                continue;
            };
            let Ok(content) = fs::read_to_string(&path) else {
                continue;
            };
            let modified_ms = fs::metadata(&path)
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or_else(|| {
                    SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .map(|d| d.as_millis() as u64)
                        .unwrap_or(0)
                });
            items.push(serde_json::json!({
                "fileName": file_name,
                "content": content,
                "modifiedMs": modified_ms
            }));
        }
        Ok(items)
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

#[tauri::command]
async fn dompic_save_project(
    app: tauri::AppHandle,
    file_name: String,
    json_content: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = resolve_studio_root(&app)
            .ok_or_else(|| "DompicStudio folder has not been created yet.".to_string())?;
        let projects_dir = ensure_projects_dir(&root)?;
        let safe_name = sanitize_dsp_filename(&file_name);
        let target = projects_dir.join(&safe_name);
        fs::write(&target, json_content.as_bytes())
            .map_err(|e| format!("Failed to save .dsp project file: {}", e))?;
        Ok(safe_name)
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

#[tauri::command]
async fn dompic_rename_project(
    app: tauri::AppHandle,
    old_file_name: String,
    new_file_name: String,
    json_content: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = resolve_studio_root(&app)
            .ok_or_else(|| "DompicStudio folder has not been created yet.".to_string())?;
        let projects_dir = ensure_projects_dir(&root)?;
        let safe_old = sanitize_dsp_filename(&old_file_name);
        let safe_new = sanitize_dsp_filename(&new_file_name);
        let target_new = projects_dir.join(&safe_new);
        fs::write(&target_new, json_content.as_bytes())
            .map_err(|e| format!("Failed to save renamed .dsp project file: {}", e))?;
        if !safe_old.eq_ignore_ascii_case(&safe_new) {
            let target_old = projects_dir.join(&safe_old);
            if target_old.exists() {
                let _ = fs::remove_file(&target_old);
            }
        }
        Ok(safe_new)
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

#[tauri::command]
async fn dompic_delete_project(app: tauri::AppHandle, file_name: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(root) = resolve_studio_root(&app) else {
            return Ok(());
        };
        let projects_dir = ensure_projects_dir(&root)?;
        let safe_name = sanitize_dsp_filename(&file_name);
        let target = projects_dir.join(&safe_name);
        if target.exists() {
            fs::remove_file(&target).map_err(|e| format!("Failed to delete .dsp project file: {}", e))?;
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

#[tauri::command]
async fn dompic_load_wave_theme(app: tauri::AppHandle) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(root) = resolve_studio_root(&app) {
            let theme_file = root.join("DompicWave").join("theme.json");
            if theme_file.exists() {
                if let Ok(content) = fs::read_to_string(&theme_file) {
                    return Ok(Some(content));
                }
            }
        }
        if let Ok(cfg_dir) = app.path().app_config_dir() {
            let fallback = cfg_dir.join("dompic_wave_theme.json");
            if fallback.exists() {
                if let Ok(content) = fs::read_to_string(&fallback) {
                    return Ok(Some(content));
                }
            }
        }
        Ok(None)
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

#[tauri::command]
async fn dompic_save_wave_theme(app: tauri::AppHandle, json_content: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Ok(cfg_dir) = app.path().app_config_dir() {
            let _ = fs::create_dir_all(&cfg_dir);
            let _ = fs::write(cfg_dir.join("dompic_wave_theme.json"), json_content.as_bytes());
        }
        if let Some(root) = resolve_studio_root(&app) {
            let _ = ensure_dompicwave_subdirs(&root)?;
            let theme_file = root.join("DompicWave").join("theme.json");
            fs::write(&theme_file, json_content.as_bytes())
                .map_err(|e| format!("Failed to save theme file: {}", e))?;
            return Ok(theme_file.to_string_lossy().to_string());
        }
        Ok(String::new())
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    if !src.exists() {
        return Ok(());
    }
    fs::create_dir_all(dst).map_err(|e| format!("Failed to create directory: {}", e))?;
    for entry in fs::read_dir(src).map_err(|e| format!("Failed to read directory: {}", e))?.flatten() {
        let from = entry.path();
        let to = dst.join(entry.file_name());
        if from.is_dir() {
            copy_dir_recursive(&from, &to)?;
        } else {
            fs::copy(&from, &to).map_err(|e| format!("Failed to copy file: {}", e))?;
        }
    }
    Ok(())
}

fn resolve_bundled_samples_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(res_dir) = app.path().resource_dir() {
        candidates.push(res_dir.join("resources").join("DompicStudio"));
        candidates.push(res_dir.join("DompicStudio"));
    }
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(dir) = exe_path.parent() {
            candidates.push(dir.join("resources").join("DompicStudio"));
            candidates.push(dir.join("DompicStudio"));
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("src-tauri").join("resources").join("DompicStudio"));
        candidates.push(cwd.join("resources").join("DompicStudio"));
    }
    candidates.into_iter().find(|p| p.exists() && p.is_dir())
}

fn is_audio_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|ext| matches!(ext.to_ascii_lowercase().as_str(), "wav" | "mp3" | "ogg" | "flac" | "m4a"))
        .unwrap_or(false)
}

fn parse_wav_duration_sec(path: &Path) -> f64 {
    let Ok(bytes) = fs::read(path) else {
        return 0.0;
    };
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return 0.0;
    }
    let mut offset = 12usize;
    let mut byte_rate = 0u32;
    let mut data_size = 0u32;
    while offset + 8 <= bytes.len() {
        let chunk_id = &bytes[offset..offset + 4];
        let chunk_size = u32::from_le_bytes([
            bytes[offset + 4],
            bytes[offset + 5],
            bytes[offset + 6],
            bytes[offset + 7],
        ]);
        offset += 8;
        if chunk_id == b"fmt " && chunk_size >= 12 && offset + 12 <= bytes.len() {
            byte_rate = u32::from_le_bytes([
                bytes[offset + 8],
                bytes[offset + 9],
                bytes[offset + 10],
                bytes[offset + 11],
            ]);
        } else if chunk_id == b"data" {
            data_size = chunk_size;
            break;
        }
        let step = chunk_size as usize + (chunk_size as usize % 2);
        if offset.saturating_add(step) > bytes.len() {
            break;
        }
        offset += step;
    }
    if byte_rate > 0 && data_size > 0 {
        (data_size as f64) / (byte_rate as f64)
    } else {
        0.0
    }
}

fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((input.len() + 2) / 3 * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 { TABLE[((n >> 6) & 63) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[(n & 63) as usize] as char } else { '=' });
    }
    out
}

fn collect_bundled_samples(base: &Path, current: &Path, out: &mut Vec<serde_json::Value>) {
    let Ok(entries) = fs::read_dir(current) else {
        return;
    };
    let mut paths: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
    paths.sort();
    for path in paths {
        if path.is_dir() {
            collect_bundled_samples(base, &path, out);
        } else if path.is_file() && is_audio_extension(&path) {
            let Ok(rel) = path.strip_prefix(base) else {
                continue;
            };
            let rel_posix = rel
                .components()
                .map(|c| c.as_os_str().to_string_lossy().to_string())
                .collect::<Vec<_>>()
                .join("/");
            let Some(file_name) = path.file_name().and_then(|s| s.to_str()).map(|s| s.to_string()) else {
                continue;
            };
            let parent_rel = rel
                .parent()
                .map(|p| {
                    p.components()
                        .map(|c| c.as_os_str().to_string_lossy().to_string())
                        .collect::<Vec<_>>()
                        .join("/")
                })
                .unwrap_or_default();
            let folder = if parent_rel.is_empty() {
                "DompicStudio".to_string()
            } else {
                format!("DompicStudio/{}", parent_rel)
            };
            let size_bytes = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
            let duration_sec = if path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("wav"))
                .unwrap_or(false)
            {
                parse_wav_duration_sec(&path)
            } else {
                0.0
            };
            let mime_type = match path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
                "mp3" => "audio/mpeg",
                "ogg" => "audio/ogg",
                "flac" => "audio/flac",
                "m4a" => "audio/mp4",
                _ => "audio/wav",
            };
            out.push(serde_json::json!({
                "id": format!("builtin:{}", rel_posix),
                "name": file_name,
                "folder": folder,
                "bundledRelPath": rel_posix,
                "sizeBytes": size_bytes,
                "durationSec": duration_sec,
                "mimeType": mime_type,
                "builtIn": true
            }));
        }
    }
}

#[tauri::command]
async fn dompic_list_bundled_samples(app: tauri::AppHandle) -> Result<Vec<serde_json::Value>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = Vec::new();
        if let Some(base) = resolve_bundled_samples_dir(&app) {
            collect_bundled_samples(&base, &base, &mut out);
        }
        Ok(out)
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

#[tauri::command]
async fn dompic_read_bundled_sample(app: tauri::AppHandle, rel_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let trimmed = rel_path.trim().replace('\\', "/");
        if trimmed.is_empty()
            || trimmed.starts_with('/')
            || trimmed.contains(':')
            || trimmed.split('/').any(|seg| seg.is_empty() || seg == "." || seg == "..")
        {
            return Err("Invalid bundled sample path.".into());
        }
        let base = resolve_bundled_samples_dir(&app)
            .ok_or_else(|| "Bundled DompicStudio samples folder was not found.".to_string())?;
        let candidate = base.join(&trimmed);
        if !candidate.is_file() || !is_audio_extension(&candidate) {
            return Err("Bundled sample file not found.".into());
        }
        let canon_base = fs::canonicalize(&base).map_err(|e| format!("Path error: {}", e))?;
        let canon_file = fs::canonicalize(&candidate).map_err(|e| format!("Path error: {}", e))?;
        if !canon_file.starts_with(&canon_base) {
            return Err("Access denied outside bundled samples folder.".into());
        }
        let bytes = fs::read(&canon_file).map_err(|e| format!("Failed to read bundled sample: {}", e))?;
        Ok(base64_encode(&bytes))
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

#[tauri::command]
async fn dompic_export_standalone(
    app: tauri::AppHandle,
    name: String,
    preset_json: String,
    standalone_html: String,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = resolve_studio_root(&app)
            .ok_or_else(|| "FOLDER_NOT_CONFIGURED".to_string())?;
        let (presets_dir, _, standalone_dir) = ensure_dompicwave_subdirs(&root)?;
        let safe = sanitize_stem(&name);

        let html_path = standalone_dir.join(format!("{} - DompicWAVE Standalone.html", safe));
        let patch_path = standalone_dir.join(format!("{}.dompicwave", safe));
        let preset_path = presets_dir.join(format!("{}.json", safe));

        fs::write(&html_path, standalone_html.as_bytes())
            .map_err(|e| format!("Failed to write standalone HTML synth: {}", e))?;
        fs::write(&patch_path, preset_json.as_bytes())
            .map_err(|e| format!("Failed to write standalone patch: {}", e))?;
        let _ = fs::write(&preset_path, preset_json.as_bytes());

        // If native JUCE Standalone EXE or VST3 bundle exists alongside the app or repo build, copy into Standalone folder
        let mut native_copied: Vec<String> = Vec::new();
        let mut search_bases: Vec<PathBuf> = Vec::new();
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                search_bases.push(dir.to_path_buf());
                search_bases.push(dir.join("plugins").join("dompicwave"));
            }
        }
        if let Ok(res_dir) = app.path().resource_dir() {
            search_bases.push(res_dir.clone());
            search_bases.push(res_dir.join("plugins").join("dompicwave"));
        }
        if let Ok(cwd) = std::env::current_dir() {
            search_bases.push(cwd.join("plugins").join("dompicwave").join("build").join("DompicWAVE_artefacts").join("Release"));
            search_bases.push(cwd.join("plugins").join("dompicwave").join("build").join("DompicWAVE_artefacts").join("Debug"));
        }

        for base in search_bases {
            let exe_cand = base.join("Standalone").join("DompicWAVE.exe");
            if exe_cand.is_file() {
                let dst = standalone_dir.join("DompicWAVE.exe");
                if fs::copy(&exe_cand, &dst).is_ok() {
                    native_copied.push(dst.to_string_lossy().to_string());
                    break;
                }
            }
        }

        for base in [
            app.path().resource_dir().ok(),
            std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.to_path_buf())),
            std::env::current_dir().ok().map(|d| d.join("plugins").join("dompicwave").join("build").join("DompicWAVE_artefacts").join("Release")),
        ]
        .into_iter()
        .flatten()
        {
            let vst_cand = base.join("VST3").join("DompicWAVE.vst3");
            if vst_cand.exists() {
                let dst = standalone_dir.join("DompicWAVE.vst3");
                if copy_dir_recursive(&vst_cand, &dst).is_ok() {
                    native_copied.push(dst.to_string_lossy().to_string());
                    break;
                }
            }
        }

        Ok(serde_json::json!({
            "standaloneDir": standalone_dir.to_string_lossy(),
            "htmlPath": html_path.to_string_lossy(),
            "patchPath": patch_path.to_string_lossy(),
            "presetPath": preset_path.to_string_lossy(),
            "nativeCopied": native_copied
        }))
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

#[tauri::command]
fn install_latest_update(app: tauri::AppHandle, url: String) -> Result<(), String> {
    if !url.starts_with("https://github.com/Dompinator/DompicStudio/") {
        return Err("Invalid update URL".into());
    }

    let temp_installer = std::env::temp_dir().join("DompicSTUDIO-Setup.exe");
    let temp_str = temp_installer.to_string_lossy().to_string();

    let status = Command::new("curl.exe")
        .args(["-L", "-f", "-sS", "-o", &temp_str, &url])
        .status()
        .map_err(|e| format!("Failed to launch curl.exe: {}", e))?;

    if !status.success() || !temp_installer.exists() {
        return Err("Failed to download the latest installer from GitHub.".into());
    }

    if let Some(guard) = app.try_state::<SidecarGuard>() {
        if let Ok(mut lock) = guard.0.lock() {
            if let Some(mut child) = lock.take() {
                let _ = child.kill();
            }
        }
    }

    Command::new(&temp_installer)
        .args(["/S"])
        .spawn()
        .map_err(|e| format!("Failed to launch installer: {}", e))?;

    app.exit(0);
    Ok(())
}

#[tauri::command]
fn uninstall_app(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(guard) = app.try_state::<SidecarGuard>() {
        if let Ok(mut lock) = guard.0.lock() {
            if let Some(mut child) = lock.take() {
                let _ = child.kill();
            }
        }
    }

    let exe_path = std::env::current_exe()
        .map_err(|e| format!("Could not resolve install directory: {}", e))?;
    let install_dir = exe_path
        .parent()
        .ok_or_else(|| "Could not find parent install directory.".to_string())?;

    let uninstaller = install_dir.join("uninstall.exe");
    if !uninstaller.exists() {
        return Err("Uninstaller (uninstall.exe) was not found in the install folder. You can uninstall via Windows Settings > Apps.".into());
    }

    Command::new(&uninstaller)
        .spawn()
        .map_err(|e| format!("Failed to start uninstaller: {}", e))?;

    app.exit(0);
    Ok(())
}

#[tauri::command]
async fn check_for_update() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let url = "https://github.com/Dompinator/DompicStudio/releases/latest/download/version.json";
        let mut cmd = Command::new("curl.exe");
        cmd.args(["-L", "-f", "-sS", "--max-time", "6", url]);
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let output = cmd
            .output()
            .map_err(|e| format!("Failed to launch curl.exe: {}", e))?;

        if !output.status.success() {
            return Err("Could not fetch version.json from GitHub Releases.".into());
        }

        String::from_utf8(output.stdout).map_err(|e| format!("Invalid UTF-8 in version.json: {}", e))
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

#[tauri::command]
fn get_client_origin(window: tauri::WebviewWindow) -> Result<serde_json::Value, String> {
    let pos = window
        .inner_position()
        .map_err(|e| format!("Failed to read window position: {}", e))?;
    let scale = window.scale_factor().unwrap_or(1.0);
    let focused = window.is_focused().unwrap_or(true);
    let minimized = window.is_minimized().unwrap_or(false);
    Ok(serde_json::json!({
        "x": pos.x as f64 / scale,
        "y": pos.y as f64 / scale,
        "scale": scale,
        "focused": focused,
        "minimized": minimized
    }))
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            check_for_update,
            install_latest_update,
            uninstall_app,
            get_client_origin,
            dompic_get_library_status,
            dompic_pick_folder,
            dompic_set_library_root,
            dompic_list_wave_presets,
            dompic_save_wave_preset,
            dompic_delete_wave_preset,
            dompic_list_wave_wavetables,
            dompic_save_wave_wavetable,
            dompic_delete_wave_wavetable,
            dompic_list_track_fx_presets,
            dompic_save_track_fx_preset,
            dompic_delete_track_fx_preset,
            dompic_list_projects,
            dompic_save_project,
            dompic_rename_project,
            dompic_delete_project,
            dompic_load_wave_theme,
            dompic_save_wave_theme,
            dompic_export_standalone,
            dompic_list_bundled_samples,
            dompic_read_bundled_sample
        ])
        .setup(|app| {
            // Manage guard immediately, then spawn vst-host.exe on a background thread
            // so the main window appears immediately with zero startup freeze.
            app.manage(SidecarGuard(Mutex::new(None)));
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                if let Some(child) = spawn_vst_host(&handle) {
                    if let Some(guard) = handle.try_state::<SidecarGuard>() {
                        if let Ok(mut lock) = guard.0.lock() {
                            *lock = Some(child);
                        }
                    }
                }
            });

            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("DompicSTUDIO")
                .inner_size(1440.0, 860.0)
                .min_inner_size(1024.0, 640.0)
                .disable_drag_drop_handler()
                .on_new_window(|url, _features| {
                    let allowed = match url.scheme() {
                        "https" | "about" => true,
                        "http" => matches!(
                            url.host_str(),
                            Some("localhost" | "127.0.0.1" | "tauri.localhost")
                        ),
                        _ => false,
                    };
                    if allowed {
                        NewWindowResponse::Allow
                    } else {
                        NewWindowResponse::Deny
                    }
                })
                .build()?;

            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                if let Some(guard) = window.try_state::<SidecarGuard>() {
                    if let Ok(mut lock) = guard.0.lock() {
                        if let Some(mut child) = lock.take() {
                            let _ = child.kill();
                        }
                    }
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running DompicSTUDIO");
}
