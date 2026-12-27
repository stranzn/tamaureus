mod engine;

use engine::{Engine, Event, Loaded};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::media_controls::NowPlaying;

pub enum AudioCommand {
    // `bool`: start playing it, or only have it ready
    Load(String, bool, Sender<Result<Loaded, String>>),
    Pause,
    Resume(Sender<Result<(), String>>),
    Stop,
    SetVolume(f32),
    Seek(f32),
    GetPosition(Sender<f32>),
    GetState(Sender<PlaybackState>),
}

#[derive(Clone, Copy, serde::Serialize)]
pub struct PlaybackState {
    pub is_paused: bool,
    pub is_empty: bool,
    pub volume: f32,
}

pub struct AudioPlayer {
    pub tx: Sender<AudioCommand>,
}

fn start_audio_thread(app_handle: AppHandle) -> Sender<AudioCommand> {
    let (tx, rx) = channel::<AudioCommand>();

    thread::spawn(move || {
        // Made here, and never used anywhere else: an audio output can't move to another thread.
        // The rest of the app sends commands
        let mut engine = Engine::new(Box::new(engine::Speakers));

        loop {
            // right away when there's a command. Otherwise often enough for the position on screen
            let wait = Duration::from_millis(if engine.is_playing() { 50 } else { 250 });
            let first = match rx.recv_timeout(wait) {
                Ok(command) => Some(command),
                Err(RecvTimeoutError::Timeout) => None,
                Err(RecvTimeoutError::Disconnected) => return,
            };
            for command in first.into_iter().chain(rx.try_iter()) {
                // before every command: one that uses an output that's gone would never finish
                engine.check_output();
                match command {
                    AudioCommand::Load(path, autoplay, reply) => {
                        let _ = reply.send(engine.load(path, autoplay));
                    }
                    AudioCommand::Pause => engine.pause(),
                    AudioCommand::Resume(reply) => {
                        let _ = reply.send(engine.resume());
                    }
                    AudioCommand::Stop => engine.stop(),
                    AudioCommand::SetVolume(volume) => engine.set_volume(volume),
                    AudioCommand::Seek(seconds) => engine.seek(seconds),
                    AudioCommand::GetPosition(reply) => {
                        let _ = reply.send(engine.position().as_secs_f32());
                    }
                    AudioCommand::GetState(reply) => {
                        let _ = reply.send(engine.state());
                    }
                }
            }

            let _ = match engine.tick() {
                Some(Event::Position(seconds, version)) => {
                    app_handle.emit("audio_position", (seconds, version))
                }
                Some(Event::Ended(version)) => app_handle.emit("track_ended", version),
                Some(Event::Interrupted) => app_handle.emit("playback_interrupted", ()),
                None => Ok(()),
            };
            app_handle.state::<NowPlaying>().update(&app_handle, engine.playback());
        }
    });

    tx
}

impl AudioPlayer {
    pub fn new(app_handle: AppHandle) -> Self {
        let tx = start_audio_thread(app_handle);
        Self { tx }
    }

    // sends a command and waits for its answer
    fn ask<T>(&self, command: impl FnOnce(Sender<T>) -> AudioCommand) -> Result<T, String> {
        let (reply_tx, reply_rx) = channel();
        let _ = self.tx.send(command(reply_tx));
        reply_rx.recv().map_err(|_| "Thread disconnected".to_string())
    }

    fn load(&self, path: String, autoplay: bool) -> Result<Loaded, String> {
        self.ask(|reply| AudioCommand::Load(path, autoplay, reply))?
    }
}

// Tauri commands
// `async`: opening a song or an audio output can take a moment, the window shouldn't freeze

#[tauri::command(async)]
pub fn play_track(path: String, player: State<'_, AudioPlayer>) -> Result<Loaded, String> {
    player.load(path, true)
}

#[tauri::command(async)]
pub fn load_track(path: String, player: State<'_, AudioPlayer>) -> Result<Loaded, String> {
    player.load(path, false)
}

#[tauri::command]
pub fn pause(player: State<'_, AudioPlayer>) {
    let _ = player.tx.send(AudioCommand::Pause);
}

// an error when there's nothing to play it on
#[tauri::command(async)]
pub fn resume(player: State<'_, AudioPlayer>) -> Result<(), String> {
    player.ask(AudioCommand::Resume)?
}

#[tauri::command]
pub fn stop_track(player: State<'_, AudioPlayer>) {
    let _ = player.tx.send(AudioCommand::Stop);
}

#[tauri::command]
pub fn set_volume(volume: f32, player: State<'_, AudioPlayer>) {
    let _ = player.tx.send(AudioCommand::SetVolume(volume));
}

#[tauri::command]
pub fn seek_track(seconds: f32, player: State<'_, AudioPlayer>) {
    let _ = player.tx.send(AudioCommand::Seek(seconds));
}

#[tauri::command(async)]
pub fn get_position(player: State<'_, AudioPlayer>) -> f32 {
    player.ask(AudioCommand::GetPosition).unwrap_or(0.0)
}

#[tauri::command(async)]
pub fn get_playback_state(player: State<'_, AudioPlayer>) -> PlaybackState {
    player.ask(AudioCommand::GetState).unwrap_or(PlaybackState {
        is_paused: true,
        is_empty: true,
        volume: 0.0,
    })
}
