// Waveforms: how loud each part of a song is, for the bars of the seek bar.
//
// The whole file has to be decoded for it, which is too slow to do every time a song plays.
// So it happens once per song, when it's first needed, and the result is saved.

use std::fs::File;
use std::io::BufReader;

use rodio::Source;
use sqlx::SqlitePool;
use tokio::sync::Mutex;

use crate::models::AppState as Database;

// Increase after changing how peaks are calculated: older ones are then made again
const VERSION: i64 = 1;

// more than the seek bar has bars, which combines them to as many as fit its width
const PEAKS: usize = 400;

// samples are first combined into blocks, as a file doesn't always say how long it is
const BLOCK: usize = 4096;

// one at a time: skipping through songs shouldn't keep every processor core busy
static WORKING: Mutex<()> = Mutex::const_new(());

// The average volume (RMS) of PEAKS equally long parts of the song. 255 = its loudest part
fn read_peaks(path: &str) -> Result<Vec<u8>, String> {
    let file = File::open(path).map_err(|e| format!("Failed to open {path}: {e}"))?;
    let samples = rodio::Decoder::new(BufReader::new(file))
        .map_err(|e| format!("Failed to decode {path}: {e}"))?;
    // whole frames, so every block has as many samples of the left side as of the right
    let block_size = BLOCK * usize::from(samples.channels().max(1));

    let mut blocks: Vec<f64> = Vec::new(); // the average of the squared samples
    let (mut sum, mut count) = (0.0, 0);
    for sample in samples {
        sum += f64::from(sample) * f64::from(sample);
        count += 1;
        if count == block_size {
            blocks.push(sum / count as f64);
            (sum, count) = (0.0, 0);
        }
    }
    if count > 0 {
        blocks.push(sum / count as f64);
    }
    if blocks.is_empty() {
        return Err(format!("{path} has no sound in it"));
    }

    let volumes: Vec<f64> = (0..PEAKS)
        .map(|i| {
            let start = i * blocks.len() / PEAKS;
            // a very short song has fewer blocks than peaks: some then share one
            let end = ((i + 1) * blocks.len() / PEAKS).max(start + 1);
            let part = &blocks[start..end];
            (part.iter().sum::<f64>() / part.len() as f64).sqrt()
        })
        .collect();

    let loudest = volumes.iter().copied().fold(0.0, f64::max);
    if loudest == 0.0 {
        return Ok(vec![0; PEAKS]); // silence
    }
    Ok(volumes.iter().map(|v| (v / loudest * 255.0).round() as u8).collect())
}

async fn saved_peaks(db: &SqlitePool, track_id: i64) -> Result<Option<Vec<u8>>, String> {
    sqlx::query_scalar("SELECT peaks FROM track_waveforms WHERE track_id = ? AND version = ?")
        .bind(track_id)
        .bind(VERSION)
        .fetch_optional(db)
        .await
        .map_err(|e| format!("Database error: {e}"))
}

impl Database {
    pub async fn get_waveform(&self, track_id: i64) -> Result<Vec<u8>, String> {
        if let Some(peaks) = saved_peaks(&self.db, track_id).await? {
            return Ok(peaks);
        }

        let _working = WORKING.lock().await;
        // may have been made while waiting
        if let Some(peaks) = saved_peaks(&self.db, track_id).await? {
            return Ok(peaks);
        }

        let path: String = sqlx::query_scalar("SELECT file_path FROM tracks WHERE id = ?")
            .bind(track_id)
            .fetch_one(&self.db)
            .await
            .map_err(|e| format!("Database error: {e}"))?;
        // off the async runtime, as this keeps a thread busy
        let peaks = tokio::task::spawn_blocking(move || read_peaks(&path))
            .await
            .map_err(|e| e.to_string())??;

        // from the tracks table: saves nothing if the song was deleted in the meantime
        sqlx::query(
            "INSERT OR REPLACE INTO track_waveforms (track_id, version, peaks)
             SELECT id, ?, ? FROM tracks WHERE id = ?",
        )
        .bind(VERSION)
        .bind(&peaks)
        .bind(track_id)
        .execute(&self.db)
        .await
        .map_err(|e| format!("Database error: {e}"))?;
        Ok(peaks)
    }
}

#[tauri::command]
pub async fn get_waveform(
    state: tauri::State<'_, Database>,
    track_id: i64,
) -> Result<Vec<u8>, String> {
    state.get_waveform(track_id).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{db::test_library, models::ExtractedTrack};

    // stereo, 16 bit. volume: for each part of the song, 0-1
    fn wav(name: &str, frames: usize, volume: impl Fn(f64) -> f64) -> std::path::PathBuf {
        let data_len = (frames * 4) as u32;
        let mut wav = Vec::new();
        wav.extend(b"RIFF");
        wav.extend((36 + data_len).to_le_bytes());
        wav.extend(b"WAVEfmt ");
        wav.extend(16u32.to_le_bytes());
        wav.extend(1u16.to_le_bytes()); // PCM
        wav.extend(2u16.to_le_bytes());
        wav.extend(44100u32.to_le_bytes());
        wav.extend((44100u32 * 4).to_le_bytes());
        wav.extend(4u16.to_le_bytes());
        wav.extend(16u16.to_le_bytes());
        wav.extend(b"data");
        wav.extend(data_len.to_le_bytes());
        for i in 0..frames {
            let wave = if i / 50 % 2 == 0 { 1.0 } else { -1.0 };
            let sample = (wave * volume(i as f64 / frames as f64) * 30000.0) as i16;
            wav.extend(sample.to_le_bytes());
            wav.extend(sample.to_le_bytes());
        }
        let path = std::env::temp_dir().join(format!("tama-{}-{name}.wav", std::process::id()));
        std::fs::write(&path, wav).unwrap();
        path
    }

    #[test]
    fn peaks_follow_the_volume() {
        let path = wav("steps", 44100 * 40, |at| if at < 0.5 { 0.25 } else { 1.0 });
        let peaks = read_peaks(path.to_str().unwrap()).unwrap();
        assert_eq!(peaks.len(), PEAKS);
        assert!(peaks[..190].iter().all(|p| (62..=66).contains(p)), "{peaks:?}");
        assert!(peaks[210..].iter().all(|p| *p >= 253), "{peaks:?}");
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn short_silent_and_unreadable_files() {
        let short = wav("short", 100, |_| 0.5);
        assert_eq!(read_peaks(short.to_str().unwrap()).unwrap(), vec![255; PEAKS]);
        let silent = wav("silent", 44100, |_| 0.0);
        assert_eq!(read_peaks(silent.to_str().unwrap()).unwrap(), vec![0; PEAKS]);
        std::fs::write(&silent, b"not a song").unwrap();
        assert!(read_peaks(silent.to_str().unwrap()).is_err());
        assert!(read_peaks("/does/not/exist.mp3").is_err());
        std::fs::remove_file(short).unwrap();
        std::fs::remove_file(silent).unwrap();
    }

    #[tokio::test]
    async fn a_waveform_is_made_once_and_goes_with_its_song() {
        let lib = test_library().await;
        let path = wav("saved", 44100, |at| at);
        let id = lib
            .add_track(ExtractedTrack {
                file_path: path.to_string_lossy().into_owned(),
                title: "1".into(),
                file_format: "wav".into(),
                ..Default::default()
            })
            .await
            .unwrap();
        let peaks = lib.get_waveform(id).await.unwrap();
        std::fs::remove_file(path).unwrap();
        // the file is gone, so this can only be the saved one
        assert_eq!(lib.get_waveform(id).await.unwrap(), peaks);

        // made by an older version: has to be made again, which fails without the file
        sqlx::query("UPDATE track_waveforms SET version = 0").execute(&lib.db).await.unwrap();
        assert!(lib.get_waveform(id).await.is_err());

        lib.remove_track(id).await.unwrap();
        let left: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM track_waveforms")
            .fetch_one(&lib.db)
            .await
            .unwrap();
        assert_eq!(left, 0);
    }
}
