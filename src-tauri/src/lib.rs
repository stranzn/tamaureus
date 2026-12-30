mod covers;
mod db;
#[cfg(windows)]
mod fullscreen_gap;
mod hotkeys;
mod media_controls;
mod models;
mod playback_queue;
mod player;
mod user_config;
mod utils;
mod waveform;
mod window;

use crate::player::AudioPlayer;
use tauri::webview::PageLoadEvent;
use tauri::Manager;
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
use tauri_plugin_window_state::StateFlags;

// about something that happened while the app was starting
fn tell(app: &tauri::AppHandle, title: &str, text: String, kind: MessageDialogKind, quit: bool) {
    let mut message = app.dialog().message(text).title(title).kind(kind);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show(); // the page may still be loading
        message = message.parent(&window);
    }
    let app = app.clone();
    std::thread::spawn(move || {
        message.blocking_show();
        if quit {
            app.exit(1);
        }
    });
}

async fn open_library(
    path: &std::path::Path,
) -> Result<(models::AppState, Option<std::path::PathBuf>), String> {
    let library = db::open::open_library(path).await?;
    let queue = playback_queue::AppQueue::load(&library.db).await.map_err(|e| e.to_string())?;
    let state = models::AppState {
        db: library.db,
        queue: std::sync::Arc::new(tokio::sync::Mutex::new(queue)),
    };
    Ok((state, library.set_aside))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();

    #[cfg(windows)]
    media_controls::identify(&context.config().identifier);

    // macOS puts its own window buttons on top of our title bar. A window without decorations
    // also can't be asked there whether it's maximized without resizing it, see title-bar.tsx
    #[cfg(target_os = "macos")]
    for window in &mut context.config_mut().app.windows {
        window.decorations = true;
        window.title_bar_style = tauri::TitleBarStyle::Overlay;
        window.hidden_title = true;
        // Otherwise macOS stops the page a few minutes after the window is hidden, and with it
        // the media keys and the next song
        window.background_throttling =
            Some(tauri::utils::config::BackgroundThrottlingPolicy::Disabled);
        // in the middle of the title bar's height
        window.traffic_light_position =
            Some(tauri::utils::config::LogicalPosition { x: 18.0, y: 26.0 });
    }

    let builder = tauri::Builder::default()
        // First, so a second Tamaureus stops here: the two would delete each other's downloads
        // and play at the same time
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| window::show(app)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(StateFlags::POSITION | StateFlags::SIZE | StateFlags::MAXIMIZED)
                .build(),
        )
        .register_asynchronous_uri_scheme_protocol(covers::SCHEME, covers::serve)
        // Hidden until then, so it's never seen empty, or jumping to the size and place it had
        // last time
        .on_page_load(|webview, page| {
            if page.event() == PageLoadEvent::Finished {
                let _ = webview.window().show();
            }
        })
        .on_window_event(window::on_event);

    #[cfg(target_os = "macos")]
    let builder = builder.menu(window::menu).on_menu_event(|app, event| {
        use tauri::Emitter;
        if event.id() == "settings" {
            window::show(app);
            let _ = app.emit("open_settings", ());
        }
    });

    builder
        .manage(window::Closing::default())
        .manage(media_controls::NowPlaying::default())
        .manage(hotkeys::Hotkeys::default())
        .setup(|app| {
            #[cfg(windows)]
            if let Some(window) = app.get_webview_window("main") {
                fullscreen_gap::fix(&window);
            }

            let path = app.path().app_local_data_dir()?.join("tamaureus.db");
            let (state, set_aside) = match tauri::async_runtime::block_on(open_library(&path)) {
                Ok(library) => library,
                Err(e) => {
                    let text = format!("{e}\n\nThe library is in {}", path.display());
                    let title = "Tamaureus can't open your library";
                    tell(app.handle(), title, text, MessageDialogKind::Error, true);
                    return Ok(());
                }
            };
            if let Some(backup) = set_aside {
                let text = format!(
                    "Your library was made by an older version of Tamaureus, and this one can't \
                     read it. You start with an empty library.\n\nYour songs are still in your \
                     music folder. The old library is kept in {}",
                    backup.display()
                );
                tell(app.handle(), "New library", text, MessageDialogKind::Info, false);
            }
            app.manage(state);

            media_controls::attach(app.handle());
            hotkeys::start(app.handle());
            #[cfg(target_os = "macos")]
            window::ask_before_quitting(app.handle());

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
                let library = handle.state::<models::AppState>();
                if let Err(e) = library.find_upload_years().await {
                    eprintln!("could not find the upload years of older downloads: {e}");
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
            db::find_same_song,
            db::number_album_songs,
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
            db::get_playlists_with_track,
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
            window::set_unfinished_downloads,
            window::toggle_popout,
            #[cfg(target_os = "macos")]
            window::show_window_buttons,
            media_controls::set_now_playing,
            media_controls::set_media_options,
            hotkeys::get_hotkeys,
            hotkeys::set_hotkey,
            hotkeys::pause_hotkeys,
            hotkeys::choose_desktop_hotkeys,
            // player functions
            player::play_track,
            player::load_track,
            player::pause,
            player::resume,
            player::stop_track,
            player::set_volume,
            player::seek_track,
            player::get_sound,
            // downloader functions
            utils::ytdlp_controller::get_download_dependencies,
            utils::ytdlp_controller::install_download_tool,
            utils::ytdlp_controller::check_ytdlp_update,
            utils::playlist_listing::list_playlist,
            utils::playlist_listing::find_downloaded_song,
            utils::download_track::download_song,
            utils::download_track::cancel_song_download,
            utils::download_track::confirm_track_import,
            utils::download_track::discard_pending_download,
            utils::download_track::load_downloads,
            utils::download_track::save_downloads,
        ])
        .build(context)
        .expect("error running tauri application")
        .run(|_app, _event| {
            // a click on the Dock icon
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                window::show(_app);
            }
        });
}
