// Looking up which songs are in an online playlist, without downloading any of them.
// The songs the user picks are then downloaded one by one, see download_track.rs

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet, VecDeque};
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;
use tauri::AppHandle;

use crate::models::{AppState, Track};
use crate::utils::download_track::{
    derive_track_info, summarize_error, validate_url, YtdlpMetadata,
};
use crate::utils::ytdlp_controller::{hidden_command, resolve_tool, Tool};

// some never end, like YouTube's mixes
const MAX_SONGS: usize = 500;
const TIMEOUT: Duration = Duration::from_secs(90);

// how large the covers are shown, on a sharp screen
const SONG_COVER_WIDTH: u32 = 100;
const PLAYLIST_COVER_WIDTH: u32 = 480;

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct RawThumbnail {
    url: String,
    width: Option<u32>,
}

// a playlist, or a song in one
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct RawEntry {
    id: Option<String>,
    title: Option<String>,
    url: Option<String>,
    webpage_url: Option<String>,
    uploader: Option<String>,
    channel: Option<String>,
    duration: Option<f64>, // seconds
    availability: Option<String>,
    playlist_count: Option<usize>,
    thumbnails: Option<Vec<RawThumbnail>>,
    entries: Option<Vec<Option<RawEntry>>>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PlaylistEntry {
    pub url: String,
    pub title: String,
    pub artist: String, // "" = unknown
    pub duration_ms: Option<i64>,
    pub available: bool,       // false = private or deleted
    pub track_id: Option<i64>, // the song in the library, if it was downloaded before
    pub thumbnail: Option<String>, // a link, not every site has them
    pub track_number: Option<i64>, // only for an album
    // it's in the library, on this album, but without a number
    pub needs_number: bool,
}

#[derive(Debug, Serialize)]
pub struct PlaylistListing {
    pub title: String,
    pub thumbnail: Option<String>,
    pub entries: Vec<PlaylistEntry>,
    pub truncated: bool, // there were more than MAX_SONGS
    pub is_album: bool,
    pub track_total: Option<i64>, // only for an album
}

// The same for every way to link to a song, to recognize the ones that were downloaded before
fn link_key(link: &str) -> String {
    let link = link.trim();
    let link = link.split_once("://").map_or(link, |(_, rest)| rest);
    let link = link.split('#').next().unwrap_or_default();
    let (address, query) = link.split_once('?').unwrap_or((link, ""));
    let address = address.trim_end_matches('/');
    let (host, path) = address.split_once('/').unwrap_or((address, ""));
    let host = host.to_lowercase();
    let host = ["www.", "m.", "music."]
        .iter()
        .fold(host.as_str(), |h, prefix| h.strip_prefix(prefix).unwrap_or(h));

    let params: Vec<(&str, &str)> =
        query.split('&').filter_map(|pair| pair.split_once('=')).collect();

    if host == "youtu.be" {
        return format!("youtube:{path}");
    }
    if host == "youtube.com" {
        if let Some((_, id)) = params.iter().find(|(name, _)| *name == "v") {
            return format!("youtube:{id}");
        }
        if let Some(id) = path.strip_prefix("shorts/") {
            return format!("youtube:{id}");
        }
    }

    // where the link was shared from says nothing about the song
    let params: Vec<String> = params
        .into_iter()
        .filter(|(name, _)| !name.starts_with("utm_") && !["si", "in", "from"].contains(name))
        .map(|(name, value)| format!("{name}={value}"))
        .collect();
    format!("{host}/{path}?{}", params.join("&"))
}

fn is_available(entry: &RawEntry) -> bool {
    let title = entry.title.as_deref().unwrap_or_default().trim();
    !matches!(title, "[Private video]" | "[Deleted video]" | "[Unavailable video]")
        && !matches!(
            entry.availability.as_deref(),
            Some("private" | "premium_only" | "subscriber_only" | "needs_auth")
        )
}

// the smallest one that's still sharp at this width, or else the largest
fn pick_thumbnail(entry: &RawEntry, width: u32) -> Option<String> {
    let sized = || {
        entry
            .thumbnails
            .iter()
            .flatten()
            .filter(|t| t.url.starts_with("https://"))
            .filter_map(|t| Some((t.width?, &t.url)))
    };
    sized()
        .filter(|(w, _)| *w >= width)
        .min_by_key(|(w, _)| *w)
        .or_else(|| sized().max_by_key(|(w, _)| *w))
        .map(|(_, url)| url.clone())
}

// Some sites only list the links, but most of those have the name in it:
// ".../artist/my-song" is "my song"
fn name_from_link(link: &str) -> Option<String> {
    let address = link.split(['?', '#']).next().unwrap_or(link).trim_end_matches('/');
    let name = address.rsplit('/').next().unwrap_or_default().replace(['-', '_'], " ");
    let is_name = name.chars().any(char::is_alphabetic) && !name.contains(['%', '.']);
    is_name.then(|| name.trim().to_string())
}

// The title of an album on YouTube Music, whose songs are in the order of the album. Those
// playlists have an id of their own kind and are called "Album - Title"
fn album_title(playlist: &RawEntry) -> Option<&str> {
    if !playlist.id.as_deref()?.starts_with("OLAK5uy_") {
        return None;
    }
    let title = playlist.title.as_deref().unwrap_or_default().trim();
    Some(title.strip_prefix("Album - ").unwrap_or(title).trim())
}

// a playlist can contain playlists, like the tabs of a channel
fn collect(entries: Vec<Option<RawEntry>>, songs: &mut Vec<RawEntry>) {
    for entry in entries {
        // one that can't be shown still has its place in the list
        let mut entry = entry.unwrap_or_default();
        match entry.entries.take() {
            Some(inner) => collect(inner, songs),
            None => songs.push(entry),
        }
    }
}

// `library`: the link_key of every downloaded song, and its id
fn read_listing(json: &str, library: &HashMap<String, i64>) -> Result<PlaylistListing, String> {
    let mut playlist: RawEntry =
        serde_json::from_str(json).map_err(|e| format!("could not read the playlist: {e}"))?;
    let Some(entries) = playlist.entries.take() else {
        return Err("this link isn't a playlist".to_string());
    };

    let album = album_title(&playlist).map(str::to_string);
    let is_album = album.is_some();

    let mut songs = Vec::new();
    collect(entries, &mut songs);
    let track_total = is_album.then(|| songs.len().max(playlist.playlist_count.unwrap_or(0)) as i64);
    let truncated = songs.len() > MAX_SONGS
        || playlist.playlist_count.is_some_and(|count| count > MAX_SONGS);
    songs.truncate(MAX_SONGS);
    let thumbnail = pick_thumbnail(&playlist, PLAYLIST_COVER_WIDTH)
        .or_else(|| songs.iter().find_map(|song| pick_thumbnail(song, PLAYLIST_COVER_WIDTH)));

    let mut seen = HashSet::new();
    let entries: Vec<PlaylistEntry> = songs
        .into_iter()
        .enumerate()
        .filter_map(|(i, song)| {
            let url = [&song.webpage_url, &song.url]
                .into_iter()
                .flatten()
                .find_map(|url| validate_url(url).ok())?;
            let key = link_key(&url);
            // a playlist in the app has every song once
            if !seen.insert(key.clone()) {
                return None;
            }

            let available = is_available(&song);
            let thumbnail = pick_thumbnail(&song, SONG_COVER_WIDTH);
            let has_title = song.title.as_deref().is_some_and(|t| !t.trim().is_empty());
            let (title, artist, _) = derive_track_info(&YtdlpMetadata {
                title: song.title,
                uploader: song.uploader,
                channel: song.channel,
                ..Default::default()
            });
            Some(PlaylistEntry {
                title: if has_title {
                    title
                } else {
                    name_from_link(&url).unwrap_or_else(|| format!("Song {}", i + 1))
                },
                artist,
                duration_ms: song.duration.map(|d| (d * 1000.0) as i64).filter(|d| *d > 0),
                available,
                track_id: library.get(&key).copied(),
                thumbnail,
                track_number: is_album.then_some(i as i64 + 1),
                needs_number: false, // see list_playlist
                url,
            })
        })
        .collect();

    if entries.is_empty() {
        return Err("this playlist has no songs".to_string());
    }
    Ok(PlaylistListing {
        title: album.unwrap_or_else(|| playlist.title.unwrap_or_default().trim().to_string()),
        thumbnail,
        entries,
        truncated,
        is_album,
        track_total,
    })
}

#[tauri::command]
pub async fn list_playlist(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    url: String,
) -> Result<PlaylistListing, String> {
    let url = validate_url(&url)?;
    let ytdlp = resolve_tool(&app, Tool::Ytdlp).ok_or("yt-dlp is not installed")?;

    let mut command = hidden_command(&ytdlp.path);
    command
        .args(["--ignore-config", "--flat-playlist", "--yes-playlist", "--dump-single-json"])
        // one more, to know whether there are more
        .args(["--playlist-items", &format!(":{}", MAX_SONGS + 1)])
        .args(["--encoding", "utf-8"])
        // "--" so a URL can never be parsed as an option
        .arg("--")
        .arg(&url)
        .stdin(Stdio::null())
        .kill_on_drop(true);

    let output = tokio::time::timeout(TIMEOUT, command.output())
        .await
        .map_err(|_| "looking up the playlist timed out".to_string())?
        .map_err(|e| format!("could not start yt-dlp: {e}"))?;

    if !output.status.success() {
        let lines: VecDeque<String> =
            String::from_utf8_lossy(&output.stderr).lines().map(str::to_string).collect();
        return Err(summarize_error(&lines));
    }

    let library = downloaded_songs(&state).await?;
    let mut listing = read_listing(&String::from_utf8_lossy(&output.stdout), &library)?;
    if listing.is_album {
        let unnumbered = state.unnumbered_songs(&listing.title).await?;
        for entry in &mut listing.entries {
            entry.needs_number = entry.track_id.is_some_and(|id| unnumbered.contains(&id));
        }
    }
    Ok(listing)
}

// their link_key and id
async fn downloaded_songs(library: &AppState) -> Result<HashMap<String, i64>, String> {
    let links = library.source_links().await?;
    Ok(links.into_iter().map(|(id, link)| (link_key(&link), id)).collect())
}

async fn song_from_link(library: &AppState, url: &str) -> Result<Option<Track>, String> {
    let Some(id) = downloaded_songs(library).await?.remove(&link_key(url)) else {
        return Ok(None);
    };
    let songs = library.get_tracks_with_names().await?;
    // not when its file is gone, downloading it again brings it back
    Ok(songs.into_iter().find(|song| song.id == id && Path::new(&song.file_path).exists()))
}

// the song in the library that was downloaded from this link
#[tauri::command]
pub async fn find_downloaded_song(
    state: tauri::State<'_, AppState>,
    url: String,
) -> Result<Option<Track>, String> {
    song_from_link(&state, &url).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_downloaded_song_is_found_by_its_link() {
        use lofty::{config::WriteOptions, prelude::*, tag::*};
        let library = crate::db::test_library().await;
        let path = crate::utils::tag_reader::tests::silent_wav("from-link");
        let mut tag = Tag::new(TagType::Id3v2);
        tag.insert_text(ItemKey::Comment, "https://www.youtube.com/watch?v=abc".to_string());
        tag.save_to_path(&path, WriteOptions::default()).unwrap();
        let song = crate::models::ExtractedTrack {
            file_path: path.to_string_lossy().into_owned(),
            title: "Song".into(),
            file_format: "wav".into(),
            ..Default::default()
        };
        let id = library.add_track(song).await.unwrap();

        let find = |url: &'static str| song_from_link(&library, url);
        assert_eq!(find("https://youtu.be/abc?si=x").await.unwrap().map(|s| s.id), Some(id));
        assert!(find("https://youtu.be/other").await.unwrap().is_none());
        std::fs::remove_file(path).unwrap();
        assert!(find("https://youtu.be/abc").await.unwrap().is_none());
    }

    #[test]
    fn links_to_the_same_song_match() {
        for link in [
            "https://www.youtube.com/watch?v=abc_-1",
            "http://youtube.com/watch?list=PL1&v=abc_-1&index=3",
            "https://music.youtube.com/watch?v=abc_-1&si=xyz",
            "https://youtu.be/abc_-1?si=xyz",
            "https://m.youtube.com/shorts/abc_-1/",
        ] {
            assert_eq!(link_key(link), "youtube:abc_-1", "{link}");
        }
        assert_eq!(
            link_key("https://soundcloud.com/a/song?in=a/sets/b&utm_source=x"),
            link_key("https://www.soundcloud.com/a/song/")
        );
        // the case of a path, and other parameters, can matter
        assert_ne!(link_key("https://youtu.be/ABC"), link_key("https://youtu.be/abc"));
        assert_ne!(link_key("https://x.com/play?id=1"), link_key("https://x.com/play?id=2"));
    }

    #[test]
    fn reads_the_songs_of_a_playlist() {
        let json = r#"{
            "_type": "playlist", "title": " Chill Mix ", "playlist_count": 6,
            "entries": [
                {"url": "https://www.youtube.com/watch?v=1", "title": "A - One (Official Video)", "duration": 61, "channel": "X"},
                {"url": "https://www.youtube.com/watch?v=2", "title": "[Private video]", "duration": null},
                null,
                {"url": "https://www.youtube.com/watch?v=1", "title": "A - One (Official Video)"},
                {"url": "https://www.youtube.com/watch?v=3", "title": "Three", "uploader": "C - Topic"},
                {"url": "https://soundcloud.com/a/four"},
                {"url": "not a link", "title": "Five"}
            ]
        }"#;
        let library = HashMap::from([("youtube:3".to_string(), 7)]);
        let listing = read_listing(json, &library).unwrap();

        assert_eq!(listing.title, "Chill Mix");
        assert!(!listing.truncated);
        let entry = |url: &str, title: &str, artist: &str| PlaylistEntry {
            url: url.into(),
            title: title.into(),
            artist: artist.into(),
            duration_ms: None,
            available: true,
            track_id: None,
            thumbnail: None,
            track_number: None,
            needs_number: false,
        };
        assert_eq!(
            listing.entries,
            [
                PlaylistEntry {
                    duration_ms: Some(61000),
                    ..entry("https://www.youtube.com/watch?v=1", "One", "A")
                },
                PlaylistEntry {
                    available: false,
                    ..entry("https://www.youtube.com/watch?v=2", "[Private video]", "")
                },
                PlaylistEntry {
                    track_id: Some(7),
                    ..entry("https://www.youtube.com/watch?v=3", "Three", "C")
                },
                entry("https://soundcloud.com/a/four", "four", ""),
            ]
        );
    }

    #[test]
    fn an_album_has_track_numbers() {
        let json = r#"{
            "id": "OLAK5uy_abc", "title": "Album - Whenever You Need Somebody", "playlist_count": 5,
            "entries": [
                {"url": "https://music.youtube.com/watch?v=1", "title": "One"},
                null,
                {"url": "https://music.youtube.com/watch?v=3", "title": "[Deleted video]"},
                {"url": "https://music.youtube.com/watch?v=4", "title": "Four"}
            ]
        }"#;
        let album = read_listing(json, &HashMap::new()).unwrap();
        assert_eq!((album.title.as_str(), album.is_album), ("Whenever You Need Somebody", true));
        assert_eq!(album.track_total, Some(5));
        // the ones that can't be downloaded keep their number
        let numbers: Vec<_> = album.entries.iter().map(|e| e.track_number).collect();
        assert_eq!(numbers, [Some(1), Some(3), Some(4)]);

        // somebody's playlist with a name like that
        let playlist = read_listing(&json.replace("OLAK5uy_", "PL"), &HashMap::new()).unwrap();
        assert_eq!(playlist.title, "Album - Whenever You Need Somebody");
        assert!(!playlist.is_album && playlist.track_total.is_none());
        assert!(playlist.entries.iter().all(|e| e.track_number.is_none()));
    }

    #[test]
    fn covers_are_as_large_as_needed() {
        let json = r#"{"title": "P", "entries": [
            {"url": "https://a.com/1", "title": "1", "thumbnails": [
                {"url": "https://a.com/l.jpg", "width": 640}, {"url": "https://a.com/m.jpg", "width": 168},
                {"url": "https://a.com/s.jpg", "width": 40}, {"url": "https://a.com/original.jpg"}
            ]},
            {"url": "https://a.com/2", "title": "2", "thumbnails": [{"url": "https://a.com/s.jpg", "width": 40}]},
            {"url": "https://a.com/3", "title": "3"}
        ]}"#;
        let listing = read_listing(json, &HashMap::new()).unwrap();
        let covers: Vec<_> = listing.entries.iter().map(|e| e.thumbnail.as_deref()).collect();
        assert_eq!(covers, [Some("https://a.com/m.jpg"), Some("https://a.com/s.jpg"), None]);
        // the playlist has none itself, so it's the one of the first song
        assert_eq!(listing.thumbnail.as_deref(), Some("https://a.com/l.jpg"));
    }

    #[test]
    fn songs_without_a_title_are_named_after_their_link() {
        let name = name_from_link("https://soundcloud.com/a/my-song?x=1");
        assert_eq!(name.as_deref(), Some("my song"));
        for link in ["https://api.soundcloud.com/tracks/123", "https://a.com/%E3%81%82"] {
            assert_eq!(name_from_link(link), None);
        }
    }

    #[test]
    fn playlists_inside_a_playlist_are_joined() {
        let json = r#"{"title": "Channel", "entries": [
            {"title": "Videos", "entries": [{"url": "https://a.com/1", "title": "1"}]},
            {"title": "Shorts", "entries": [{"url": "https://a.com/2", "title": "2"}]}
        ]}"#;
        let listing = read_listing(json, &HashMap::new()).unwrap();
        assert_eq!(listing.entries.len(), 2);
    }

    #[test]
    fn long_playlists_are_cut_off() {
        let entries: Vec<String> = (0..=MAX_SONGS)
            .map(|n| format!(r#"{{"url": "https://a.com/{n}", "title": "{n}"}}"#))
            .collect();
        let json = format!(r#"{{"title": "Long", "entries": [{}]}}"#, entries.join(","));
        let listing = read_listing(&json, &HashMap::new()).unwrap();
        assert_eq!(listing.entries.len(), MAX_SONGS);
        assert!(listing.truncated);
    }

    #[test]
    fn a_single_song_or_empty_playlist_is_an_error() {
        assert!(read_listing(r#"{"title": "Song"}"#, &HashMap::new()).is_err());
        assert!(read_listing(r#"{"title": "P", "entries": []}"#, &HashMap::new()).is_err());
    }
}
