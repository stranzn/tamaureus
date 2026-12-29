// Downloading songs with yt-dlp.
//
// The flow is two-step so the user can fix metadata before anything touches the library:
//   1. download_song: run yt-dlp into a private job folder, move the finished song into
//      <app_local_data_dir>/pending-imports and hand the extracted metadata to the UI
//   2. confirm_track_import: write the (possibly edited) tags into the file, move it into
//      the music folder and insert it into the database
//      ...or discard_pending_download if the user backs out.
//
// The list of downloads is kept in <app_local_data_dir>/downloads.json, so closing the app in
// between doesn't lose anything.

use base64::{engine::general_purpose, Engine as _};
use lofty::prelude::{AudioFile, TaggedFileExt};
use lofty::probe::Probe;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Mutex;
use std::time::{Duration, SystemTime};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::sync::oneshot;

use crate::models::{AppState, ExtractedTrack, Track};
use crate::user_config::read_settings;
use crate::utils::tag_reader::{year_in, DEFAULT_COVER};
use crate::utils::tag_writer::write_tags;
use crate::utils::ytdlp_controller::{hidden_command, resolve_tool, Tool};

// markers we ask yt-dlp to prefix its machine-readable output lines with
const PROGRESS_MARKER: &str = "__TAMA_DL__";
const POSTPROCESS_MARKER: &str = "__TAMA_PP__";
const JSON_MARKER: &str = "__TAMA_JSON__";

// what the user can pick, see DOWNLOAD_FORMATS in ytdlpStore.ts
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AudioFormat {
    M4a,
    Mp3,
    Ogg,
}

// the extensions a finished download can have
const EXTENSIONS: [&str; 3] = ["m4a", "mp3", "ogg"];

impl AudioFormat {
    fn args(self) -> [&'static str; 7] {
        // What to download, what to convert it to, and how good that is: 0 is the best. It's
        // only converted if it has to be
        let (source, target, quality) = match self {
            // YouTube has this one already. A site with only mp3 keeps that, as converting it
            // would make it worse
            Self::M4a => ("ba[ext=m4a]/ba/b", "mp3>mp3/m4a", "0"),
            Self::Mp3 => ("ba/b", "mp3", "0"),
            // Not opus, which the player can't play. About 192 kbit/s: 0 would be 500, a file
            // more than 3 times as large as what it's made from
            Self::Ogg => ("ba/b", "vorbis", "4"),
        };
        ["-f", source, "-x", "--audio-format", target, "--audio-quality", quality]
    }
}

// The day it was released, or else only the year. Without either there's no date: yt-dlp would
// take the day the video was uploaded
const RELEASE_DATE: &str = "%(release_date>%Y-%m-%d,release_year|)s:(?P<meta_date>.*)";

fn audio_extension(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_str()?;
    EXTENSIONS.into_iter().find(|known| ext.eq_ignore_ascii_case(known))
}

// cancel handles for running downloads, keyed by the job id the frontend picked
#[derive(Default)]
pub struct DownloadJobs(Mutex<HashMap<String, oneshot::Sender<()>>>);

// removes the job's cancel handle however the download ends
struct JobGuard<'a> {
    jobs: &'a DownloadJobs,
    id: String,
}

impl Drop for JobGuard<'_> {
    fn drop(&mut self) {
        if let Ok(mut map) = self.jobs.0.lock() {
            map.remove(&self.id);
        }
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub(super) struct YtdlpMetadata {
    pub(super) title: Option<String>,
    // set for music sources (YouTube Music, Bandcamp, SoundCloud, ...)
    pub(super) track: Option<String>,
    pub(super) artist: Option<String>,
    pub(super) creator: Option<String>,
    // the same as separate names
    pub(super) artists: Option<Vec<String>>,
    pub(super) creators: Option<Vec<String>>,
    pub(super) uploader: Option<String>,
    pub(super) channel: Option<String>,
    pub(super) album: Option<String>,
    pub(super) album_artist: Option<String>,
    pub(super) album_artists: Option<Vec<String>>,
    // untyped so an odd value can't make the rest of the metadata unreadable
    pub(super) track_number: serde_json::Value,
    pub(super) disc_number: serde_json::Value,
    pub(super) release_date: serde_json::Value, // as "19871112"
    pub(super) release_year: serde_json::Value,
    pub(super) upload_date: serde_json::Value,
    pub(super) duration: Option<f64>, // seconds, may be fractional
    pub(super) filepath: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
pub struct DownloadResult {
    pub id: i64,
    pub duplicate: bool,
    // nothing was done yet: the user has to say what to do, as this song has the same name
    pub same: Option<Track>,
}

// when there's a song by the same artist with the same title already
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OnSame {
    Ask,
    KeepMine, // and discard the download
    AddBoth,
}

#[derive(Debug, Serialize, Clone)]
struct SongProgress {
    job_id: String,
    stage: &'static str, // "starting" | "downloading" | "processing"
    percent: Option<f64>,
}

// ---- paths ----

fn local_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_local_data_dir().map_err(|e| e.to_string())
}

// holding area for files that have been downloaded but not yet confirmed/inserted
fn pending_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(local_data_dir(app)?.join("pending-imports"))
}

// scratch space for running yt-dlp jobs
fn jobs_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(local_data_dir(app)?.join("yt-dlp-tmp"))
}

// The list of downloads. The frontend writes it, and only it knows what's in it, see
// ytdlpStore.ts
fn list_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(local_data_dir(app)?.join("downloads.json"))
}

// None = there never was one
async fn read_list(app: &AppHandle) -> Result<Option<String>, String> {
    match tokio::fs::read_to_string(list_path(app)?).await {
        Ok(list) => Ok(Some(list)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("could not read the list of downloads: {e}")),
    }
}

// a downloaded file is named after its job
fn job_of(file: &Path) -> Option<&str> {
    file.file_stem().and_then(|stem| stem.to_str())
}

// falls back to <app data>/library if the user hasn't set a music dir in settings yet
pub(super) fn resolve_music_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let settings = read_settings(app);
    if !settings.music_dir.is_empty() {
        return Ok(PathBuf::from(settings.music_dir));
    }
    Ok(local_data_dir(app)?.join("library"))
}

// the frontend passes staged paths back to us; never act on a path outside the staging dir
fn ensure_in_pending_dir(app: &AppHandle, path: &Path) -> Result<PathBuf, String> {
    let pending = pending_dir(app)?
        .canonicalize()
        .map_err(|_| "no downloads are waiting for review".to_string())?;
    let file = path
        .canonicalize()
        .map_err(|_| "the downloaded file no longer exists; it may have already been imported or discarded".to_string())?;

    if file.parent() == Some(pending.as_path()) {
        Ok(file)
    } else {
        Err("refusing to touch a file outside the pending downloads folder".to_string())
    }
}

// ---- metadata cleanup (pure, unit tested below) ----

// words that mark a bracketed chunk of a video title as noise, e.g. "(Official Music Video)"
const TITLE_NOISE: &[&str] = &[
    "official", "lyric", "lyrics", "video", "audio", "visualizer", "visualiser", "hd", "hq",
    "4k", "8k", "mv",
];

fn is_noise_group(inner: &str) -> bool {
    inner
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .any(|word| TITLE_NOISE.contains(&word))
}

fn collapse_whitespace(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

// drops "(Official Video)", "[Lyrics]", "(4K Remaster Video)" etc. but keeps meaningful
// groups like "(feat. X)", "(Live)", "(2011 Remaster)"
pub(crate) fn clean_title(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;

    while let Some(start) = rest.find(['(', '[']) {
        let close = if rest[start..].starts_with('(') { ')' } else { ']' };
        match rest[start + 1..].find(close) {
            Some(rel_end) => {
                let end = start + 1 + rel_end;
                out.push_str(&rest[..start]);
                if !is_noise_group(&rest[start + 1..end]) {
                    out.push_str(&rest[start..=end]);
                }
                rest = &rest[end + 1..];
            }
            None => break,
        }
    }
    out.push_str(rest);

    let cleaned = collapse_whitespace(&out);
    let cleaned = cleaned
        .trim_matches(|c: char| c.is_whitespace() || c == '-' || c == '|')
        .trim_matches('"')
        .trim()
        .to_string();

    if cleaned.is_empty() {
        collapse_whitespace(raw)
    } else {
        cleaned
    }
}

// "Rick Astley - Topic" / "RickAstleyVEVO" -> "Rick Astley" / "RickAstley"
pub(crate) fn clean_channel(raw: &str) -> String {
    let trimmed = raw.trim();
    let trimmed = trimmed.strip_suffix(" - Topic").unwrap_or(trimmed);
    let trimmed = match trimmed.strip_suffix("VEVO") {
        Some(base) if !base.trim().is_empty() => base,
        _ => trimmed,
    };
    trimmed.trim().to_string()
}

// the first of these that has one
fn year_from(dates: &[&serde_json::Value]) -> Option<i64> {
    dates.iter().find_map(|date| match date {
        serde_json::Value::String(date) => year_in(date),
        date => year_in(&date.as_i64()?.to_string()),
    })
}

fn non_empty(s: &Option<String>) -> Option<String> {
    s.as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

// returns (title, artist, album); artist and album are empty when unknown
pub(super) fn derive_track_info(meta: &YtdlpMetadata) -> (String, String, String) {
    let explicit_artist = non_empty(&meta.artist).or_else(|| non_empty(&meta.creator));
    let channel = non_empty(&meta.uploader)
        .or_else(|| non_empty(&meta.channel))
        .map(|c| clean_channel(&c));

    let (title, artist) = if let Some(track) = non_empty(&meta.track) {
        (clean_title(&track), explicit_artist.or(channel))
    } else {
        let raw_title = non_empty(&meta.title).unwrap_or_default();
        match explicit_artist {
            Some(artist) => (clean_title(&raw_title), Some(artist)),
            None => {
                // typical music upload title: "Artist - Song (Official Video)"
                let split = [" - ", " – ", " — "]
                    .iter()
                    .find_map(|sep| raw_title.split_once(sep));
                match split {
                    Some((left, right)) if !left.trim().is_empty() && !right.trim().is_empty() => {
                        (clean_title(right), Some(collapse_whitespace(left)))
                    }
                    _ => (clean_title(&raw_title), channel),
                }
            }
        }
    };

    let title = if title.is_empty() {
        "Unknown Title".to_string()
    } else {
        title
    };
    let artist = artist.unwrap_or_default();
    let album = non_empty(&meta.album).unwrap_or_default();

    (title, artist, album)
}

const MAX_NAME: usize = 255; // bytes in the name of a file, on Linux
// for the artist and for the title: together, with a number and the extension, they have to fit
const MAX_PART: usize = 110;

// safe on every platform: strips characters Windows/macOS/Linux reject, trailing dots and
// spaces (Windows), reserved device names, and caps the length. In bytes, as Linux does: a
// Japanese letter is 3 of them
pub(crate) fn sanitize_filename(name: &str) -> String {
    const RESERVED: &[&str] = &[
        "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7",
        "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    ];

    let mut length = 0;
    let replaced: String = name
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .take_while(|c| {
            length += c.len_utf8();
            length <= MAX_PART
        })
        .collect();

    let trimmed = replaced
        .trim()
        .trim_end_matches(['.', ' '])
        .to_string();

    if trimmed.is_empty() {
        return "Unknown".to_string();
    }
    if RESERVED.contains(&trimmed.to_uppercase().as_str()) {
        return format!("_{trimmed}");
    }
    trimmed
}

// ---- file helpers ----

// rename, falling back to copy+delete when source and destination are on different
// drives/filesystems (e.g. app data on C:, music on D:)
pub(super) async fn move_file(from: &Path, to: &Path) -> Result<(), String> {
    if tokio::fs::rename(from, to).await.is_ok() {
        return Ok(());
    }
    tokio::fs::copy(from, to)
        .await
        .map_err(|e| format!("failed to move file into the library: {e}"))?;
    let _ = tokio::fs::remove_file(from).await;
    Ok(())
}

pub(crate) fn unique_path(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let first = dir.join(format!("{stem}.{ext}"));
    if !first.exists() {
        return first;
    }
    (2..)
        .map(|n| {
            let end = format!(" ({n}).{ext}");
            // a long name has to make room for the number
            let mut length = stem.len().min(MAX_NAME.saturating_sub(end.len()));
            while !stem.is_char_boundary(length) {
                length -= 1;
            }
            dir.join(format!("{}{end}", &stem[..length]))
        })
        .find(|p| !p.exists())
        .expect("unbounded search always finds a free name")
}

// cover art + duration straight from the finished file
fn read_file_details(path: &Path) -> (Option<(String, String)>, Option<i64>) {
    let Ok(tagged) = Probe::open(path).and_then(|p| p.read()) else {
        return (None, None);
    };

    let duration = tagged.properties().duration().as_millis() as i64;
    let duration = (duration > 0).then_some(duration);

    let picture = tagged
        .primary_tag()
        .or_else(|| tagged.first_tag())
        .and_then(|tag| {
            tag.pictures()
                .iter()
                .find(|p| p.pic_type() == lofty::picture::PictureType::CoverFront)
                .or_else(|| tag.pictures().first())
                .map(|pic| {
                    let mime = pic
                        .mime_type()
                        .map(|m| m.to_string())
                        .unwrap_or_else(|| "image/jpeg".to_string());
                    (general_purpose::STANDARD.encode(pic.data()), mime)
                })
        });

    (picture, duration)
}

fn default_cover() -> (String, String) {
    (general_purpose::STANDARD.encode(DEFAULT_COVER), "image/png".to_string())
}

// ---- yt-dlp invocation ----

fn validate_job_id(job_id: &str) -> Result<(), String> {
    let ok = !job_id.is_empty()
        && job_id.len() <= 64
        && job_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    if ok {
        Ok(())
    } else {
        Err("invalid job id".to_string())
    }
}

pub(super) fn validate_url(url: &str) -> Result<String, String> {
    let url = url.trim();
    let lower = url.to_ascii_lowercase();
    if lower.starts_with("https://") || lower.starts_with("http://") {
        Ok(url.to_string())
    } else {
        Err("that doesn't look like a link; paste a full http(s):// URL".to_string())
    }
}

fn parse_progress(line: &str) -> Option<f64> {
    // "<status> <downloaded> <total> <total_estimate>", missing values print as "NA"
    let mut parts = line.split_whitespace();
    let _status = parts.next()?;
    let downloaded: f64 = parts.next()?.parse().ok()?;
    let total = parts.next().and_then(|t| t.parse::<f64>().ok());
    let estimate = parts.next().and_then(|t| t.parse::<f64>().ok());
    let total = total.or(estimate).filter(|t| *t > 0.0)?;
    Some((downloaded / total * 100.0).clamp(0.0, 100.0))
}

// yt-dlp prints a lot; keep only what's useful for an error message
pub(super) fn summarize_error(stderr_tail: &VecDeque<String>) -> String {
    let errors: Vec<&str> = stderr_tail
        .iter()
        .map(String::as_str)
        .filter(|l| l.starts_with("ERROR:"))
        .collect();

    let message = if errors.is_empty() {
        stderr_tail
            .iter()
            .rev()
            .take(3)
            .rev()
            .cloned()
            .collect::<Vec<_>>()
            .join("\n")
    } else {
        errors.join("\n")
    };

    if message.trim().is_empty() {
        "yt-dlp exited without an error message".to_string()
    } else {
        message
            .trim_start_matches("ERROR:")
            .trim()
            .to_string()
    }
}

// like lines(), but a non-UTF-8 byte can't stop us reading: if we stopped draining the
// pipe, yt-dlp would block on a full buffer and the download would hang forever
async fn next_line_lossy<R: tokio::io::AsyncBufRead + Unpin>(reader: &mut R) -> Option<String> {
    let mut buf = Vec::new();
    match reader.read_until(b'\n', &mut buf).await {
        Ok(0) | Err(_) => None,
        Ok(_) => Some(
            String::from_utf8_lossy(&buf)
                .trim_end_matches(['\r', '\n'])
                .to_string(),
        ),
    }
}

fn emit_song_progress(app: &AppHandle, job_id: &str, stage: &'static str, percent: Option<f64>) {
    let _ = app.emit(
        "song-download-progress",
        SongProgress {
            job_id: job_id.to_string(),
            stage,
            percent,
        },
    );
}

// step 1: download + extract metadata, stage the file, return it for the user to review/edit.
// does NOT touch the database.
#[tauri::command]
pub async fn download_song(
    app: AppHandle,
    jobs: tauri::State<'_, DownloadJobs>,
    job_id: String,
    url: String,
    format: AudioFormat,
) -> Result<ExtractedTrack, String> {
    validate_job_id(&job_id)?;
    let url = validate_url(&url)?;

    let ytdlp = resolve_tool(&app, Tool::Ytdlp).ok_or("yt-dlp is not installed")?;
    let ffmpeg = resolve_tool(&app, Tool::Ffmpeg).ok_or("FFmpeg is not installed")?;
    let js_runtime = resolve_tool(&app, Tool::Js);

    let job_dir = jobs_dir(&app)?.join(&job_id);
    tokio::fs::create_dir_all(&job_dir)
        .await
        .map_err(|e| e.to_string())?;

    let mut command = hidden_command(&ytdlp.path);
    command
        // a user's own yt-dlp config could change output paths/format and break parsing
        .arg("--ignore-config")
        .arg("--no-playlist")
        // a bare playlist link would otherwise download every entry
        .args(["--playlist-items", "1"])
        .args(["--ffmpeg-location", &ffmpeg.path.to_string_lossy()])
        .args(format.args())
        .args(["--parse-metadata", RELEASE_DATE])
        .args(["--embed-metadata", "--embed-thumbnail", "--convert-thumbnails", "jpg"])
        // square cover art: centre-crop to the shorter side (works for portrait thumbnails too)
        .args([
            "--ppa",
            "ThumbnailsConvertor+ffmpeg_o:-vf \"crop='min(iw,ih)':'min(iw,ih)'\"",
        ])
        // keep file mtime = download time so stale-staging cleanup works
        .arg("--no-mtime")
        .args(["--encoding", "utf-8"])
        .args(["--newline", "--progress"])
        .args([
            "--progress-template",
            &format!(
                "download:{PROGRESS_MARKER} %(progress.status)s %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s"
            ),
        ])
        .args([
            "--progress-template",
            &format!("postprocess:{POSTPROCESS_MARKER} %(progress.postprocessor)s"),
        ])
        .args([
            "--print",
            &format!(
                "after_move:{JSON_MARKER}%(.{{title,track,artist,artists,creator,creators,uploader,channel,album,album_artist,album_artists,track_number,disc_number,release_date,release_year,upload_date,duration,filepath}})j"
            ),
        ])
        .args(["--output", &job_dir.join("%(id)s.%(ext)s").to_string_lossy()]);

    if let Some(js) = &js_runtime {
        command.args([
            "--js-runtimes",
            &format!("{}:{}", js.program, js.path.to_string_lossy()),
        ]);
    }

    command
        // "--" so a URL can never be parsed as an option
        .arg("--")
        .arg(&url)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let (cancel_tx, cancel_rx) = oneshot::channel();
    jobs.0
        .lock()
        .map_err(|e| e.to_string())?
        .insert(job_id.clone(), cancel_tx);
    let _guard = JobGuard {
        jobs: jobs.inner(),
        id: job_id.clone(),
    };

    emit_song_progress(&app, &job_id, "starting", None);

    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(e) => {
            let _ = tokio::fs::remove_dir_all(&job_dir).await;
            return Err(format!("could not start yt-dlp: {e}"));
        }
    };

    let stdout = child.stdout.take().ok_or("no stdout")?;
    let stderr = child.stderr.take().ok_or("no stderr")?;

    let stdout_app = app.clone();
    let stdout_job = job_id.clone();
    let stdout_task = tokio::spawn(async move {
        let mut reader = BufReader::new(stdout);
        let mut json: Option<String> = None;
        let mut last_percent: f64 = -1.0;

        while let Some(line) = next_line_lossy(&mut reader).await {
            if let Some(rest) = line.strip_prefix(JSON_MARKER) {
                json = Some(rest.to_string());
            } else if let Some(rest) = line.strip_prefix(PROGRESS_MARKER) {
                if let Some(percent) = parse_progress(rest) {
                    // don't flood the UI: only report whole-percent changes
                    if percent.floor() != last_percent.floor() || percent >= 100.0 {
                        last_percent = percent;
                        emit_song_progress(&stdout_app, &stdout_job, "downloading", Some(percent));
                    }
                }
            }
        }
        json
    });

    let stderr_app = app.clone();
    let stderr_job = job_id.clone();
    let stderr_task = tokio::spawn(async move {
        let mut reader = BufReader::new(stderr);
        let mut tail: VecDeque<String> = VecDeque::new();
        let mut processing = false;

        while let Some(line) = next_line_lossy(&mut reader).await {
            if line.starts_with(POSTPROCESS_MARKER) {
                if !processing {
                    processing = true;
                    emit_song_progress(&stderr_app, &stderr_job, "processing", None);
                }
                continue;
            }
            if tail.len() >= 40 {
                tail.pop_front();
            }
            tail.push_back(line);
        }
        tail
    });

    let status = tokio::select! {
        status = child.wait() => status.map_err(|e| e.to_string()),
        _ = cancel_rx => {
            let _ = child.kill().await;
            stdout_task.abort();
            stderr_task.abort();
            let _ = tokio::fs::remove_dir_all(&job_dir).await;
            return Err("cancelled".to_string());
        }
    };

    let json_line = stdout_task.await.unwrap_or(None);
    let stderr_tail = stderr_task.await.unwrap_or_default();

    let status = match status {
        Ok(status) => status,
        Err(e) => {
            let _ = tokio::fs::remove_dir_all(&job_dir).await;
            return Err(e);
        }
    };

    if !status.success() {
        let _ = tokio::fs::remove_dir_all(&job_dir).await;
        return Err(summarize_error(&stderr_tail));
    }

    let metadata: YtdlpMetadata = json_line
        .and_then(|line| serde_json::from_str(&line).ok())
        .unwrap_or_default();

    // prefer the exact path yt-dlp reports; fall back to whatever song is in the job folder
    let reported = metadata
        .filepath
        .as_ref()
        .map(PathBuf::from)
        .filter(|p| p.is_file());
    let downloaded_path = match reported {
        Some(path) => path,
        None => {
            let mut found = None;
            if let Ok(mut entries) = tokio::fs::read_dir(&job_dir).await {
                while let Ok(Some(entry)) = entries.next_entry().await {
                    let path = entry.path();
                    if audio_extension(&path).is_some() {
                        found = Some(path);
                        break;
                    }
                }
            }
            match found {
                Some(path) => path,
                None => {
                    let _ = tokio::fs::remove_dir_all(&job_dir).await;
                    return Err("yt-dlp finished but produced no audio file".to_string());
                }
            }
        }
    };

    // not always the one that was picked, see AudioFormat
    let Some(ext) = audio_extension(&downloaded_path) else {
        let _ = tokio::fs::remove_dir_all(&job_dir).await;
        return Err(format!("yt-dlp made an unexpected file: {}", downloaded_path.display()));
    };

    let (title, artist, album) = derive_track_info(&metadata);
    let album_artist = non_empty(&metadata.album_artist);
    // only when they're what `artist` was taken from
    let artists = if non_empty(&metadata.artist).is_some() {
        metadata.artists.unwrap_or_default()
    } else {
        metadata.creators.unwrap_or_default()
    };
    let track_number = metadata.track_number.as_i64().filter(|n| *n > 0);
    let disc_number = metadata.disc_number.as_i64().filter(|n| *n > 0);
    let release_year = year_from(&[&metadata.release_date, &metadata.release_year]);
    let upload_year = year_from(&[&metadata.upload_date]);

    // move into staging (not the real library yet) — final filename/location depends on
    // whatever the user confirms, which may differ from this extracted metadata
    let staging_dir = pending_dir(&app)?;
    tokio::fs::create_dir_all(&staging_dir)
        .await
        .map_err(|e| e.to_string())?;
    let staged_path = staging_dir.join(format!("{job_id}.{ext}"));
    move_file(&downloaded_path, &staged_path).await?;
    let _ = tokio::fs::remove_dir_all(&job_dir).await;

    let file_size = tokio::fs::metadata(&staged_path)
        .await
        .map_err(|e| e.to_string())?
        .len() as i64;

    // tag reading is blocking file IO — keep it off the async runtime
    let details_path = staged_path.clone();
    let (picture, file_duration) =
        tokio::task::spawn_blocking(move || read_file_details(&details_path))
            .await
            .map_err(|e| e.to_string())?;

    let duration_ms = metadata
        .duration
        .map(|d| (d * 1000.0) as i64)
        .filter(|d| *d > 0)
        .or(file_duration)
        .unwrap_or(0);

    let (thumbnail_base64, thumbnail_mime) = picture.unwrap_or_else(default_cover);

    Ok(ExtractedTrack {
        file_path: staged_path.to_string_lossy().to_string(),
        title,
        artist,
        artists,
        album,
        album_artist,
        album_artists: metadata.album_artists.unwrap_or_default(),
        track_number,
        track_total: None, // from the album link, see playlist_listing.rs
        disc_number,
        release_year,
        upload_year,
        album_id: None,
        duration_ms,
        file_format: ext.to_string(),
        file_size,
        thumbnail_base64: Some(thumbnail_base64),
        thumbnail_mime: Some(thumbnail_mime),
    })
}

#[tauri::command]
pub fn cancel_song_download(jobs: tauri::State<'_, DownloadJobs>, job_id: String) -> bool {
    let sender = jobs.0.lock().ok().and_then(|mut map| map.remove(&job_id));
    match sender {
        Some(tx) => tx.send(()).is_ok(),
        None => false,
    }
}

// step 2: user has reviewed/edited the metadata — finalize the file location and insert.
#[tauri::command]
pub async fn confirm_track_import(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    extracted: ExtractedTrack,
    on_same: OnSame,
) -> Result<DownloadResult, String> {
    let staged_path = ensure_in_pending_dir(&app, Path::new(&extracted.file_path))?;

    let title = extracted.title.trim().to_string();
    let artist = extracted.artist.trim().to_string();
    let album = extracted.album.trim().to_string();
    if title.is_empty() {
        return Err("title can't be empty".to_string());
    }

    let music_dir = resolve_music_dir(&app)?;
    tokio::fs::create_dir_all(&music_dir)
        .await
        .map_err(|e| format!("could not create music folder {}: {e}", music_dir.display()))?;

    let ext = sanitize_filename(&extracted.file_format);
    let stem = format!(
        "{} - {}",
        sanitize_filename(if artist.is_empty() { "Unknown Artist" } else { &artist }),
        sanitize_filename(&title)
    );
    let preferred_path = music_dir.join(format!("{stem}.{ext}"));

    if let Some(same) = state.find_same_song(&title, &artist).await? {
        let path = PathBuf::from(&same.file_path);
        let is_same_kind = path.extension().is_some_and(|e| e.eq_ignore_ascii_case(&ext));
        let is_file_lost = !path.exists() && path.parent().is_some_and(Path::exists);
        if is_file_lost && is_same_kind {
            // the db row outlived its file; put the new download where the row expects it
            move_file(&staged_path, &path).await?;
            return Ok(DownloadResult { id: same.id, duplicate: true, same: None });
        }
        // it can be another version, like a live one, so only the user knows
        match on_same {
            _ if is_file_lost => {}
            OnSame::AddBoth => {}
            OnSame::Ask => {
                return Ok(DownloadResult { id: same.id, duplicate: true, same: Some(same) })
            }
            OnSame::KeepMine => {
                let _ = tokio::fs::remove_file(&staged_path).await;
                return Ok(DownloadResult { id: same.id, duplicate: true, same: None });
            }
        }
    }

    // a song that was renamed since, and whose file is gone
    if !preferred_path.exists() {
        if let Some(id) = state.track_exists(&preferred_path.to_string_lossy()).await? {
            move_file(&staged_path, &preferred_path).await?;
            return Ok(DownloadResult { id, duplicate: true, same: None });
        }
    }

    // an unrelated file with the same name on disk must never be overwritten
    let final_path = unique_path(&music_dir, &stem, &ext);

    let confirmed = ExtractedTrack {
        file_path: final_path.to_string_lossy().to_string(),
        title,
        artist,
        album,
        ..extracted
    };

    let (tag_path, track) = (staged_path.clone(), confirmed.clone());
    if let Err(e) = tokio::task::spawn_blocking(move || write_tags(&tag_path, &track))
        .await
        .map_err(|e| e.to_string())?
    {
        // not fatal: the database has the right metadata either way
        eprintln!("could not write tags to {}: {e}", staged_path.display());
    }

    move_file(&staged_path, &final_path).await?;

    let id = state.add_track(confirmed).await?;

    Ok(DownloadResult {
        id: id.abs(),
        duplicate: id < 0,
        same: None,
    })
}

// user backed out of the edit step without confirming — clean up the staged file
#[tauri::command]
pub async fn discard_pending_download(app: AppHandle, file_path: String) -> Result<(), String> {
    match ensure_in_pending_dir(&app, Path::new(&file_path)) {
        Ok(path) => tokio::fs::remove_file(&path)
            .await
            .map_err(|e| e.to_string()),
        // already gone is fine
        Err(_) if !Path::new(&file_path).exists() => Ok(()),
        Err(e) => Err(e),
    }
}

// ---- the list of downloads, for after a restart ----

#[derive(Debug, Serialize)]
pub struct PendingFile {
    job_id: String,
    file_path: String,
    // not in the list, as it's large and in the file anyway
    thumbnail_base64: String,
    thumbnail_mime: String,
}

#[derive(Debug, Serialize)]
pub struct SavedDownloads {
    list: Option<String>,
    files: Vec<PendingFile>, // the downloaded songs of the list that are still there
}

fn pending_files(dir: &Path, list: &str) -> Vec<PendingFile> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    entries
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            let job_id = job_of(&path).filter(|id| list.contains(id))?.to_string();
            let (picture, _) = read_file_details(&path);
            let (thumbnail_base64, thumbnail_mime) = picture.unwrap_or_else(default_cover);
            let file_path = path.to_string_lossy().to_string();
            Some(PendingFile { job_id, file_path, thumbnail_base64, thumbnail_mime })
        })
        .collect()
}

#[tauri::command]
pub async fn load_downloads(app: AppHandle) -> Result<SavedDownloads, String> {
    let Some(list) = read_list(&app).await? else {
        return Ok(SavedDownloads { list: None, files: Vec::new() });
    };
    let dir = pending_dir(&app)?;
    tokio::task::spawn_blocking(move || SavedDownloads {
        files: pending_files(&dir, &list),
        list: Some(list),
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn save_downloads(app: AppHandle, list: String) -> Result<(), String> {
    let path = list_path(&app)?;
    // not directly: when the app is closed halfway, the old list is still there
    let new = path.with_extension("json.new");
    tokio::fs::write(&new, list).await.map_err(|e| e.to_string())?;
    tokio::fs::rename(&new, &path).await.map_err(|e| e.to_string())
}

// startup cleanup: no yt-dlp job survives a restart, and a file in pending-imports that isn't
// in the list of downloads can't be added anymore. Only after 24h, in case the list is behind
pub async fn cleanup_download_dirs(app: &AppHandle) -> Result<(), String> {
    let jobs = jobs_dir(app)?;
    if jobs.exists() {
        let _ = tokio::fs::remove_dir_all(&jobs).await;
    }

    let dir = pending_dir(app)?;
    if !dir.exists() {
        return Ok(());
    }

    let list = read_list(app).await?.unwrap_or_default();
    remove_abandoned(&dir, &list, SystemTime::now() - Duration::from_secs(24 * 60 * 60)).await
}

async fn remove_abandoned(dir: &Path, list: &str, cutoff: SystemTime) -> Result<(), String> {
    let mut entries = tokio::fs::read_dir(dir).await.map_err(|e| e.to_string())?;

    while let Some(entry) = entries.next_entry().await.map_err(|e| e.to_string())? {
        if job_of(&entry.path()).is_some_and(|id| list.contains(id)) {
            continue;
        }
        if let Ok(modified) = entry.metadata().await.and_then(|m| m.modified()) {
            if modified < cutoff {
                let _ = tokio::fs::remove_file(entry.path()).await;
            }
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use lofty::prelude::Accessor;
    use lofty::tag::ItemKey;

    fn meta(title: &str, uploader: &str) -> YtdlpMetadata {
        YtdlpMetadata {
            title: Some(title.to_string()),
            uploader: Some(uploader.to_string()),
            ..Default::default()
        }
    }

    #[test]
    fn cleans_noise_from_titles() {
        assert_eq!(clean_title("Never Gonna Give You Up (Official Music Video)"), "Never Gonna Give You Up");
        assert_eq!(clean_title("Song [Lyrics]"), "Song");
        assert_eq!(clean_title("Song (Official Audio) [4K]"), "Song");
        assert_eq!(clean_title("Song (feat. Someone)"), "Song (feat. Someone)");
        assert_eq!(clean_title("Song (Live) (Official Video)"), "Song (Live)");
        assert_eq!(clean_title("Song (2011 Remaster)"), "Song (2011 Remaster)");
        assert_eq!(clean_title("(Official Video)"), "(Official Video)");
        assert_eq!(clean_title("Unclosed (bracket"), "Unclosed (bracket");
    }

    #[test]
    fn splits_artist_from_video_title() {
        let (title, artist, album) =
            derive_track_info(&meta("Rick Astley - Never Gonna Give You Up (Official Video)", "Rick Astley"));
        assert_eq!(title, "Never Gonna Give You Up");
        assert_eq!(artist, "Rick Astley");
        assert_eq!(album, "");
    }

    #[test]
    fn prefers_music_metadata() {
        let m = YtdlpMetadata {
            title: Some("whatever video title".into()),
            track: Some("Real Song".into()),
            artist: Some("Real Artist".into()),
            album: Some("Real Album".into()),
            uploader: Some("Real Artist - Topic".into()),
            ..Default::default()
        };
        assert_eq!(
            derive_track_info(&m),
            ("Real Song".into(), "Real Artist".into(), "Real Album".into())
        );
    }

    #[test]
    fn falls_back_to_cleaned_channel() {
        let (title, artist, _) = derive_track_info(&meta("Me at the zoo", "jawed"));
        assert_eq!((title.as_str(), artist.as_str()), ("Me at the zoo", "jawed"));
        assert_eq!(clean_channel("Daft Punk - Topic"), "Daft Punk");
        assert_eq!(clean_channel("RickAstleyVEVO"), "RickAstley");
        assert_eq!(clean_channel("VEVO"), "VEVO");
    }

    #[test]
    fn reads_album_details_from_json() {
        let m: YtdlpMetadata =
            serde_json::from_str(r#"{"album":"X","album_artist":"Y","track_number":3,"artists":["P","Q"],"creators":null}"#).unwrap();
        assert_eq!(m.album_artist.as_deref(), Some("Y"));
        assert_eq!(m.track_number.as_i64(), Some(3));
        assert_eq!(m.disc_number.as_i64(), None);
        assert_eq!(m.artists.unwrap(), ["P", "Q"]);
        // an odd number must not throw the title away
        let m: YtdlpMetadata =
            serde_json::from_str(r#"{"title":"T","track_number":"A1"}"#).unwrap();
        assert_eq!((m.title.as_deref(), m.track_number.as_i64()), (Some("T"), None));
    }

    #[test]
    fn reads_the_years() {
        let years = |json: &str| {
            let m: YtdlpMetadata = serde_json::from_str(json).unwrap();
            (year_from(&[&m.release_date, &m.release_year]), year_from(&[&m.upload_date]))
        };
        assert_eq!(years(r#"{"release_date":"19871112","upload_date":"20210101"}"#), (Some(1987), Some(2021)));
        assert_eq!(years(r#"{"release_date":null,"release_year":1987}"#), (Some(1987), None));
        assert_eq!(years(r#"{"upload_date":"20240529"}"#), (None, Some(2024)));
        assert_eq!(years(r#"{"release_date":"?","release_year":"","upload_date":7}"#), (None, None));
    }

    #[test]
    fn handles_missing_metadata() {
        let (title, artist, album) = derive_track_info(&YtdlpMetadata::default());
        assert_eq!(
            (title.as_str(), artist.as_str(), album.as_str()),
            ("Unknown Title", "", "")
        );
    }

    #[test]
    fn sanitizes_filenames_for_all_platforms() {
        assert_eq!(sanitize_filename("AC/DC: Live?"), "AC_DC_ Live_");
        assert_eq!(sanitize_filename("trailing dots..."), "trailing dots");
        assert_eq!(sanitize_filename("con"), "_con");
        assert_eq!(sanitize_filename("   "), "Unknown");
        assert_eq!(sanitize_filename("tab\there"), "tab_here");
        assert_eq!(sanitize_filename(&"x".repeat(500)).len(), MAX_PART);
        assert_eq!(sanitize_filename(&"あ".repeat(500)), "あ".repeat(MAX_PART / 3));
    }

    #[test]
    fn a_long_name_makes_room_for_its_number() {
        let dir = std::env::temp_dir().join(format!("tamaureus-long-name-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let stem = "あ".repeat(83); // 249 bytes
        let first = unique_path(&dir, &stem, "mp3");
        assert_eq!(first, dir.join(format!("{stem}.mp3")));
        std::fs::write(&first, "").unwrap();
        let second = unique_path(&dir, &stem, "mp3");
        assert_eq!(second, dir.join(format!("{} (2).mp3", "あ".repeat(82))));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn knows_the_formats() {
        for (name, format) in [("m4a", AudioFormat::M4a), ("mp3", AudioFormat::Mp3), ("ogg", AudioFormat::Ogg)] {
            assert_eq!(serde_json::from_value::<AudioFormat>(name.into()).unwrap(), format);
            assert_eq!(audio_extension(Path::new(&format!("/a/b.{name}"))), Some(name));
        }
        assert!(serde_json::from_str::<AudioFormat>("\"--exec\"").is_err());
        assert_eq!(audio_extension(Path::new("/a/cover.jpg")), None);
    }

    #[test]
    fn parses_progress_lines() {
        assert_eq!(parse_progress(" downloading 50 200 NA"), Some(25.0));
        assert_eq!(parse_progress(" downloading 50 NA 100"), Some(50.0));
        assert_eq!(parse_progress(" downloading 50 NA NA"), None);
        assert_eq!(parse_progress(" finished 200 200 NA"), Some(100.0));
    }

    // needs a real yt-dlp output file: TAMA_TEST_MP3=/path/to/file.mp3 cargo test -- --ignored
    #[test]
    #[ignore]
    fn writes_tags_and_reads_cover_from_real_file() {
        let source = std::env::var("TAMA_TEST_MP3").expect("set TAMA_TEST_MP3");
        let copy = std::env::temp_dir().join(format!("tama-tag-test-{}.mp3", std::process::id()));
        std::fs::copy(&source, &copy).unwrap();

        let (cover, duration) = read_file_details(&copy);
        let (b64, mime) = cover.expect("embedded cover");
        assert!(!b64.is_empty());
        assert_eq!(mime, "image/jpeg");
        assert!(duration.unwrap() > 0);

        let track = ExtractedTrack {
            title: "New Title".into(),
            artist: "New Artist".into(),
            artists: vec!["New".into(), "Artist".into()],
            album: "New Album".into(),
            album_artist: Some("New Album Artist".into()),
            ..Default::default()
        };
        write_tags(&copy, &track).unwrap();
        let tagged = Probe::open(&copy).unwrap().read().unwrap();
        let tag = tagged.primary_tag().unwrap();
        assert_eq!(tag.title().as_deref(), Some("New Title"));
        assert_eq!(tag.artist().as_deref(), Some("New Artist"));
        assert_eq!(tag.album().as_deref(), Some("New Album"));
        assert_eq!(tag.get_string(&ItemKey::AlbumArtist), Some("New Album Artist"));
        assert_eq!(tag.get_strings(&ItemKey::TrackArtists).collect::<Vec<_>>(), ["New", "Artist"]);
        // rewriting the text tags must keep the cover art
        assert!(read_file_details(&copy).0.is_some());

        let _ = std::fs::remove_file(&copy);
    }

    #[tokio::test]
    async fn downloads_in_the_list_are_kept_and_found_again() {
        let dir = std::env::temp_dir().join(format!("tamaureus-pending-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for name in ["listed-1.mp3", "gone-2.mp3"] {
            std::fs::write(dir.join(name), "").unwrap();
        }
        let list = r#"{"jobs":[{"id":"listed-1"},{"id":"not-downloaded-3"}]}"#;

        // both are older than this
        let later = SystemTime::now() + Duration::from_secs(60);
        remove_abandoned(&dir, list, later).await.unwrap();
        assert!(!dir.join("gone-2.mp3").exists());

        let files = pending_files(&dir, list);
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].job_id, "listed-1");
        assert_eq!(files[0].file_path, dir.join("listed-1.mp3").to_string_lossy());
        assert_eq!(files[0].thumbnail_mime, "image/png"); // the default one
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejects_non_urls() {
        assert!(validate_url("--exec rm").is_err());
        assert!(validate_url("ftp://x").is_err());
        assert!(validate_url("  https://youtu.be/abc ").is_ok());
        assert!(validate_job_id("abc-123").is_ok());
        assert!(validate_job_id("../etc").is_err());
    }
}
