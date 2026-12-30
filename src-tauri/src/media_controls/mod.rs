// Media keys, and the song in the system's "now playing". What a key does is up to the
// frontend, see playerStore.ts

// A module for each kind of system, both with a `Controls`
#[cfg(target_os = "linux")]
mod mpris;
#[cfg(not(target_os = "linux"))]
mod system;

#[cfg(target_os = "linux")]
use mpris::Controls;
#[cfg(not(target_os = "linux"))]
use system::Controls;

use std::mem::discriminant;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::models::AppState;
use crate::playback_queue::RepeatMode;

// for songs without one
const NO_COVER: &[u8] = include_bytes!("../../../public/default-cover.png");
// Windows doesn't count along
const REFRESH: Duration = Duration::from_secs(5);
// what's further from where it should be was a jump
const JUMP: Duration = Duration::from_secs(1);

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Playback {
    Stopped,
    // where in the song
    Paused(Duration),
    Playing(Duration),
}

impl Playback {
    // what became of it
    fn after(self, time: Duration) -> Self {
        match self {
            Playback::Playing(position) => Playback::Playing(position + time),
            other => other,
        }
    }

    fn position(self) -> Duration {
        match self {
            Playback::Stopped => Duration::ZERO,
            Playback::Paused(position) | Playback::Playing(position) => position,
        }
    }
}

#[derive(Clone)]
struct Song {
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    id: i64,
    title: String,
    artist: Option<String>,
    album: Option<String>,
    duration: Option<Duration>,
    cover: Option<String>, // url
}

// only the controls on Linux have these
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
#[derive(Clone, Copy)]
struct Options {
    volume: f64, // the slider, 0-1
    shuffle: bool,
    repeat: RepeatMode,
}

struct Shown {
    controls: Controls,
    song: Option<Song>,
    playback: Option<(Playback, Instant)>, // what the system knows, and since when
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
        self.controls.set_song(song);
        // the position went away with the song before
        if let Some((playback, at)) = self.playback {
            self.send_playback(playback.after(at.elapsed()));
        }
    }

    fn send_playback(&mut self, playback: Playback) {
        self.controls.set_playback(playback);
        self.playback = Some((playback, Instant::now()));
    }
}

// the system only has to hear about it when what it knows is wrong
fn is_known(known: Playback, since: Duration, now: Playback) -> bool {
    let needs_refresh = cfg!(windows) && matches!(now, Playback::Playing(_)) && since >= REFRESH;
    let distance = known.after(since).position().abs_diff(now.position());
    discriminant(&known) == discriminant(&now) && distance < JUMP && !needs_refresh
}

impl NowPlaying {
    // called all the time by the audio thread, which shouldn't have to wait here
    pub fn update(&self, app: &AppHandle, playback: Playback) {
        let Ok(mut shown) = self.shown.try_lock() else { return };
        let Some(shown) = shown.as_mut() else { return };

        match shown.playback {
            // Not before something plays: the media keys would stop working for another app
            // as soon as this one is opened
            None if !matches!(playback, Playback::Playing(_)) => {}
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
            Some((known, at)) if is_known(known, at.elapsed(), playback) => {}
            Some(_) => with_pool(|| shown.send_playback(playback)),
        }
    }
}

// what the user did there, for the frontend
pub(crate) fn send(app: &AppHandle, action: &str, value: f64) {
    let _ = app.emit("media_control", (action, value));
}

// Windows looks up the name and icon it shows with the song by this id, in the Start menu. The
// installers give their shortcut the same one. Before there's a window
#[cfg(windows)]
pub fn identify(id: &str) {
    use windows::{core::HSTRING, Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID};
    if let Err(e) = unsafe { SetCurrentProcessExplicitAppUserModelID(&HSTRING::from(id)) } {
        eprintln!("could not tell Windows which app this is: {e}");
    }
}

// on the main thread. The app works without them, so a failure isn't one for the user
pub fn attach(app: &AppHandle) {
    match Controls::new(app) {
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
            None if cfg!(windows) => (Some(NO_COVER.to_vec()), Some("image/png".to_string())),
            cover => (cover, mime),
        };
        let cover = cover.and_then(|data| {
            let dir = app.path().app_cache_dir().ok()?.join("now-playing");
            cover_url(&save_cover(&dir, id, &data, mime.as_deref().unwrap_or("")).ok()?)
        });
        let filled = |text: Option<String>| text.filter(|t| !t.is_empty());
        shown.song = Some(Song {
            id,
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

// The frontend has these, and only sends them on Linux
#[tauri::command]
pub fn set_media_options(
    volume: f64,
    shuffle: bool,
    repeat: String,
    now_playing: State<'_, NowPlaying>,
) -> Result<(), String> {
    let repeat =
        RepeatMode::parse(&repeat).ok_or_else(|| format!("invalid repeat mode: {repeat}"))?;
    if let Some(shown) = now_playing.shown.lock().unwrap().as_mut() {
        shown.controls.set_options(Options { volume, shuffle, repeat });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_system_only_hears_about_changes() {
        let playing = |s| Playback::Playing(Duration::from_secs(s));
        let paused = |s| Playback::Paused(Duration::from_secs(s));
        let after = Duration::from_secs;

        assert!(is_known(playing(10), after(3), playing(13)));
        assert!(!is_known(playing(10), after(3), playing(60))); // seeked
        assert!(!is_known(playing(10), after(3), paused(13)));
        // only Windows has to hear it again
        let later = playing(10 + REFRESH.as_secs());
        assert_eq!(is_known(playing(10), REFRESH, later), !cfg!(windows));
        assert!(is_known(paused(10), after(100), paused(10)));
        assert!(!is_known(paused(10), after(1), paused(30)));
        assert!(!is_known(paused(10), after(1), Playback::Stopped));
        assert!(is_known(Playback::Stopped, after(1), Playback::Stopped));
    }
}
