use base64::{engine::general_purpose, Engine as _};
use chrono::prelude::*;
use lofty::prelude::{Accessor, AudioFile, TaggedFileExt};
use lofty::probe::Probe;
use lofty::tag::{ItemKey, Tag};
use std::path::Path;

use crate::models::ExtractedTrack;

pub(crate) const DEFAULT_COVER: &[u8] = include_bytes!("../../../public/default-cover.png");

// who the album is by, when that differs from (or is stated separately to) the song's artist
fn read_album_artist(tag: &Tag) -> Option<String> {
    let tagged = tag
        .get_string(&ItemKey::AlbumArtist)
        .map(str::trim)
        .filter(|a| !a.is_empty());
    let is_compilation = tag.get_string(&ItemKey::FlagCompilation).map(str::trim) == Some("1");

    match tagged {
        Some(artist) => Some(artist.to_string()),
        None if is_compilation => Some("Various Artists".to_string()),
        None => None,
    }
}

#[allow(dead_code)]
pub fn extract_track_metadata(path: &str) -> Result<ExtractedTrack, String> {
    let path = Path::new(&path);

    // basic info
    let metadata = path
        .metadata()
        .map_err(|e| format!("Cannot read file metadata {}", e))?;
    let file_size_bytes = metadata.len();
    let file_size_mb = file_size_bytes as f64 / 1_048_576.0; // convert to mb
    let file_size_mb = (file_size_mb * 100.0).round() / 100.0;

    // probe and read file
    let tagged_file = Probe::open(path)
        .and_then(|p| p.read())
        .map_err(|e| format!("Cannot read audio file: {}", e))?;

    // get duration

    let properties = tagged_file.properties();
    let duration_ms = (properties.duration().as_millis() as i64).max(0);

    // a file without any tags is fine: the user fills in the fields
    let no_tags = Tag::new(tagged_file.primary_tag_type());
    let tag = tagged_file
        .primary_tag()
        .or_else(|| tagged_file.first_tag())
        .unwrap_or(&no_tags);

    // get common fields
    let title = tag.title().unwrap_or_default().to_string();
    let artist = tag.artist().unwrap_or_default().to_string();
    let album = tag.album().unwrap_or_default().to_string();
    let album_artist = read_album_artist(tag);
    let track_number = tag.track().filter(|n| *n > 0).map(i64::from);
    let disc_number = tag.disk().filter(|n| *n > 0).map(i64::from);

    // date as YYYYMMDD integer
    let date_added = Local::now()
        .format("%Y%m%d")
        .to_string()
        .parse::<i64>()
        .unwrap_or(19700101);

    // attempt to get best picture
    let picture_opt = tag
        .pictures()
        .iter()
        .find(|p| p.pic_type() == lofty::picture::PictureType::CoverFront)
        .or_else(|| tag.pictures().first());

    let (thumbnail_base64, thumbnail_mime) = if let Some(pic) = picture_opt {
        let mime = pic.mime_type().as_ref().map(|m| m.to_string());
        let base64 = general_purpose::STANDARD.encode(&pic.data());
        (Some(base64), mime)
    } else {
        let base64 = general_purpose::STANDARD.encode(DEFAULT_COVER);
        (Some(base64), Some("image/png".to_string()))
    };

    Ok(ExtractedTrack {
        file_path: path.to_string_lossy().into_owned(),
        title,
        artist,
        album,
        album_artist,
        track_number,
        disc_number,
        album_id: None,
        duration_ms,
        file_format: path.extension().and_then(|e| e.to_str()).map(|s| s.to_lowercase()).unwrap_or_else(|| "unknown".to_string()),
        file_size: file_size_mb as i64,
        date_added: Some(date_added),
        thumbnail_base64,
        thumbnail_mime,
    })
}

#[allow(dead_code)]
#[tauri::command]
pub fn get_track_metadata(path: String) -> Result<ExtractedTrack, String> {
    extract_track_metadata(&path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use lofty::config::WriteOptions;
    use lofty::prelude::TagExt;
    use lofty::tag::TagType;

    // one second of silence, so no audio file has to live in the repo
    fn silent_wav(name: &str) -> std::path::PathBuf {
        let data_len: u32 = 8000;
        let mut wav = Vec::new();
        wav.extend(b"RIFF");
        wav.extend((36 + data_len).to_le_bytes());
        wav.extend(b"WAVEfmt ");
        wav.extend(16u32.to_le_bytes());
        wav.extend(1u16.to_le_bytes()); // PCM
        wav.extend(1u16.to_le_bytes()); // mono
        wav.extend(8000u32.to_le_bytes());
        wav.extend(8000u32.to_le_bytes());
        wav.extend(1u16.to_le_bytes());
        wav.extend(8u16.to_le_bytes());
        wav.extend(b"data");
        wav.extend(data_len.to_le_bytes());
        wav.extend(vec![128u8; data_len as usize]);
        let path = std::env::temp_dir().join(format!("tama-{}-{name}.wav", std::process::id()));
        std::fs::write(&path, wav).unwrap();
        path
    }

    #[test]
    fn a_file_without_tags_has_no_album() {
        let path = silent_wav("untagged");
        let track = extract_track_metadata(path.to_str().unwrap()).unwrap();
        assert_eq!((track.title.as_str(), track.album.as_str()), ("", ""));
        assert_eq!((track.album_artist, track.track_number), (None, None));
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn reads_album_tags() {
        let path = silent_wav("tagged");
        let mut tag = Tag::new(TagType::Id3v2);
        tag.set_album("Hits".to_string());
        tag.set_track(3);
        tag.set_disk(2);
        tag.insert_text(ItemKey::AlbumArtist, "Label".to_string());
        tag.save_to_path(&path, WriteOptions::default()).unwrap();

        let track = extract_track_metadata(path.to_str().unwrap()).unwrap();
        assert_eq!(track.album, "Hits");
        assert_eq!(track.album_artist.as_deref(), Some("Label"));
        assert_eq!((track.track_number, track.disc_number), (Some(3), Some(2)));
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn unreadable_files_are_an_error_not_a_crash() {
        assert!(extract_track_metadata("/does/not/exist.mp3").is_err());
        let path = std::env::temp_dir().join(format!("tama-{}-garbage.mp3", std::process::id()));
        std::fs::write(&path, b"not audio").unwrap();
        assert!(extract_track_metadata(path.to_str().unwrap()).is_err());
        std::fs::remove_file(path).unwrap();
    }
}
