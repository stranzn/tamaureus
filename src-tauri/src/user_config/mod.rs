use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager}; // Required for .path() extension trait

use crate::hotkeys;

#[derive(Serialize, Deserialize, Clone, Default)]
pub(crate) struct Settings {
    #[serde(default)]
    pub music_dir: String,
    #[serde(default)]
    pub delete_files_on_remove: bool,
    #[serde(default)]
    pub hotkeys: hotkeys::Wanted,
    // on Wayland, where the desktop has the keys: whether the user set them up
    #[serde(default)]
    pub desktop_hotkeys: bool,
}

// resolves the settings.txt path in app_config_dir, creating the dir if needed
fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    let config_dir = app
        .path()
        .app_config_dir()
        .map_err(|_| "Could not find config directory".to_string())?;

    if !config_dir.exists() {
        fs::create_dir_all(&config_dir).map_err(|e| e.to_string())?;
    }

    Ok(config_dir.join("settings.txt"))
}

// reads settings.txt. new format is json; if parsing fails, falls back to
// treating the whole file as a legacy plain music-dir path
pub(crate) fn read_settings(app: &AppHandle) -> Settings {
    let path = match settings_path(app) {
        Ok(p) => p,
        Err(_) => return Settings::default(),
    };

    match fs::read_to_string(&path) {
        Ok(contents) => match serde_json::from_str::<Settings>(&contents) {
            Ok(settings) => settings,
            Err(_) => Settings {
                music_dir: contents.trim().to_string(),
                ..Default::default()
            },
        },
        Err(_) => Settings::default(),
    }
}

fn write_settings(app: &AppHandle, settings: &Settings) -> Result<(), String> {
    let path = settings_path(app)?;
    let json = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| e.to_string())
}

// one at a time, or a change made in the meantime would be lost
pub(crate) fn update_settings(
    app: &AppHandle,
    change: impl FnOnce(&mut Settings),
) -> Result<(), String> {
    static UPDATING: Mutex<()> = Mutex::new(());
    let _updating = UPDATING.lock().unwrap();
    let mut settings = read_settings(app);
    change(&mut settings);
    write_settings(app, &settings)
}

#[tauri::command]
pub fn save_music_dir(app: AppHandle, path: String) -> Result<(), String> {
    update_settings(&app, |settings| settings.music_dir = path)
}

#[tauri::command]
pub fn load_music_dir(app: AppHandle) -> Option<String> {
    let settings = read_settings(&app);
    if settings.music_dir.is_empty() {
        None
    } else {
        Some(settings.music_dir)
    }
}

#[tauri::command]
pub fn save_delete_files_setting(app: AppHandle, enabled: bool) -> Result<(), String> {
    update_settings(&app, |settings| settings.delete_files_on_remove = enabled)
}

#[tauri::command]
pub fn load_settings(app: AppHandle) -> Settings {
    read_settings(&app)
}