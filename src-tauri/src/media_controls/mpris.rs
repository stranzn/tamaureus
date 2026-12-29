// The media controls on Linux: other programs ask for all of this over D-Bus, at any time. See
// https://specifications.freedesktop.org/mpris-spec/latest/

use super::{send, Options, Playback, Song, JUMP};
use crate::playback_queue::RepeatMode;
use mpris_server::zbus::{self, fdo};
use mpris_server::{
    LoopStatus, Metadata, PlaybackStatus, PlayerInterface, Property, RootInterface, Server,
    Signal, Time, TrackId,
};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::AppHandle;
use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};

struct Now {
    song: Option<Song>,
    playback: Playback,
    since: Instant, // when the playback was like that
    options: Options,
}

impl Now {
    fn position(&self) -> Duration {
        self.playback.after(self.since.elapsed()).position()
    }

    fn metadata(&self) -> Metadata {
        let mut metadata = Metadata::new();
        if let Some(song) = &self.song {
            metadata.set_trackid(track_id(song));
            metadata.set_title(Some(&song.title));
            metadata.set_artist(song.artist.as_ref().map(|artist| [artist]));
            metadata.set_album(song.album.as_ref());
            metadata.set_length(song.duration.map(to_time));
            metadata.set_art_url(song.cover.as_ref());
        }
        metadata
    }
}

fn track_id(song: &Song) -> Option<TrackId> {
    TrackId::try_from(format!("/com/tamaureus/app/track/{}", song.id)).ok()
}

fn to_time(duration: Duration) -> Time {
    Time::from_micros(duration.as_micros() as i64)
}

fn to_status(playback: Playback) -> PlaybackStatus {
    match playback {
        Playback::Stopped => PlaybackStatus::Stopped,
        Playback::Paused(_) => PlaybackStatus::Paused,
        Playback::Playing(_) => PlaybackStatus::Playing,
    }
}

fn to_loop_status(repeat: RepeatMode) -> LoopStatus {
    match repeat {
        RepeatMode::None => LoopStatus::None,
        RepeatMode::One => LoopStatus::Track,
        RepeatMode::All => LoopStatus::Playlist,
    }
}

// what the other programs have to be told, as they don't keep asking
enum Change {
    Properties(Vec<Property>),
    Position(Duration), // not where it would be by now
}

pub struct Controls {
    now: Arc<Mutex<Now>>,
    changes: UnboundedSender<Change>,
}

impl Controls {
    pub fn new(app: &AppHandle) -> Result<Self, String> {
        let now = Arc::new(Mutex::new(Now {
            song: None,
            playback: Playback::Stopped,
            since: Instant::now(),
            options: Options { volume: 1.0, shuffle: false, repeat: RepeatMode::None },
        }));
        let (changes, mut to_tell) = unbounded_channel();

        let player = Player { app: app.clone(), now: now.clone() };
        tauri::async_runtime::spawn(async move {
            let server = match Server::new("tamaureus", player).await {
                Ok(server) => server,
                Err(e) => return eprintln!("no media controls: {e}"),
            };
            while let Some(change) = to_tell.recv().await {
                let told = match change {
                    Change::Properties(properties) => server.properties_changed(properties).await,
                    Change::Position(position) => {
                        server.emit(Signal::Seeked { position: to_time(position) }).await
                    }
                };
                if let Err(e) = told {
                    eprintln!("could not update the media controls: {e}");
                }
            }
        });
        Ok(Self { now, changes })
    }

    // fails when there are no media controls, which was already said then
    fn tell(&self, change: Change) {
        let _ = self.changes.send(change);
    }

    pub fn set_song(&mut self, song: &Song) {
        let mut now = self.now.lock().unwrap();
        now.song = Some(song.clone());
        self.tell(Change::Properties(vec![Property::Metadata(now.metadata())]));
        // they expect a new song to start at 0
        self.tell(Change::Position(now.position()));
    }

    pub fn set_playback(&mut self, playback: Playback) {
        let mut now = self.now.lock().unwrap();
        let has_jumped = now.position().abs_diff(playback.position()) >= JUMP;
        let status = to_status(playback);
        let is_new = status != to_status(now.playback);
        now.playback = playback;
        now.since = Instant::now();

        if is_new {
            self.tell(Change::Properties(vec![Property::PlaybackStatus(status)]));
        }
        if has_jumped {
            self.tell(Change::Position(playback.position()));
        }
    }

    pub fn set_options(&mut self, options: Options) {
        let mut now = self.now.lock().unwrap();
        let before = std::mem::replace(&mut now.options, options);
        let mut changed = Vec::new();
        if options.volume != before.volume {
            changed.push(Property::Volume(options.volume));
        }
        if options.shuffle != before.shuffle {
            changed.push(Property::Shuffle(options.shuffle));
        }
        if options.repeat != before.repeat {
            changed.push(Property::LoopStatus(to_loop_status(options.repeat)));
        }
        if !changed.is_empty() {
            self.tell(Change::Properties(changed));
        }
    }
}

// answers the other programs
struct Player {
    app: AppHandle,
    now: Arc<Mutex<Now>>,
}

impl Player {
    fn send(&self, action: &str, value: f64) -> fdo::Result<()> {
        send(&self.app, action, value);
        Ok(())
    }

    // Already here and not only when the frontend has done it: they're told what it is right
    // after they changed it
    fn change(&self, change: impl FnOnce(&mut Options)) {
        change(&mut self.now.lock().unwrap().options);
    }
}

impl RootInterface for Player {
    async fn raise(&self) -> fdo::Result<()> {
        crate::window::show(&self.app);
        Ok(())
    }

    async fn quit(&self) -> fdo::Result<()> {
        crate::window::quit(&self.app);
        Ok(())
    }

    async fn can_quit(&self) -> fdo::Result<bool> {
        Ok(true)
    }

    async fn fullscreen(&self) -> fdo::Result<bool> {
        Ok(false)
    }

    async fn set_fullscreen(&self, _fullscreen: bool) -> zbus::Result<()> {
        Ok(())
    }

    async fn can_set_fullscreen(&self) -> fdo::Result<bool> {
        Ok(false)
    }

    async fn can_raise(&self) -> fdo::Result<bool> {
        Ok(true)
    }

    async fn has_track_list(&self) -> fdo::Result<bool> {
        Ok(false)
    }

    async fn identity(&self) -> fdo::Result<String> {
        Ok(self.app.package_info().name.clone())
    }

    // The name and icon come from the .desktop file that's called this. The installers name it
    // after the app
    async fn desktop_entry(&self) -> fdo::Result<String> {
        Ok(self.app.package_info().name.clone())
    }

    async fn supported_uri_schemes(&self) -> fdo::Result<Vec<String>> {
        Ok(Vec::new())
    }

    async fn supported_mime_types(&self) -> fdo::Result<Vec<String>> {
        Ok(Vec::new())
    }
}

impl PlayerInterface for Player {
    async fn next(&self) -> fdo::Result<()> {
        self.send("next", 0.0)
    }

    async fn previous(&self) -> fdo::Result<()> {
        self.send("previous", 0.0)
    }

    async fn pause(&self) -> fdo::Result<()> {
        self.send("pause", 0.0)
    }

    async fn play_pause(&self) -> fdo::Result<()> {
        self.send("toggle", 0.0)
    }

    async fn stop(&self) -> fdo::Result<()> {
        self.send("pause", 0.0)
    }

    async fn play(&self) -> fdo::Result<()> {
        self.send("play", 0.0)
    }

    async fn seek(&self, offset: Time) -> fdo::Result<()> {
        self.send("seek_by", offset.as_micros() as f64 / 1e6)
    }

    async fn set_position(&self, track_id: TrackId, position: Time) -> fdo::Result<()> {
        let is_in_song = match &self.now.lock().unwrap().song {
            // otherwise it was meant for the song before
            Some(song) if self::track_id(song).as_ref() == Some(&track_id) => {
                !position.is_negative() && song.duration.is_none_or(|end| position <= to_time(end))
            }
            _ => false,
        };
        if is_in_song {
            self.send("seek", position.as_micros() as f64 / 1e6)?;
        }
        Ok(())
    }

    async fn open_uri(&self, _uri: String) -> fdo::Result<()> {
        Err(fdo::Error::NotSupported("Tamaureus only plays its library".to_string()))
    }

    async fn playback_status(&self) -> fdo::Result<PlaybackStatus> {
        Ok(to_status(self.now.lock().unwrap().playback))
    }

    async fn loop_status(&self) -> fdo::Result<LoopStatus> {
        Ok(to_loop_status(self.now.lock().unwrap().options.repeat))
    }

    async fn set_loop_status(&self, loop_status: LoopStatus) -> zbus::Result<()> {
        let repeat = match loop_status {
            LoopStatus::None => RepeatMode::None,
            LoopStatus::Track => RepeatMode::One,
            LoopStatus::Playlist => RepeatMode::All,
        };
        self.change(|options| options.repeat = repeat);
        // the place in REPEAT_MODES in queueStore.ts
        Ok(self.send("repeat", repeat as u8 as f64)?)
    }

    async fn rate(&self) -> fdo::Result<f64> {
        Ok(1.0)
    }

    async fn set_rate(&self, _rate: f64) -> zbus::Result<()> {
        Ok(())
    }

    async fn shuffle(&self) -> fdo::Result<bool> {
        Ok(self.now.lock().unwrap().options.shuffle)
    }

    async fn set_shuffle(&self, shuffle: bool) -> zbus::Result<()> {
        self.change(|options| options.shuffle = shuffle);
        Ok(self.send("shuffle", if shuffle { 1.0 } else { 0.0 })?)
    }

    async fn metadata(&self) -> fdo::Result<Metadata> {
        Ok(self.now.lock().unwrap().metadata())
    }

    async fn volume(&self) -> fdo::Result<f64> {
        Ok(self.now.lock().unwrap().options.volume)
    }

    async fn set_volume(&self, volume: f64) -> zbus::Result<()> {
        if !volume.is_finite() {
            return Ok(());
        }
        // some go above 100%
        let percent = (volume * 100.0).round().clamp(0.0, 100.0);
        self.change(|options| options.volume = percent / 100.0);
        Ok(self.send("volume", percent)?)
    }

    async fn position(&self) -> fdo::Result<Time> {
        Ok(to_time(self.now.lock().unwrap().position()))
    }

    async fn minimum_rate(&self) -> fdo::Result<f64> {
        Ok(1.0)
    }

    async fn maximum_rate(&self) -> fdo::Result<f64> {
        Ok(1.0)
    }

    async fn can_go_next(&self) -> fdo::Result<bool> {
        Ok(true)
    }

    async fn can_go_previous(&self) -> fdo::Result<bool> {
        Ok(true)
    }

    async fn can_play(&self) -> fdo::Result<bool> {
        Ok(true)
    }

    async fn can_pause(&self) -> fdo::Result<bool> {
        Ok(true)
    }

    async fn can_seek(&self) -> fdo::Result<bool> {
        Ok(true)
    }

    async fn can_control(&self) -> fdo::Result<bool> {
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn controls() -> (Controls, tokio::sync::mpsc::UnboundedReceiver<Change>) {
        let (changes, told) = unbounded_channel();
        let now = Arc::new(Mutex::new(Now {
            song: None,
            playback: Playback::Stopped,
            since: Instant::now(),
            options: Options { volume: 1.0, shuffle: false, repeat: RepeatMode::None },
        }));
        (Controls { now, changes }, told)
    }

    #[test]
    fn other_programs_hear_about_jumps_and_not_about_every_second() {
        let (mut controls, mut told) = controls();
        let at = Duration::from_secs;

        controls.set_playback(Playback::Playing(at(0)));
        assert!(matches!(told.try_recv(), Ok(Change::Properties(p))
            if p == [Property::PlaybackStatus(PlaybackStatus::Playing)]));
        assert!(told.try_recv().is_err());

        controls.set_playback(Playback::Playing(Duration::from_millis(300)));
        assert!(told.try_recv().is_err());

        controls.set_playback(Playback::Playing(at(60)));
        assert!(matches!(told.try_recv(), Ok(Change::Position(p)) if p == at(60)));

        controls.set_playback(Playback::Paused(at(60)));
        assert!(matches!(told.try_recv(), Ok(Change::Properties(_))));
        assert!(told.try_recv().is_err());
    }

    #[test]
    fn the_position_goes_on_only_while_it_plays() {
        let (mut controls, _told) = controls();
        let minute = Duration::from_secs(60);
        let position_later = |controls: &Controls| {
            let mut now = controls.now.lock().unwrap();
            now.since = Instant::now().checked_sub(Duration::from_secs(5)).unwrap();
            now.position().as_secs()
        };
        controls.set_playback(Playback::Playing(minute));
        assert_eq!(position_later(&controls), 65);
        controls.set_playback(Playback::Paused(minute));
        assert_eq!(position_later(&controls), 60);
    }

    #[test]
    fn only_changed_options_are_told() {
        let (mut controls, mut told) = controls();
        let options = Options { volume: 0.5, shuffle: false, repeat: RepeatMode::All };
        controls.set_options(options);
        assert!(matches!(told.try_recv(), Ok(Change::Properties(p))
            if p == [Property::Volume(0.5), Property::LoopStatus(LoopStatus::Playlist)]));
        controls.set_options(options);
        assert!(told.try_recv().is_err());
    }
}
