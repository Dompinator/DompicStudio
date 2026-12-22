#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::process::{Child, Command};
use std::sync::Mutex;
use tauri::Manager;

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
    let exe_dir = app.path().resource_dir().ok()?;
    let candidates = [
        exe_dir.join("vst-host.exe"),
        exe_dir.join("binaries").join("vst-host-x86_64-pc-windows-msvc.exe"),
        std::env::current_exe().ok()?.parent()?.join("vst-host.exe"),
    ];

    for path in candidates {
        if path.exists() {
            if let Ok(child) = Command::new(path).spawn() {
                return Some(child);
            }
        }
    }
    None
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let child = spawn_vst_host(app);
            app.manage(SidecarGuard(Mutex::new(child)));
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
