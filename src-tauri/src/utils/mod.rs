use std::fs;
use std::path::Path;
use tauri::AppHandle;
use crate::user_config::read_settings;

pub mod tag_reader;
pub mod tag_writer;
pub mod ytdlp_controller;
pub mod download_track;
pub mod playlist_listing;

#[allow(dead_code)]
#[tauri::command]
pub async fn move_file_to_dir(
    src_file: String,
    dest_dir: String,
) -> Result<String, String> {
    let src_path = std::path::Path::new(&src_file);
    let dest_dir_path = std::path::Path::new(&dest_dir);

    let filename = src_path
        .file_name()
        .ok_or_else(|| "Source path has no filename".to_string())?;

    let dest_path = dest_dir_path.join(filename);

    // return early if paths are the same
    if src_path == dest_path {
        return Ok(dest_path.to_string_lossy().into_owned());
    }

    tokio::fs::rename(src_path, &dest_path)
        .await
        .map_err(|e| format!("Failed to move file: {}", e))?;

    Ok(dest_path.to_string_lossy().into_owned())
}

#[allow(dead_code)]
#[tauri::command]
pub async fn read_file_as_base64(path: String) -> Result<String, String> {
    use base64::{Engine as _, engine::general_purpose};
    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    Ok(general_purpose::STANDARD.encode(&bytes))
}

#[allow(dead_code)]
#[tauri::command]
pub async fn delete_track_file(app: AppHandle, src_file: String) -> Result<String, String> {
    // defense in depth: even if the frontend forgets to gate this call,
    // refuse to delete anything unless the setting is actually enabled
    let settings = read_settings(&app);
    if !settings.delete_files_on_remove {
        return Err("deleting files on removal is disabled in settings".to_string());
    }
 
    let src_path = Path::new(&src_file);
 
    if !src_path.exists() {
        return Err(format!("file does not exist: {}", src_path.display()));
    }
 
    match fs::remove_file(src_path) {
        Ok(_) => {
            println!("successfully deleted {}", src_path.display());
            Ok(format!("deleted {}", src_path.display()))
        }
        Err(e) => {
            println!("failed to delete {}: {}", src_path.display(), e);
            Err(format!("failed to delete {}: {}", src_path.display(), e))
        }
    }
}

#[derive(serde::Serialize)]
pub struct MusicFolder {
    path: String,
    size: Option<u64>, // bytes, None = the folder isn't there or can't be read
}

// everything in the folder, also what isn't in the library. Links aren't followed
fn folder_size(dir: &Path) -> std::io::Result<u64> {
    let mut size = 0;
    for entry in fs::read_dir(dir)?.flatten() {
        // a file can disappear in the meantime, and a folder in it can be off limits
        let Ok(metadata) = entry.metadata() else { continue };
        size += if metadata.is_dir() {
            folder_size(&entry.path()).unwrap_or(0)
        } else {
            metadata.len()
        };
    }
    Ok(size)
}

// where the music is, and how much space it takes up
#[tauri::command]
pub async fn get_music_folder(app: AppHandle) -> Result<MusicFolder, String> {
    let dir = download_track::resolve_music_dir(&app)?;
    // can take a moment for a large folder
    tauri::async_runtime::spawn_blocking(move || MusicFolder {
        path: dir.to_string_lossy().into_owned(),
        size: folder_size(&dir).ok(),
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_size_of_a_folder_includes_the_folders_in_it() {
        let dir = std::env::temp_dir().join(format!("tamaureus-folder-size-{}", std::process::id()));
        fs::create_dir_all(dir.join("album/disc 2")).unwrap();
        assert_eq!(folder_size(&dir).unwrap(), 0);
        fs::write(dir.join("a.mp3"), [0; 1000]).unwrap();
        fs::write(dir.join("album/b.mp3"), [0; 200]).unwrap();
        fs::write(dir.join("album/disc 2/c.mp3"), [0; 30]).unwrap();
        assert_eq!(folder_size(&dir).unwrap(), 1230);
        fs::remove_dir_all(&dir).unwrap();
        assert!(folder_size(&dir).is_err());
    }
}
