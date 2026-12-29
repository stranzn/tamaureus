// Plays one song at a time on the computer's audio output, and keeps working when that output
// is missing, unplugged or replaced

use lofty::file::AudioFile;
use rodio::cpal::traits::{DeviceTrait, HostTrait};
use rodio::cpal::{self, StreamError};
use rodio::decoder::symphonia::SeekError as DecoderSeekError;
use rodio::mixer::Mixer;
use rodio::source::SeekError;
use rodio::{Decoder, OutputStream, OutputStreamBuilder, Sink, Source};
use super::tap::{Tap, Tapped};
use crate::media_controls::Playback;
use std::fs::File;
use std::io::{BufReader, ErrorKind};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use symphonia::core::errors::{Error as SymphoniaError, SeekErrorKind};

const NO_OUTPUT: &str = "No audio output";

#[derive(Debug, Clone, serde::Serialize)]
pub struct Loaded {
    duration: f64, // seconds
    playing: bool, // false also when it should play, but there's nothing to play it on
    version: u32,  // see Engine
}

#[derive(Debug, PartialEq)]
pub enum Event {
    // seconds, and the version
    Position(f32, u32),
    // the version the song was loaded with
    Ended(u32),
    // paused, as the audio output is gone. The version
    Interrupted(u32),
}

// ---- output ----

// an output that hasn't asked for sound for this long is gone. Not all of them say so
const SILENCE: Duration = Duration::from_millis(if cfg!(test) { 500 } else { 2000 });

// plays nothing, and counts how often it's asked for it
struct Heartbeat(Arc<AtomicU64>);

impl Iterator for Heartbeat {
    type Item = f32;
    fn next(&mut self) -> Option<f32> {
        self.0.fetch_add(1, Ordering::Relaxed);
        Some(0.0)
    }
}

impl Source for Heartbeat {
    fn current_span_len(&self) -> Option<usize> {
        None
    }
    fn channels(&self) -> u16 {
        1
    }
    fn sample_rate(&self) -> u32 {
        1000
    }
    fn total_duration(&self) -> Option<Duration> {
        None
    }
}

pub struct Output {
    mixer: Mixer,
    stream: Option<OutputStream>, // plays for as long as it exists. None in tests
    device: Option<String>,
    failed: Arc<AtomicBool>,
    abandoned: Arc<AtomicBool>,
    opened: Instant,
    heartbeat: Arc<AtomicU64>,
    last_heartbeat: u64,
    last_check: Instant,
    silence: Duration,
}

impl Output {
    fn new(
        mixer: Mixer,
        stream: Option<OutputStream>,
        device: Option<String>,
        failed: Arc<AtomicBool>,
    ) -> Self {
        let heartbeat = Arc::new(AtomicU64::new(0));
        mixer.add(Heartbeat(heartbeat.clone()));
        Self {
            mixer,
            stream,
            device,
            failed,
            abandoned: Default::default(),
            opened: Instant::now(),
            heartbeat,
            last_heartbeat: 0,
            last_check: Instant::now(),
            silence: Duration::ZERO,
        }
    }

    fn is_gone(&mut self) -> bool {
        let heartbeat = self.heartbeat.load(Ordering::Relaxed);
        if heartbeat != self.last_heartbeat {
            self.last_heartbeat = heartbeat;
            self.silence = Duration::ZERO;
        } else {
            // at most a bit at a time: the computer may have been asleep in between
            self.silence += self.last_check.elapsed().min(Duration::from_millis(100));
        }
        self.last_check = Instant::now();
        self.failed.load(Ordering::SeqCst) || self.silence > SILENCE
    }

    // another one would be the same: it broke right away, or never played anything
    fn never_worked(&self) -> bool {
        self.opened.elapsed() < Duration::from_secs(1) || self.last_heartbeat == 0
    }

    // for one that's gone. On Linux, closing it can wait forever for its thread, which tries
    // again and again. That one is left behind, and stops at its next error, see Speakers
    fn abandon(mut self) {
        if cfg!(target_os = "linux") {
            self.abandoned.store(true, Ordering::SeqCst);
            std::mem::forget(self.stream.take());
        }
    }
}

// what there is to play on
pub trait Outputs {
    // the default one, or any other one that works
    fn open(&self) -> Option<Output>;
    fn default_device(&self) -> Option<String>;
    fn has_device(&self, name: &str) -> bool;
}

// on Windows, cpal panics when the device is removed in this moment
fn name_of(device: &cpal::Device) -> Option<String> {
    catch(|| device.name().ok()).flatten()
}

// the ones of this computer
pub struct Speakers;

impl Outputs for Speakers {
    fn open(&self) -> Option<Output> {
        let failed = Arc::new(AtomicBool::new(false));
        let abandoned = Arc::new(AtomicBool::new(false));
        let open = |device: cpal::Device| {
            let (failed, abandoned) = (failed.clone(), abandoned.clone());
            let logged = Arc::new(AtomicBool::new(false));
            let name = name_of(&device);
            let stream = OutputStreamBuilder::from_device(device)
                .ok()?
                .with_error_callback(move |e: StreamError| {
                    while abandoned.load(Ordering::SeqCst) {
                        std::thread::park();
                    }
                    // the others can be a hiccup, the heartbeat tells whether it goes on
                    if matches!(e, StreamError::DeviceNotAvailable) {
                        failed.store(true, Ordering::SeqCst);
                    }
                    if !logged.swap(true, Ordering::SeqCst) {
                        eprintln!("audio output error: {e}");
                    }
                })
                .open_stream_or_fallback()
                .ok()?;
            Some((stream, name))
        };

        let host = cpal::default_host();
        let (mut stream, name) = host.default_output_device().and_then(&open).or_else(|| {
            host.output_devices().ok()?.find_map(&open)
        })?;
        stream.log_on_drop(false);

        let mut output = Output::new(stream.mixer().clone(), Some(stream), name, failed);
        output.abandoned = abandoned;
        Some(output)
    }

    fn default_device(&self) -> Option<String> {
        name_of(&cpal::default_host().default_output_device()?)
    }

    fn has_device(&self, name: &str) -> bool {
        // Not output_devices(): on macOS that opens every device to see what it can do, and a
        // virtual one (like the one of Microsoft Teams) can block that for half a minute
        cpal::default_host()
            .devices()
            .is_ok_and(|mut devices| devices.any(|d| name_of(&d).as_deref() == Some(name)))
    }
}

// ---- engine ----

// A panic would end the whole thread it's on, and with it all sound until the app is restarted.
// A damaged file can make a decoder panic. Like this, only the song ends
pub fn catch<T>(f: impl FnOnce() -> T) -> Option<T> {
    catch_unwind(AssertUnwindSafe(f)).ok()
}

struct Song {
    decoder: Decoder<BufReader<File>>,
    is_over: bool,
}

// some decoders can't go to the very end of a song, or past it
fn is_past_end(e: &SeekError) -> bool {
    let SeekError::SymphoniaDecoder(DecoderSeekError::Demuxer(e)) = e else { return false };
    match e {
        SymphoniaError::IoError(e) => e.kind() == ErrorKind::UnexpectedEof,
        SymphoniaError::SeekError(kind) => matches!(kind, SeekErrorKind::OutOfRange),
        _ => false,
    }
}

impl Song {
    fn open(path: &str) -> Result<Self, String> {
        let file = File::open(path).map_err(|e| format!("Failed to open file: {e}"))?;
        let len = file.metadata().ok().map(|m| m.len());

        let mut builder = Decoder::builder().with_data(BufReader::new(file));
        if let Some(len) = len {
            builder = builder.with_byte_len(len); // seeking needs it
        }
        catch(|| builder.with_seekable(true).build())
            .ok_or("Decoder crashed")?
            .map(|decoder| Self { decoder, is_over: false })
            .map_err(|e| format!("Decoder build failed: {e}"))
    }

    fn open_at(path: &str, position: Duration) -> Result<Self, String> {
        let mut song = Self::open(path)?;
        if !position.is_zero() {
            // Before it plays. Asking a sink to seek waits for the output, which may be gone
            match catch(|| song.decoder.try_seek(position)).ok_or("Decoder crashed")? {
                Err(e) if is_past_end(&e) => song.is_over = true,
                result => result.map_err(|e| format!("Seeking failed: {e}"))?,
            }
        }
        Ok(song)
    }

    // not every file says how long it is
    fn duration(&self, path: &str) -> Duration {
        let read = || catch(|| lofty::read_from_path(path).ok()).flatten();
        self.decoder
            .total_duration()
            .or_else(|| Some(read()?.properties().duration()))
            .unwrap_or_default()
    }
}

impl Iterator for Song {
    type Item = f32;
    fn next(&mut self) -> Option<f32> {
        if self.is_over {
            return None;
        }
        let sample = catch(|| self.decoder.next()).flatten();
        self.is_over = sample.is_none(); // not asked again, it may have crashed
        sample
    }
}

impl Source for Song {
    fn current_span_len(&self) -> Option<usize> {
        self.decoder.current_span_len()
    }
    fn channels(&self) -> u16 {
        self.decoder.channels()
    }
    fn sample_rate(&self) -> u32 {
        self.decoder.sample_rate()
    }
    fn total_duration(&self) -> Option<Duration> {
        self.decoder.total_duration()
    }
}

// how often to look whether the default device changed. Slower on Windows
const DEVICE_CHECK: Duration = Duration::from_millis(if cfg!(windows) { 1000 } else { 50 });
// A device can stop being the default a moment before it's gone
const UNPLUGGING: Duration = Duration::from_millis(1500);
// An open output keeps the computer awake, also when it only plays silence
const IDLE: Duration = Duration::from_millis(if cfg!(test) { 300 } else { 10_000 });

pub struct Engine {
    pub tap: Arc<Tap>, // what's playing, for the visualizer
    outputs: Box<dyn Outputs>,
    output: Option<Output>, // None while nothing plays
    sink: Option<Sink>,     // plays `track` on it
    sink_start: Duration,   // where in the song the sink started
    track: Option<String>,
    track_version: u32,
    // one higher after every load and seek, so the UI can tell what's from before that
    version: u32,
    paused: bool,
    volume: f32,
    last_position: Duration, // for when there's no sink
    is_active: bool, // it's audible, as of the last tick
    end_told: bool,  // that the song in the sink ended
    idle_since: Instant,
    last_device_check: Instant,
    moved_from: Option<(String, Instant)>, // the default device before this one
}

impl Engine {
    pub fn new(outputs: Box<dyn Outputs>) -> Self {
        Self {
            tap: Default::default(),
            outputs,
            output: None,
            sink: None,
            sink_start: Duration::ZERO,
            track: None,
            track_version: 0,
            version: 0,
            paused: true,
            volume: 1.0,
            last_position: Duration::ZERO,
            is_active: false,
            end_told: false,
            idle_since: Instant::now(),
            last_device_check: Instant::now(),
            moved_from: None,
        }
    }

    // A new sink for every song: reusing one waits until the output has played what was in it,
    // which is forever if that output is gone. false = there's no output
    fn attach(&mut self, song: Song, start: Duration) -> bool {
        self.sink = None;
        if self.output.is_none() {
            self.output = self.outputs.open();
            self.moved_from = None;
        }
        let Some(output) = &self.output else { return false };

        let sink = Sink::connect_new(&output.mixer);
        sink.set_volume(self.volume);
        sink.pause();
        sink.append(Tapped::new(song, self.tap.clone()));
        if !self.paused {
            sink.play();
        }
        self.sink = Some(sink);
        self.sink_start = start;
        self.end_told = false;
        self.idle_since = Instant::now();
        true
    }

    // plays the song from `last_position`
    fn reattach(&mut self) -> Result<(), String> {
        let Some(path) = &self.track else { return Ok(()) };
        let (song, start) = match Song::open_at(path, self.last_position) {
            Ok(song) => (song, self.last_position),
            Err(_) => (Song::open(path)?, Duration::ZERO),
        };
        if self.attach(song, start) { Ok(()) } else { Err(NO_OUTPUT.to_string()) }
    }

    // Without an output the song is still loaded, so the queue doesn't skip it
    pub fn load(&mut self, path: String, autoplay: bool) -> Result<Loaded, String> {
        let song = Song::open(&path)?;
        let duration = song.duration(&path).as_secs_f64();

        self.track = Some(path);
        self.version += 1;
        self.track_version = self.version;
        self.paused = !autoplay;
        self.last_position = Duration::ZERO;
        self.sink = None;
        if autoplay && !self.attach(song, Duration::ZERO) {
            self.paused = true;
        }
        Ok(Loaded { duration, playing: !self.paused, version: self.version })
    }

    pub fn pause(&mut self) {
        self.paused = true;
        if let Some(sink) = &self.sink {
            sink.pause();
        }
    }

    fn has_ended(&self) -> bool {
        self.sink.as_ref().is_some_and(Sink::empty)
    }

    pub fn resume(&mut self) -> Result<(), String> {
        if self.track.is_none() {
            return Ok(());
        }
        // Once more. Unless it was paused in the moment it ended: then the next song is up
        if self.has_ended() && self.end_told {
            self.sink = None;
            self.last_position = Duration::ZERO;
        }
        let was_paused = std::mem::replace(&mut self.paused, false);
        if self.sink.is_none() {
            if let Err(e) = self.reattach() {
                self.paused = true;
                return Err(e);
            }
        }
        if let (true, Some(sink)) = (was_paused, &self.sink) {
            sink.play();
        }
        Ok(())
    }

    pub fn stop(&mut self) {
        self.sink = None;
        self.track = None;
        self.paused = true;
        self.last_position = Duration::ZERO;
    }

    // after a crash in something of the above: keeps the song, and starts over with the output
    pub fn recover(&mut self) {
        self.last_position = catch(|| self.position()).unwrap_or(self.last_position);
        let (sink, output) = (self.sink.take(), self.output.take());
        catch(|| drop((sink, output)));
        self.moved_from = None;
    }

    pub fn set_volume(&mut self, volume: f32) {
        self.volume = volume.clamp(0.0, 1.0);
        if let Some(sink) = &self.sink {
            sink.set_volume(self.volume);
        }
    }

    pub fn seek(&mut self, seconds: f32) {
        self.version += 1;
        let position = Duration::try_from_secs_f32(seconds).unwrap_or_default();

        if self.sink.is_none() {
            self.last_position = position; // for when it plays
        } else if !self.has_ended() {
            // not after its end, the next song is about to start
            let song = self.track.as_deref().map(|path| Song::open_at(path, position));
            if let Some(Ok(song)) = song {
                self.attach(song, position);
            }
        }
    }

    fn position(&self) -> Duration {
        match &self.sink {
            Some(sink) => self.sink_start + sink.get_pos(),
            None => self.last_position,
        }
    }

    // what the system's media controls show
    pub fn playback(&self) -> Playback {
        match (&self.track, self.paused) {
            (None, _) => Playback::Stopped,
            (Some(_), true) => Playback::Paused(self.position()),
            (Some(_), false) => Playback::Playing(self.position()),
        }
    }

    // Lets go of an output that's gone, and pauses when the headphones were unplugged: nobody
    // wants to hear the music from the speakers then. A device that's only not the default
    // anymore is different, the user picked another one
    pub fn check_output(&mut self) {
        let Some(output) = &mut self.output else { return };
        let mut gone = output.is_gone();

        if !gone && self.last_device_check.elapsed() >= DEVICE_CHECK {
            self.last_device_check = Instant::now();
            let default = self.outputs.default_device();
            if default != output.device {
                let before = std::mem::replace(&mut output.device, default);
                self.moved_from = before.map(|name| (name, Instant::now()));
                // macOS moves the sound by itself. Linux too, but there it isn't visible here:
                // the default device always has the same name
                gone = cfg!(windows);
            }
        }

        let has_device = |name: &str| self.outputs.has_device(name);
        let mut unplugged = false;
        if let Some((name, since)) = &self.moved_from {
            unplugged = !has_device(name);
            if unplugged || since.elapsed() > UNPLUGGING {
                self.moved_from = None;
            }
        } else if gone {
            unplugged = output.device.as_deref().is_some_and(|name| !has_device(name));
            if !unplugged {
                self.moved_from = output.device.clone().map(|name| (name, Instant::now()));
            }
        }

        if gone || (unplugged && !self.paused) {
            // it would be opened again and again
            let never_worked = output.never_worked();
            self.last_position = self.position();
            self.sink = None;
            match self.output.take() {
                Some(output) if gone => output.abandon(),
                _ => {}
            }
            if !self.paused && !never_worked && !unplugged {
                let moved_from = self.moved_from.take();
                let _ = self.reattach();
                self.moved_from = moved_from;
            }
            // otherwise tick notices that there's no sink
        }
    }

    pub fn is_playing(&self) -> bool {
        self.is_active
    }

    // call this often: what happened since the last time
    pub fn tick(&mut self) -> Option<Event> {
        self.check_output();

        if self.track.is_some() && !self.paused && self.sink.is_none() {
            self.paused = true;
            self.is_active = false;
            return Some(Event::Interrupted(self.version));
        }

        let is_playing = !self.paused && self.sink.is_some();
        self.is_active = is_playing && !self.has_ended();
        let ended = is_playing && !self.is_active && !self.end_told;
        self.end_told |= ended;

        if self.is_active {
            self.idle_since = Instant::now();
        } else if self.output.is_some() && self.idle_since.elapsed() > IDLE {
            self.last_position = if self.has_ended() { Duration::ZERO } else { self.position() };
            self.paused = true;
            self.sink = None;
            self.output = None;
        }

        if ended {
            Some(Event::Ended(self.track_version))
        } else if self.is_active {
            Some(Event::Position(self.position().as_secs_f32(), self.version))
        } else {
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::sync::Mutex;
    use std::thread;

    // an audio output that plays into nothing, about 10 times faster than a real one
    #[derive(Clone, Default)]
    struct FakeDevice {
        plugged_in: Arc<AtomicBool>,
        current: Arc<Mutex<Option<Arc<AtomicBool>>>>,
        opened: Arc<Mutex<u32>>,
        stuck: Arc<AtomicBool>, // doesn't play anymore, and doesn't say so
        default: Arc<Mutex<Option<&'static str>>>,
        names: Arc<Mutex<Vec<&'static str>>>,
    }

    impl Outputs for FakeDevice {
        fn default_device(&self) -> Option<String> {
            self.default.lock().unwrap().map(str::to_string)
        }

        fn has_device(&self, name: &str) -> bool {
            self.names.lock().unwrap().contains(&name)
        }

        fn open(&self) -> Option<Output> {
            if !self.plugged_in.load(Ordering::SeqCst) {
                return None;
            }
            let (mixer, mut samples) = rodio::mixer::mixer(1, 8000);
            let failed = Arc::new(AtomicBool::new(false));
            let gone = failed.clone();
            let stuck = self.stuck.clone();
            stuck.store(false, Ordering::SeqCst);
            thread::spawn(move || {
                while !gone.load(Ordering::SeqCst) && !stuck.load(Ordering::SeqCst) {
                    samples.by_ref().take(80).for_each(drop);
                    thread::sleep(Duration::from_millis(1));
                }
                // like a real one, it doesn't tell the sounds in it that it stopped
                std::mem::forget(samples);
            });
            *self.current.lock().unwrap() = Some(failed.clone());
            *self.opened.lock().unwrap() += 1;
            let mut output = Output::new(mixer, None, self.default_device(), failed);
            output.opened = Instant::now().checked_sub(Duration::from_secs(5)).unwrap();
            Some(output)
        }
    }

    impl FakeDevice {
        fn set_devices(&self, default: &'static str, names: &[&'static str]) {
            *self.names.lock().unwrap() = names.to_vec();
            *self.default.lock().unwrap() = Some(default);
        }

        fn plug_in(&self) {
            self.plugged_in.store(true, Ordering::SeqCst);
        }

        fn unplug(&self) {
            self.plugged_in.store(false, Ordering::SeqCst);
            self.fail();
        }

        fn fail(&self) {
            if let Some(failed) = &*self.current.lock().unwrap() {
                failed.store(true, Ordering::SeqCst);
            }
        }
    }

    fn engine(device: &FakeDevice) -> Engine {
        Engine::new(Box::new(device.clone()))
    }

    // a silent wav file
    fn song(name: &str, seconds: u32) -> String {
        let path: PathBuf =
            std::env::temp_dir().join(format!("tamaureus-engine-{}-{name}.wav", std::process::id()));
        let data = seconds * 8000 * 2;
        let mut wav = Vec::from(*b"RIFF");
        wav.extend((36 + data).to_le_bytes());
        wav.extend(b"WAVEfmt ");
        wav.extend(16u32.to_le_bytes());
        wav.extend([1u8, 0, 1, 0]); // pcm, mono
        wav.extend(8000u32.to_le_bytes());
        wav.extend(16000u32.to_le_bytes());
        wav.extend([2u8, 0, 16, 0]);
        wav.extend(b"data");
        wav.extend(data.to_le_bytes());
        wav.resize(wav.len() + data as usize, 0);
        std::fs::write(&path, wav).unwrap();
        path.to_string_lossy().into_owned()
    }

    // ticks until `event`, false = it didn't happen within 5 seconds
    fn wait_for(engine: &mut Engine, event: impl Fn(&Event) -> bool) -> bool {
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(5) {
            if engine.tick().is_some_and(|e| event(&e)) {
                return true;
            }
            thread::sleep(Duration::from_millis(2));
        }
        false
    }

    const PAST_ONE_SECOND: fn(&Event) -> bool = |e| matches!(e, Event::Position(s, _) if *s > 1.0);

    #[test]
    fn a_song_plays_until_its_end() {
        let device = FakeDevice::default();
        device.plug_in();
        let mut engine = engine(&device);
        let path = song("end", 2);

        let loaded = engine.load(path.clone(), true).unwrap();
        assert!(loaded.playing);
        assert!((loaded.duration - 2.0).abs() < 0.01);
        assert!(wait_for(&mut engine, PAST_ONE_SECOND));
        assert!(wait_for(&mut engine, |e| matches!(e, Event::Ended(_))));
        assert_eq!(engine.tick(), None); // only once

        // neither stopping nor pausing it is the end
        engine.load(path.clone(), true).unwrap();
        engine.tick();
        engine.pause();
        assert_eq!(engine.tick(), None);
        engine.resume().unwrap();
        engine.tick();
        engine.stop();
        assert_eq!(engine.tick(), None);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn unplugged_headphones_pause_but_another_choice_plays_on() {
        let device = FakeDevice::default();
        device.plug_in();
        device.set_devices("headphones", &["headphones", "speakers"]);
        let mut engine = engine(&device);
        let path = song("headphones", 6000);
        engine.load(path.clone(), true).unwrap();
        assert!(wait_for(&mut engine, PAST_ONE_SECOND));

        // the user picks the speakers in the system's settings, and the headphones again
        for name in ["speakers", "headphones"] {
            device.set_devices(name, &["headphones", "speakers"]);
            let start = Instant::now();
            while start.elapsed() < UNPLUGGING + Duration::from_millis(200) {
                assert!(!matches!(engine.tick(), Some(Event::Interrupted(_))));
                thread::sleep(Duration::from_millis(5));
            }
        }

        // unplugged. The other one can be the default a moment before that
        device.set_devices("speakers", &["headphones", "speakers"]);
        for _ in 0..30 {
            assert!(!matches!(engine.tick(), Some(Event::Interrupted(_))));
            thread::sleep(Duration::from_millis(5));
        }
        device.set_devices("speakers", &["speakers"]);
        assert!(wait_for(&mut engine, |e| matches!(e, Event::Interrupted(_))));
        assert!(engine.paused);
        let before = engine.position().as_secs_f32();
        assert!(before > 1.0);

        // goes on when the user wants it to, on the speakers
        engine.resume().unwrap();
        assert!(wait_for(&mut engine, |e| matches!(e, Event::Position(s, _) if *s > before)));

        // new headphones aren't a reason to pause
        device.set_devices("headphones", &["headphones", "speakers"]);
        for _ in 0..50 {
            assert!(!matches!(engine.tick(), Some(Event::Interrupted(_))));
            thread::sleep(Duration::from_millis(5));
        }
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn the_output_is_only_open_while_something_plays() {
        let device = FakeDevice::default();
        device.plug_in();
        let mut engine = engine(&device);
        let path = song("idle", 600);
        engine.load(path.clone(), false).unwrap();
        engine.tick();
        assert_eq!(*device.opened.lock().unwrap(), 0);

        engine.resume().unwrap();
        assert!(wait_for(&mut engine, PAST_ONE_SECOND));
        engine.pause();
        let start = Instant::now();
        while start.elapsed() < IDLE + Duration::from_millis(100) {
            assert_eq!(engine.tick(), None);
            thread::sleep(Duration::from_millis(5));
        }
        assert!(engine.output.is_none());
        let before = engine.position().as_secs_f32();
        assert!(before > 1.0);
        engine.resume().unwrap();
        assert!(wait_for(&mut engine, |e| matches!(e, Event::Position(s, _) if *s > before)));
        assert_eq!(*device.opened.lock().unwrap(), 2);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn a_song_that_ended_can_be_played_again() {
        let device = FakeDevice::default();
        device.plug_in();
        let mut engine = engine(&device);
        let path = song("again", 2);
        let first = engine.load(path.clone(), true).unwrap().version;
        assert!(wait_for(&mut engine, |e| *e == Event::Ended(first)));
        engine.resume().unwrap();
        assert!(wait_for(&mut engine, PAST_ONE_SECOND));
        assert!(wait_for(&mut engine, |e| *e == Event::Ended(first)));

        // the UI can tell the end of one song from the end of the next one
        let second = engine.load(path.clone(), true).unwrap().version;
        assert!(second > first);
        assert!(wait_for(&mut engine, |e| *e == Event::Ended(second)));
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn a_crash_only_pauses() {
        assert_eq!(catch(|| -> u32 { panic!("on purpose") }), None);

        let device = FakeDevice::default();
        device.plug_in();
        let mut engine = engine(&device);
        let path = song("crash", 600);
        engine.load(path.clone(), true).unwrap();
        assert!(wait_for(&mut engine, PAST_ONE_SECOND));
        engine.recover();
        assert!(matches!(engine.tick(), Some(Event::Interrupted(_))));
        let before = engine.position().as_secs_f32();
        assert!(before > 1.0);
        engine.resume().unwrap();
        assert!(wait_for(&mut engine, |e| matches!(e, Event::Position(s, _) if *s > before)));
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn going_to_the_very_end_ends_the_song() {
        let device = FakeDevice::default();
        device.plug_in();
        let mut engine = engine(&device);
        // a silent flac file, 2 seconds. Its decoder fails there, the one of wav doesn't
        let flac = std::env::temp_dir().join(format!("tamaureus-end-{}.flac", std::process::id()));
        std::fs::write(&flac, include_bytes!("silence.flac")).unwrap();
        let flac = flac.to_string_lossy().into_owned();
        let wav = song("very-end", 2);

        for path in [&flac, &wav] {
            for position in [2.0, 50.0] {
                engine.load(path.clone(), true).unwrap();
                engine.seek(position); // before the first tick
                assert!(wait_for(&mut engine, |e| matches!(e, Event::Ended(_))));

                // it ends once it plays, whether there already was an output for it or not
                for has_output in [true, false] {
                    engine.load(path.clone(), has_output).unwrap();
                    engine.pause();
                    engine.seek(position);
                    assert_eq!(engine.tick(), None);
                    engine.resume().unwrap();
                    assert!(wait_for(&mut engine, |e| {
                        assert!(!matches!(e, Event::Position(s, _) if *s < 1.9));
                        matches!(e, Event::Ended(_))
                    }));
                }
            }
            std::fs::remove_file(path).unwrap();
        }
    }

    #[test]
    fn paused_in_the_moment_it_ends() {
        let device = FakeDevice::default();
        device.plug_in();
        let mut engine = engine(&device);
        let path = song("last-moment", 1);
        engine.load(path.clone(), true).unwrap();
        while !engine.has_ended() {
            thread::sleep(Duration::from_millis(1));
        }
        engine.pause();
        assert_eq!(engine.tick(), None);
        engine.resume().unwrap(); // the next song, not this one again
        assert!(matches!(engine.tick(), Some(Event::Ended(_))));
        assert_eq!(engine.tick(), None);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn a_song_can_be_loaded_without_an_output() {
        let device = FakeDevice::default();
        let mut engine = engine(&device);
        let path = song("no-output", 60);

        let loaded = engine.load(path.clone(), true).unwrap(); // not an error, or it's skipped
        assert!(!loaded.playing);
        assert_eq!(engine.tick(), None);
        assert!(engine.resume().is_err());
        engine.seek(30.0);

        device.plug_in();
        engine.resume().unwrap();
        assert!(wait_for(&mut engine, |e| matches!(e, Event::Position(s, 2) if *s > 30.0)));

        // a file that can't be played is an error, with or without an output
        assert!(engine.load("/nothing/here.mp3".to_string(), true).is_err());
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn playback_moves_to_another_output() {
        let device = FakeDevice::default();
        device.plug_in();
        let mut engine = engine(&device);
        let path = song("replaced", 600);
        engine.load(path.clone(), true).unwrap();
        assert!(wait_for(&mut engine, PAST_ONE_SECOND));

        device.fail();
        let before = engine.position().as_secs_f32();
        // goes on from the same place
        assert!(wait_for(&mut engine, |e| {
            assert!(!matches!(e, Event::Interrupted(_)));
            matches!(e, Event::Position(s, _) if *s > before)
        }));
        assert_eq!(*device.opened.lock().unwrap(), 2);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn an_output_that_gets_stuck_is_replaced() {
        let device = FakeDevice::default();
        device.plug_in();
        let mut engine = engine(&device);
        let path = song("stuck", 600);
        engine.load(path.clone(), true).unwrap();
        assert!(wait_for(&mut engine, PAST_ONE_SECOND));

        device.stuck.store(true, Ordering::SeqCst);
        engine.seek(300.0); // used to wait forever
        assert!((engine.position().as_secs_f32() - 300.0).abs() < 0.1);
        assert!(wait_for(&mut engine, |e| {
            assert!(!matches!(e, Event::Interrupted(_)));
            matches!(e, Event::Position(s, 2) if *s > 300.5)
        }));
        assert_eq!(*device.opened.lock().unwrap(), 2);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn seeking_keeps_playing_or_stays_paused() {
        let device = FakeDevice::default();
        device.plug_in();
        let mut engine = engine(&device);
        let path = song("seek", 600);
        engine.load(path.clone(), true).unwrap();
        engine.seek(100.0);
        assert!(wait_for(&mut engine, |e| matches!(e, Event::Position(s, 2) if *s > 100.5)));
        engine.seek(10.0);
        assert!(wait_for(&mut engine, |e| matches!(e, Event::Position(s, 3) if *s > 10.5 && *s < 50.0)));

        engine.pause();
        engine.seek(200.0);
        assert_eq!(engine.tick(), None);
        thread::sleep(Duration::from_millis(20));
        assert_eq!(engine.position().as_secs_f32(), 200.0);
        engine.resume().unwrap();
        assert!(wait_for(&mut engine, |e| matches!(e, Event::Position(s, _) if *s > 200.5)));
        engine.seek(10_000.0); // past the end
        assert!(wait_for(&mut engine, |e| matches!(e, Event::Ended(_))));
        std::fs::remove_file(path).unwrap();
    }

    // needs real files: TAMA_TEST_AUDIO=/folder/with/songs cargo test --lib every_kind_of_file -- --ignored --nocapture
    #[test]
    #[ignore]
    fn plays_every_kind_of_file() {
        let folder = std::env::var("TAMA_TEST_AUDIO").expect("set TAMA_TEST_AUDIO");
        let checks: Vec<_> = std::fs::read_dir(folder)
            .unwrap()
            .map(|entry| entry.unwrap().path().to_string_lossy().into_owned())
            .map(|path| (path.clone(), thread::spawn(move || check_file(&path))))
            .collect();
        let failed: Vec<_> = checks
            .into_iter()
            .filter_map(|(path, check)| check.join().is_err().then_some(path))
            .collect();
        assert!(failed.is_empty(), "can't play {failed:?}");
    }

    fn check_file(path: &str) {
        let song = Song::open(path).unwrap();
        let length = song.duration(path).as_secs_f64();
        let per_second = f64::from(song.sample_rate()) * f64::from(song.channels());
        let frame = usize::from(song.channels());
        let all: Vec<f32> = song.collect();
        let decoded = all.len() as f64 / per_second;
        println!("{path}: says {length:.2}s, has {decoded:.2}s");
        assert!((length - decoded).abs() < 0.2);

        // what's heard after seeking has to be what's at that place
        for part in [0.1, 0.5, 0.9] {
            let position = length * part;
            let song = Song::open_at(path, Duration::from_secs_f64(position)).unwrap();
            // some decoders need a moment to get going
            let heard: Vec<f32> = song.skip(8192 * frame).take(2000 * frame).collect();
            let expected = (position * per_second / frame as f64) as usize + 8192;
            let reach = (per_second / frame as f64 * 0.2) as usize;
            let difference = |start: usize| -> f32 {
                let there = &all[start * frame..];
                heard.iter().zip(there).step_by(7).map(|(a, b)| (a - b).abs()).sum()
            };
            let found = (expected - reach..expected + reach)
                .min_by(|a, b| difference(*a).total_cmp(&difference(*b)))
                .unwrap();
            let off = (found as f64 - expected as f64) * frame as f64 / per_second;
            println!("{path}: seeking to {position:.2}s is {:.1} ms off", off * 1000.0);
            assert!(off.abs() < 0.1);
        }

        let device = FakeDevice::default();
        device.plug_in();
        let mut engine = engine(&device);
        assert!(engine.load(path.to_string(), true).unwrap().playing);
        engine.seek(length as f32 - 3.0);
        assert!(wait_for(&mut engine, |e| matches!(e, Event::Position(s, _) if f64::from(*s) > length - 2.5)));
        assert!(wait_for(&mut engine, |e| matches!(e, Event::Ended(_))));
        engine.load(path.to_string(), true).unwrap();
        engine.seek(length as f32 + 50.0);
        assert!(wait_for(&mut engine, |e| matches!(e, Event::Ended(_))));
    }

    #[test]
    fn unplugging_the_only_output_pauses() {
        let device = FakeDevice::default();
        device.plug_in();
        let mut engine = engine(&device);
        let path = song("unplugged", 600);
        engine.load(path.clone(), true).unwrap();
        assert!(wait_for(&mut engine, PAST_ONE_SECOND));

        device.unplug();
        assert!(wait_for(&mut engine, |e| matches!(e, Event::Interrupted(_))));
        assert_eq!(engine.tick(), None);
        assert!(engine.paused);
        let before = engine.position().as_secs_f32();
        assert!(before > 1.0);
        assert!(!engine.load(path.clone(), true).unwrap().playing); // doesn't hang
        engine.seek(before);

        device.plug_in();
        engine.resume().unwrap();
        assert!(wait_for(&mut engine, |e| matches!(e, Event::Position(s, _) if *s > before)));
        std::fs::remove_file(path).unwrap();
    }
}
