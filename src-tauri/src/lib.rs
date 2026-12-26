mod db;
mod models;
mod playback_queue;
mod player;
mod user_config;
mod utils;
mod waveform;

use crate::player::AudioPlayer;
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use std::str::FromStr;
use tauri::Manager;

fn get_db_path(app: &tauri::AppHandle) -> String {
    let path = app
        .path()
        .app_local_data_dir()
        .expect("Failed to get app data dir")
        .join("tamaureus.db");

    // Ensure directory exists
    if let Some(parent) = path.parent() {
    std::fs::create_dir_all(parent).expect("Failed to create data dir");
    }

    format!("sqlite://{}?mode=rwc", path.display())
}

/// Windows 11 rounds windows by 8px; the small variant is 4px, like the rest of the UI.
/// On Linux the page rounds itself, see "Window corners" in index.css
#[cfg(windows)]
fn use_small_window_corners(window: &tauri::WebviewWindow) {
    use windows::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUNDSMALL,
    };

    let Ok(hwnd) = window.hwnd() else { return };
    let corners = DWMWCP_ROUNDSMALL;

    // fails on Windows 10, which has square windows anyway
    let _ = unsafe {
        DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &corners as *const _ as *const std::ffi::c_void,
            std::mem::size_of_val(&corners) as u32,
        )
    };
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();

    // the corners the page rounds off have to show what's behind the window
    #[cfg(target_os = "linux")]
    for window in &mut context.config_mut().app.windows {
        window.transparent = true;
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            #[cfg(windows)]
            if let Some(window) = app.get_webview_window("main") {
                use_small_window_corners(&window);
            }

            let db_url = get_db_path(&app.handle());

            let connect_options = SqliteConnectOptions::from_str(&db_url)?
                .create_if_missing(true) // ← This guarantees file creation
                .journal_mode(sqlx::sqlite::SqliteJournalMode::Wal);

            let pool = tauri::async_runtime::block_on(
                SqlitePoolOptions::new()
                    .max_connections(10)
                    .connect_with(connect_options),
            )
            .expect("Failed to create DB pool");

            // Run migrations
            // temporarily commenting this out
            tauri::async_runtime::block_on(sqlx::migrate!().run(&pool))
                .expect("Failed to run migrations");

            let app_queue = tauri::async_runtime::block_on(
                crate::playback_queue::AppQueue::load(&pool),
            )
            .expect("Failed to load queue");

            let state = models::AppState {
                db: pool,
                queue: std::sync::Arc::new(tokio::sync::Mutex::new(app_queue)),
            };

            app.manage(state);

            // Manage audio player
            let audio_player = AudioPlayer::new(app.handle().clone());
            app.manage(audio_player);

            // running yt-dlp downloads, so they can be cancelled
            app.manage(utils::download_track::DownloadJobs::default());

            // clear leftovers from downloads interrupted by a previous shutdown/crash
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                if let Err(e) = utils::download_track::cleanup_download_dirs(&handle).await {
                    eprintln!("download cleanup failed: {e}");
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // database functions
            // artist functions
            db::artists::get_artists,
            db::artists::split_artist_credit,
            // album functions
            db::albums::get_albums,
            db::albums::get_album,
            db::albums::get_album_tracks,
            db::albums::find_album_match,
            // track functions
            db::get_tracks_with_names,
            db::get_track_details,
            db::get_track_fields,
            db::update_track,
            db::add_track,
            db::remove_track,
            waveform::get_waveform,
            // playlist functions
            db::get_playlist,
            db::get_playlists_with_previews,
            db::get_playlist_tracks,
            db::save_playlist,
            db::find_or_create_playlist,
            db::add_to_playlist,
            db::update_playlist,
            db::delete_playlist,
            db::set_playlist_pinned,
            // queue functions
            playback_queue::commands::queue_get,
            playback_queue::commands::queue_play,
            playback_queue::commands::queue_play_next,
            playback_queue::commands::queue_add,
            playback_queue::commands::queue_remove,
            playback_queue::commands::queue_move,
            playback_queue::commands::queue_clear,
            playback_queue::commands::queue_jump,
            playback_queue::commands::queue_advance,
            playback_queue::commands::queue_set_repeat,
            playback_queue::commands::queue_set_shuffle,
            // user config functions
            user_config::save_music_dir,
            user_config::load_music_dir,
            user_config::save_delete_files_setting,
            user_config::load_settings,
            // util functions
            utils::move_file_to_dir,
            utils::tag_reader::get_track_metadata,
            utils::read_file_as_base64,
            utils::delete_track_file,
            utils::get_music_folder,
            // player functions
            player::play_track,
            player::load_track,
            player::pause,
            player::resume,
            player::stop_track,
            player::set_volume,
            player::get_playback_state,
            player::seek_track,
            player::get_position,
            // downloader functions
            utils::ytdlp_controller::get_download_dependencies,
            utils::ytdlp_controller::install_download_tool,
            utils::ytdlp_controller::check_ytdlp_update,
            utils::playlist_listing::list_playlist,
            utils::download_track::download_song,
            utils::download_track::cancel_song_download,
            utils::download_track::confirm_track_import,
            utils::download_track::discard_pending_download,
        ])
        .run(context)
        .expect("error running tauri application");
}
