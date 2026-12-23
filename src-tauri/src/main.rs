#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::process::{Child, Command};
use std::sync::Mutex;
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

fn spawn_vst_host(app: &tauri::App) -> Option<Child> {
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
            if let Ok(child) = Command::new(path).spawn() {
                return Some(child);
            }
        }
    }
    None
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

    // Stop the sidecar before launching the NSIS updater so files aren't locked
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
    // Stop sidecar so installer files are unlocked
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
fn check_for_update() -> Result<String, String> {
    let url = "https://github.com/Dompinator/DompicStudio/releases/latest/download/version.json";
    let output = Command::new("curl.exe")
        .args(["-L", "-f", "-sS", "--max-time", "10", url])
        .output()
        .map_err(|e| format!("Failed to launch curl.exe: {}", e))?;

    if !output.status.success() {
        return Err("Could not fetch version.json from GitHub Releases.".into());
    }

    String::from_utf8(output.stdout).map_err(|e| format!("Invalid UTF-8 in version.json: {}", e))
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
            get_client_origin
        ])
        .setup(|app| {
            let child = spawn_vst_host(app);
            app.manage(SidecarGuard(Mutex::new(child)));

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
