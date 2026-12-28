// The media controls of Windows and macOS

use super::{send, Options, Playback, Song};
use souvlaki::{
    MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig,
    SeekDirection,
};
use tauri::AppHandle;
#[cfg(windows)]
use tauri::Manager;

const SEEK_STEP: f64 = 10.0; // seconds, when the system doesn't say how far

pub struct Controls(MediaControls);

impl Controls {
    // on the main thread
    pub fn new(app: &AppHandle) -> Result<Self, String> {
        #[cfg(windows)]
        let hwnd = {
            let window = app.get_webview_window("main").ok_or("there's no window")?;
            Some(window.hwnd().map_err(|e| e.to_string())?.0)
        };
        #[cfg(not(windows))]
        let hwnd = None;

        // the names are only for Linux
        let config = PlatformConfig { display_name: "Tamaureus", dbus_name: "tamaureus", hwnd };
        let mut controls = MediaControls::new(config).map_err(|e| e.to_string())?;
        let app = app.clone();
        controls.attach(move |event| on_event(&app, event)).map_err(|e| e.to_string())?;
        Ok(Self(controls))
    }

    pub fn set_song(&mut self, song: &Song) {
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
        let mut result = self.0.set_metadata(metadata.clone());
        if result.is_err() && metadata.cover_url.take().is_some() {
            result = self.0.set_metadata(metadata); // a cover it can't show
        }
        if let Err(e) = result {
            eprintln!("could not show the song in the media controls: {e}");
        }
    }

    pub fn set_playback(&mut self, playback: Playback) {
        let _ = self.0.set_playback(match playback {
            Playback::Stopped => MediaPlayback::Stopped,
            Playback::Paused(at) => MediaPlayback::Paused { progress: Some(MediaPosition(at)) },
            Playback::Playing(at) => MediaPlayback::Playing { progress: Some(MediaPosition(at)) },
        });
    }

    // the ones here don't have these
    pub fn set_options(&mut self, _options: Options) {}
}

fn on_event(app: &AppHandle, event: MediaControlEvent) {
    let by = |direction, seconds: f64| match direction {
        SeekDirection::Forward => ("seek_by", seconds),
        SeekDirection::Backward => ("seek_by", -seconds),
    };
    let (action, seconds) = match event {
        MediaControlEvent::Play => ("play", 0.0),
        MediaControlEvent::Pause | MediaControlEvent::Stop => ("pause", 0.0),
        MediaControlEvent::Toggle => ("toggle", 0.0),
        MediaControlEvent::Next => ("next", 0.0),
        MediaControlEvent::Previous => ("previous", 0.0),
        MediaControlEvent::Seek(direction) => by(direction, SEEK_STEP),
        MediaControlEvent::SeekBy(direction, by_time) => by(direction, by_time.as_secs_f64()),
        MediaControlEvent::SetPosition(position) => ("seek", position.0.as_secs_f64()),
        _ => return,
    };
    send(app, action, seconds);
}
