// Keeps the last moments of what's playing, for the visualizer of the listen page

use rodio::Source;
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const KEPT: usize = 1 << 16; // samples, more than a second of nearly every song
pub const WINDOW: usize = 4096; // samples the page gets at once
// the furthest the sound can be behind what the output already took, in seconds
const MAX_BEHIND: f64 = 0.4;

// Written by the thread of the audio output, which may never wait, so there's no lock around the
// samples. Reading some while they're replaced doesn't matter: it's only for something to look at
pub struct Tap {
    samples: Vec<AtomicU32>, // f32 as bits, in a circle
    written: AtomicU64,      // in total
    rate: AtomicU32,
    playhead: Mutex<Option<(f64, Instant)>>, // where it was at the last read
}

impl Default for Tap {
    fn default() -> Self {
        Self {
            samples: (0..KEPT).map(|_| AtomicU32::new(0)).collect(),
            written: AtomicU64::new(0),
            rate: AtomicU32::new(44100),
            playhead: Mutex::new(None),
        }
    }
}

impl Tap {
    fn write(&self, sample: f32) {
        let at = self.written.load(Ordering::Relaxed);
        self.samples[at as usize % KEPT].store(sample.to_bits(), Ordering::Relaxed);
        self.written.store(at + 1, Ordering::Release);
    }

    // The sample rate, and then the last WINDOW samples up to what can be heard now.
    // An output takes its sound in large pieces, some only 10 times a second. So this goes
    // through them at the speed they're played, and only waits when it's at the end
    fn read(&self, now: Instant) -> Vec<f32> {
        let written = self.written.load(Ordering::Acquire);
        let rate = self.rate.load(Ordering::Relaxed);
        let end = written as f64;

        let mut playhead = self.playhead.lock().unwrap_or_else(|e| e.into_inner());
        let at = match *playhead {
            Some((at, since)) => {
                let elapsed = now.saturating_duration_since(since).as_secs_f64();
                (at + elapsed * rate as f64).clamp((end - MAX_BEHIND * rate as f64).max(0.0), end)
            }
            None => end,
        };
        *playhead = Some((at, now));

        let at = at as u64;
        let sample = |back: usize| match at.checked_sub(back as u64) {
            Some(i) => f32::from_bits(self.samples[i as usize % KEPT].load(Ordering::Relaxed)),
            None => 0.0, // before the first one
        };
        std::iter::once(rate as f32).chain((1..=WINDOW).rev().map(sample)).collect()
    }

    // as bytes, much faster to send than numbers as text
    pub fn read_bytes(&self) -> Vec<u8> {
        self.read(Instant::now()).into_iter().flat_map(f32::to_le_bytes).collect()
    }
}

// Plays a song and writes it to the tap, all channels mixed into one. It's before the volume,
// so a quiet song on screen is a quiet song and not a volume that's turned down
pub struct Tapped<S> {
    song: S,
    tap: Arc<Tap>,
    channels: u16, // of the samples being mixed
    mixed: u16,
    sum: f32,
}

impl<S: Source> Tapped<S> {
    pub fn new(song: S, tap: Arc<Tap>) -> Self {
        Self { song, tap, channels: 1, mixed: 0, sum: 0.0 }
    }
}

impl<S: Source> Iterator for Tapped<S> {
    type Item = f32;
    fn next(&mut self) -> Option<f32> {
        if self.mixed == 0 {
            // can change in the middle of a file
            self.channels = self.song.channels().max(1);
            self.tap.rate.store(self.song.sample_rate(), Ordering::Relaxed);
        }
        let sample = self.song.next()?;
        self.sum += sample;
        self.mixed += 1;
        if self.mixed >= self.channels {
            self.tap.write(self.sum / self.channels as f32);
            self.mixed = 0;
            self.sum = 0.0;
        }
        Some(sample)
    }
}

impl<S: Source> Source for Tapped<S> {
    fn current_span_len(&self) -> Option<usize> {
        self.song.current_span_len()
    }
    fn channels(&self) -> u16 {
        self.song.channels()
    }
    fn sample_rate(&self) -> u32 {
        self.song.sample_rate()
    }
    fn total_duration(&self) -> Option<Duration> {
        self.song.total_duration()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rodio::buffer::SamplesBuffer;

    #[test]
    fn channels_are_mixed_and_the_song_stays_the_same() {
        let tap = Arc::new(Tap::default());
        let stereo = vec![0.5, -0.5, 1.0, 0.0, 0.25, 0.75];
        let song = Tapped::new(SamplesBuffer::new(2, 8000, stereo.clone()), tap.clone());
        assert_eq!(song.collect::<Vec<_>>(), stereo);

        let read = tap.read(Instant::now());
        assert_eq!(read.len(), WINDOW + 1);
        assert_eq!(read[0], 8000.0);
        assert_eq!(read[WINDOW - 3..], [0.0, 0.0, 0.5, 0.5]);
    }

    #[test]
    fn large_pieces_are_read_at_the_speed_they_play() {
        let tap = Tap::default();
        tap.rate.store(1000, Ordering::Relaxed);
        let start = Instant::now();
        let mut next = 0;
        let mut write = |count: u32| {
            for _ in 0..count {
                tap.write(next as f32);
                next += 1;
            }
        };
        // 100 samples every 100 ms, read every 10 ms
        let mut last = Vec::new();
        for ms in (0..1000).step_by(10) {
            if ms % 100 == 0 {
                write(100);
            }
            last.push(*tap.read(start + Duration::from_millis(ms)).last().unwrap());
        }
        // once it's behind far enough, every step is as long as the time in between
        for pair in last[20..].windows(2) {
            assert!((pair[1] - pair[0] - 10.0).abs() <= 1.0, "{pair:?}");
        }

        // it stays at the end when nothing comes anymore, and catches up after a long time
        let paused = tap.read(start + Duration::from_secs(5));
        assert_eq!(*paused.last().unwrap(), 999.0);
        write(5000);
        let after = tap.read(start + Duration::from_secs(5));
        assert_eq!(*after.last().unwrap(), 5999.0 - 400.0);
    }
}
