// Media keys, and the song in the system's "now playing". What a key does is up to the
// frontend, see playerStore.ts

use souvlaki::{
    MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig,
    SeekDirection,
};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::models::AppState;
use crate::utils::tag_reader::DEFAULT_COVER;

const SEEK_STEP: f64 = 10.0; // seconds, when the system doesn't say how far
// for the systems that don't count along. Programs on Linux ask for the position at any time
const REFRESH: Duration = Duration::from_secs(if cfg!(target_os = "linux") { 1 } else { 5 });

#[derive(Default)]
struct Song {
    title: String,
    artist: Option<String>,
    album: Option<String>,
    duration: Option<Duration>,
    cover: Option<String>, // url
}

struct Shown {
    controls: MediaControls,
    song: Option<Song>,
    playback: Option<(MediaPlayback, Instant)>, // what the system knows, and since when
}

#[derive(Default)]
pub struct NowPlaying {
    shown: Mutex<Option<Shown>>, // None = this system has no media controls
    requests: AtomicU64,
}

// what the macOS libraries make is only freed at the end of one of these
fn with_pool<T>(f: impl FnOnce() -> T) -> T {
    #[cfg(target_os = "macos")]
    return objc2::rc::autoreleasepool(|_| f());
    #[cfg(not(target_os = "macos"))]
    f()
}

impl Shown {
    fn send_song(&mut self) {
        let Some(song) = &self.song else { return };
        // Windows keeps what the song before had, unless there's something in its place
        let or_empty = |text: &'_ Option<String>| match text {
            None if cfg!(windows) => Some(String::new()),
            text => text.clone(),
        };
        let (artist, album) = (or_empty(&song.artist), or_empty(&song.album));
        let mut metadata = MediaMetadata {
            title: Some(&song.title),
            artist: artist.as_deref(),
            album: album.as_deref(),
            cover_url: song.cover.as_deref(),
            duration: song.duration,
        };
        let mut result = self.controls.set_metadata(metadata.clone());
        if result.is_err() && metadata.cover_url.take().is_some() {
            result = self.controls.set_metadata(metadata); // a cover it can't show
        }
        if let Err(e) = result {
            eprintln!("could not show the song in the media controls: {e}");
        }

        // the position went away with the song before
        if let Some((playback, at)) = self.playback.clone() {
            self.send_playback(match playback {
                MediaPlayback::Playing { progress: Some(p) } => MediaPlayback::Playing {
                    progress: Some(MediaPosition(p.0 + at.elapsed())),
                },
                other => other,
            });
        }
    }

    fn send_playback(&mut self, playback: MediaPlayback) {
        let _ = self.controls.set_playback(playback.clone());
        self.playback = Some((playback, Instant::now()));
    }
}

// the system counts along by itself, so it only has to hear about it when that's wrong
fn is_known(known: &MediaPlayback, since: Duration, now: &MediaPlayback) -> bool {
    let is_close = |a: Duration, b: Duration| a.abs_diff(b) < Duration::from_secs(1);
    match (known, now) {
        (MediaPlayback::Stopped, MediaPlayback::Stopped) => true,
        (
            MediaPlayback::Paused { progress: Some(a) },
            MediaPlayback::Paused { progress: Some(b) },
        ) => is_close(a.0, b.0),
        (
            MediaPlayback::Playing { progress: Some(a) },
            MediaPlayback::Playing { progress: Some(b) },
        ) => {
            // Windows and Linux don't count
            (cfg!(target_os = "macos") || since < REFRESH) && is_close(a.0 + since, b.0)
        }
        _ => false,
    }
}

impl NowPlaying {
    // called all the time by the audio thread, which shouldn't have to wait here
    pub fn update(&self, app: &AppHandle, playback: MediaPlayback) {
        let Ok(mut shown) = self.shown.try_lock() else { return };
        let Some(shown) = shown.as_mut() else { return };

        match &shown.playback {
            // Not before something plays: the media keys would stop working for another app
            // as soon as this one is opened
            None if !matches!(playback, MediaPlayback::Playing { .. }) => {}
            None => {
                with_pool(|| shown.send_playback(playback));
                // not here, as it opens the cover
                let app = app.clone();
                std::thread::spawn(move || {
                    if let Some(shown) = app.state::<NowPlaying>().shown.lock().unwrap().as_mut() {
                        with_pool(|| shown.send_song());
                    }
                });
            }
            Some((known, at)) if is_known(known, at.elapsed(), &playback) => {}
            Some(_) => with_pool(|| shown.send_playback(playback)),
        }
    }
}

fn on_event(app: &AppHandle, event: MediaControlEvent) {
    let by = |direction, seconds: f64| match direction {
        SeekDirection::Forward => ("seek_by", seconds),
        SeekDirection::Backward => ("seek_by", -seconds),
    };
    let action = match event {
        MediaControlEvent::Play => ("play", 0.0),
        MediaControlEvent::Pause | MediaControlEvent::Stop => ("pause", 0.0),
        MediaControlEvent::Toggle => ("toggle", 0.0),
        MediaControlEvent::Next => ("next", 0.0),
        MediaControlEvent::Previous => ("previous", 0.0),
        MediaControlEvent::Seek(direction) => by(direction, SEEK_STEP),
        MediaControlEvent::SeekBy(direction, by_time) => by(direction, by_time.as_secs_f64()),
        MediaControlEvent::SetPosition(position) => ("seek", position.0.as_secs_f64()),
        MediaControlEvent::Raise => return crate::window::show(app),
        MediaControlEvent::Quit => return crate::window::quit(app),
        _ => return,
    };
    let _ = app.emit("media_control", action);
}

// on the main thread. The app works without them, so a failure isn't one for the user
pub fn attach(app: &AppHandle) {
    #[cfg(windows)]
    let hwnd = match app.get_webview_window("main").map(|w| w.hwnd()) {
        Some(Ok(hwnd)) => Some(hwnd.0),
        _ => return,
    };
    #[cfg(not(windows))]
    let hwnd = None;

    let config = PlatformConfig { display_name: "Tamaureus", dbus_name: "tamaureus", hwnd };
    let handle = app.clone();
    let controls = MediaControls::new(config).and_then(|mut controls| {
        controls.attach(move |event| on_event(&handle, event))?;
        Ok(controls)
    });
    match controls {
        Ok(controls) => {
            *app.state::<NowPlaying>().shown.lock().unwrap() =
                Some(Shown { controls, song: None, playback: None });
        }
        Err(e) => eprintln!("no media controls: {e}"),
    }
}

// The system wants the cover as a file. A new name for every cover, as it remembers them
fn save_cover(dir: &Path, track_id: i64, data: &[u8], mime: &str) -> std::io::Result<PathBuf> {
    let ext = match mime {
        "image/png" => "png",
        "image/gif" => "gif",
        "image/webp" => "webp",
        _ => "jpg",
    };
    let path = dir.join(format!("{track_id}-{}.{ext}", data.len()));
    let _ = std::fs::remove_dir_all(dir); // the one before
    std::fs::create_dir_all(dir)?;
    std::fs::write(&path, data)?;
    Ok(path)
}

fn cover_url(path: &Path) -> Option<String> {
    // souvlaki takes the path as it is there
    #[cfg(windows)]
    return Some(format!("file://{}", path.display()));
    #[cfg(not(windows))]
    tauri::Url::from_file_path(path).ok().map(String::from)
}

type SongRow = (i64, String, Option<String>, Option<String>, Option<i64>, Option<Vec<u8>>, Option<String>);

// the song that's in the player. Also after its details were edited
#[tauri::command]
pub async fn set_now_playing(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<(), String> {
    let request = app.state::<NowPlaying>().requests.fetch_add(1, Ordering::SeqCst) + 1;
    let row: Option<SongRow> = sqlx::query_as(
        "SELECT t.id, t.title, t.artist_credit, al.title, t.duration_ms, aw.data, aw.mime
         FROM tracks t
         LEFT JOIN albums   al ON al.id = t.album_id
         LEFT JOIN artworks aw ON aw.id = t.artwork_id
         WHERE t.file_path = ?",
    )
    .bind(&path)
    .fetch_optional(&state.db)
    .await
    .map_err(|e| e.to_string())?;
    let Some((id, title, artist, album, duration_ms, cover, mime)) = row else { return Ok(()) };

    tauri::async_runtime::spawn_blocking(move || {
        let now_playing = app.state::<NowPlaying>();
        let mut shown = now_playing.shown.lock().unwrap();
        // another song in the meantime
        if now_playing.requests.load(Ordering::SeqCst) != request {
            return;
        }
        let Some(shown) = shown.as_mut() else { return };

        let (cover, mime) = match cover {
            None if cfg!(windows) => (Some(DEFAULT_COVER.to_vec()), Some("image/png".to_string())),
            cover => (cover, mime),
        };
        let cover = cover.and_then(|data| {
            let dir = app.path().app_cache_dir().ok()?.join("now-playing");
            cover_url(&save_cover(&dir, id, &data, mime.as_deref().unwrap_or("")).ok()?)
        });
        let filled = |text: Option<String>| text.filter(|t| !t.is_empty());
        shown.song = Some(Song {
            title,
            artist: filled(artist),
            album: filled(album),
            duration: duration_ms.filter(|ms| *ms > 0).map(|ms| Duration::from_millis(ms as u64)),
            cover,
        });
        if shown.playback.is_some() {
            with_pool(|| shown.send_song());
        }
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_system_only_hears_about_changes() {
        let at = |s| Some(MediaPosition(Duration::from_secs(s)));
        let playing = |s| MediaPlayback::Playing { progress: at(s) };
        let paused = |s| MediaPlayback::Paused { progress: at(s) };
        let after = Duration::from_secs;

        // shorter than REFRESH on every system
        let moment = Duration::from_millis(900);
        assert!(is_known(&playing(10), moment, &playing(11)));
        assert!(!is_known(&playing(10), moment, &playing(60))); // seeked
        assert!(!is_known(&playing(10), moment, &paused(11)));
        // only macOS counts along, the others have to hear it again
        let later = playing(10 + REFRESH.as_secs());
        assert_eq!(is_known(&playing(10), REFRESH, &later), cfg!(target_os = "macos"));
        assert!(is_known(&paused(10), after(100), &paused(10)));
        assert!(!is_known(&paused(10), after(1), &paused(30)));
        assert!(!is_known(&paused(10), after(1), &MediaPlayback::Stopped));
        assert!(is_known(&MediaPlayback::Stopped, after(1), &MediaPlayback::Stopped));
    }
}
