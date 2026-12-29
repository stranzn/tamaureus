// Writes the details of a song into its file, so they survive outside this app

use lofty::config::WriteOptions;
use lofty::id3::v2::Id3v2Tag;
use lofty::prelude::{TagExt, TaggedFileExt};
use lofty::probe::Probe;
use lofty::tag::{ItemKey, ItemValue, Tag, TagItem, TagType};
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicU32, Ordering};

use crate::models::ExtractedTrack;
use crate::utils::tag_reader::read_year;

type Fields = Vec<(ItemKey, Vec<String>)>;

fn title_fields(track: &ExtractedTrack) -> Fields {
    vec![(ItemKey::TrackTitle, vec![track.title.clone()])]
}

fn artist_fields(track: &ExtractedTrack) -> Fields {
    vec![
        (ItemKey::TrackArtist, vec![track.artist.clone()]),
        (ItemKey::TrackArtists, track.artists.clone()),
    ]
}

fn album_fields(track: &ExtractedTrack) -> Fields {
    vec![
        (ItemKey::AlbumTitle, vec![track.album.clone()]),
        (ItemKey::AlbumArtist, vec![track.album_artist.clone().unwrap_or_default()]),
    ]
}

fn year_fields(track: &ExtractedTrack) -> Fields {
    let year = track.release_year.map(|year| year.to_string());
    vec![(ItemKey::RecordingDate, year.into_iter().collect()), (ItemKey::Year, Vec::new())]
}

// what isn't known stays as it is in the file
fn number_fields(track: &ExtractedTrack) -> Fields {
    [(ItemKey::TrackNumber, track.track_number), (ItemKey::TrackTotal, track.track_total)]
        .into_iter()
        .filter_map(|(key, number)| Some((key, vec![number?.to_string()])))
        .collect()
}

// ID3v2 keeps several values (artists, genres...) in one frame, separated by NUL. lofty only
// writes the last one for some tags, and mixes up the order for others
fn join_values(tag: &mut Tag) {
    let keys: Vec<ItemKey> = tag.items().map(|item| item.key().clone()).collect();
    for key in keys {
        // these can be there once per language
        if matches!(key, ItemKey::Comment | ItemKey::Lyrics) {
            continue;
        }
        let items: Vec<&TagItem> = tag.items().filter(|item| *item.key() == key).collect();
        let values: Vec<&str> = items.iter().filter_map(|item| item.value().text()).collect();
        if values.len() < 2 || values.len() < items.len() {
            continue;
        }
        let joined = values.join("\0");
        tag.remove_key(&key);
        tag.push(TagItem::new(key, ItemValue::Text(joined)));
    }
}

// every tag that isn't in `fields` stays as it is, and so does the cover. An empty field
// removes the tag
fn write_fields(path: &Path, fields: Fields) -> Result<(), String> {
    let mut tagged = Probe::open(path)
        .and_then(|p| p.read())
        .map_err(|e| e.to_string())?;

    if tagged.primary_tag().is_none() {
        let tag_type = tagged.primary_tag_type();
        // only has another kind of tag: apps ignore that one as soon as there's a main tag,
        // so what's in it has to come along
        let mut tag = tagged.first_tag().cloned().unwrap_or_else(|| Tag::new(tag_type));
        tag.re_map(tag_type);
        tagged.insert_tag(tag);
    }
    let tag = tagged
        .primary_tag_mut()
        .ok_or_else(|| "file has no writable tag".to_string())?;

    for (key, values) in fields {
        tag.remove_key(&key);
        for value in values.iter().map(|v| v.trim()).filter(|v| !v.is_empty()) {
            tag.push(TagItem::new(key.clone(), ItemValue::Text(value.to_string())));
        }
    }

    let options = WriteOptions::default();
    if tag.tag_type() == TagType::Id3v2 {
        join_values(tag);
        Id3v2Tag::from(tag.clone()).save_to_path(path, options)
    } else {
        tag.save_to_path(path, options)
    }
    .map_err(|e| e.to_string())
}

// for a new song: all of the details the user confirmed
pub fn write_tags(path: &Path, track: &ExtractedTrack) -> Result<(), String> {
    let mut fields =
        [title_fields(track), artist_fields(track), album_fields(track), number_fields(track)].concat();
    // the file can have the whole date, which only has to go when the year is another one
    if read_year(&path.to_string_lossy()) != track.release_year {
        fields.extend(year_fields(track));
    }
    write_fields(path, fields)
}

// For a song that's in the library: only what's different. Returns the new size of the file,
// or None if nothing had to change
pub fn update_tags(before: &ExtractedTrack, after: &ExtractedTrack) -> Result<Option<i64>, String> {
    let mut fields = Fields::new();
    if before.title != after.title {
        fields.extend(title_fields(after));
    }
    if before.artist != after.artist || before.artists != after.artists {
        fields.extend(artist_fields(after));
    }
    if before.album != after.album || before.album_artists != after.album_artists {
        fields.extend(album_fields(after));
    }
    if before.release_year != after.release_year {
        fields.extend(year_fields(after));
    }
    if before.track_number != after.track_number {
        fields.extend(number_fields(after));
    }
    if fields.is_empty() {
        return Ok(None);
    }

    let path = Path::new(&after.file_path);
    let info = fs::metadata(path).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => "the file isn't there anymore".to_string(),
        _ => e.to_string(),
    })?;
    if info.permissions().readonly() {
        return Err("the file is read-only".to_string());
    }

    // In a copy that then takes its place: tags are at the start of the file, so changing them
    // moves the sound, and the player reads the file while it plays. It keeps the old one open.
    // Also, the song isn't lost when this is interrupted. Same extension, as that tells the kind
    // of the file. Not the whole name, a long one would get too long
    static EDITS: AtomicU32 = AtomicU32::new(0);
    let edit = EDITS.fetch_add(1, Ordering::Relaxed);
    let ext = path.extension().unwrap_or_default().to_string_lossy();
    let copy = path.with_file_name(format!(".editing-{}-{edit}.{ext}", std::process::id()));
    let result = fs::copy(path, &copy)
        .map_err(|e| e.to_string())
        .and_then(|_| write_fields(&copy, fields))
        .and_then(|_| fs::metadata(&copy).map_err(|e| e.to_string()))
        .and_then(|info| {
            fs::rename(&copy, path).map_err(|e| e.to_string())?;
            Ok(Some(info.len() as i64))
        });
    if result.is_err() {
        let _ = fs::remove_file(&copy);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::utils::tag_reader::{extract_track_metadata, tests::silent_wav};
    use lofty::prelude::Accessor;
    use std::io::Read;

    fn details(path: &Path) -> ExtractedTrack {
        ExtractedTrack {
            file_path: path.to_string_lossy().into_owned(),
            title: "Old".into(),
            artist: "A feat. B".into(),
            artists: vec!["A".into(), "B".into()],
            album: "Album".into(),
            ..Default::default()
        }
    }

    #[test]
    fn only_what_changed_is_written() {
        let path = silent_wav("only-changes");
        let before = details(&path);
        write_tags(&path, &before).unwrap();
        // not what the library says, but nobody changed it
        write_fields(&path, vec![
            (ItemKey::AlbumTitle, vec!["Written differently".into()]),
            (ItemKey::Genre, vec!["Jazz".into(), "Funk".into()]),
        ]).unwrap();

        assert_eq!(update_tags(&before, &before).unwrap(), None);
        let after = ExtractedTrack { title: "New".into(), ..before.clone() };
        let size = update_tags(&before, &after).unwrap().unwrap();
        assert_eq!(size, fs::metadata(&path).unwrap().len() as i64);

        let read = extract_track_metadata(&before.file_path).unwrap();
        assert_eq!((read.title.as_str(), read.album.as_str()), ("New", "Written differently"));
        assert_eq!((read.artist.as_str(), read.artists), ("A feat. B", before.artists.clone()));
        let file = Probe::open(&path).unwrap().read().unwrap();
        let genres: Vec<_> = file.primary_tag().unwrap().get_strings(&ItemKey::Genre).collect();
        assert_eq!(genres, ["Jazz", "Funk"]);
        fs::remove_file(path).unwrap();
    }

    // needs real songs: TAMA_TEST_AUDIO=/folder cargo test --lib track_numbers -- --ignored
    #[test]
    #[ignore]
    fn track_numbers_are_written_to_every_kind_of_file() {
        let folder = std::env::var("TAMA_TEST_AUDIO").expect("set TAMA_TEST_AUDIO");
        for ext in ["m4a", "mp3", "ogg"] {
            let path = std::env::temp_dir().join(format!("tama-number-{}.{ext}", std::process::id()));
            fs::copy(Path::new(&folder).join(format!("{ext}.{ext}")), &path).unwrap();
            let before = details(&path);
            let after =
                ExtractedTrack { track_number: Some(3), track_total: Some(10), ..before.clone() };
            update_tags(&before, &after).unwrap().unwrap();
            let read = extract_track_metadata(&before.file_path).unwrap();
            assert_eq!((read.track_number, read.track_total), (Some(3), Some(10)), "{ext}");
            // the Listen page gets the total from these
            let tags = crate::utils::tag_reader::read_text_tags(&before.file_path);
            assert!(tags.contains(&("TRACKTOTAL".into(), "10".into())), "{ext}: {tags:?}");
            fs::remove_file(path).unwrap();
        }
    }

    #[test]
    fn unknown_track_numbers_stay_in_the_file() {
        let path = silent_wav("numbers");
        let numbered =
            ExtractedTrack { track_number: Some(3), track_total: Some(10), ..details(&path) };
        write_tags(&path, &numbered).unwrap();
        write_tags(&path, &details(&path)).unwrap();
        let read = extract_track_metadata(&numbered.file_path).unwrap();
        assert_eq!((read.track_number, read.track_total), (Some(3), Some(10)));
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn the_year_only_replaces_the_date_when_it_changes() {
        let path = silent_wav("year");
        let date = |path: &Path| {
            let file = Probe::open(path).unwrap().read().unwrap();
            file.primary_tag().unwrap().get_string(&ItemKey::RecordingDate).map(str::to_string)
        };
        let old = ExtractedTrack { release_year: Some(1987), ..details(&path) };
        write_fields(&path, vec![(ItemKey::RecordingDate, vec!["1987-11-12".into()])]).unwrap();
        write_tags(&path, &old).unwrap();
        assert_eq!(date(&path).as_deref(), Some("1987-11-12"));

        let new = ExtractedTrack { release_year: Some(1988), ..old.clone() };
        update_tags(&old, &new).unwrap();
        assert_eq!(date(&path).as_deref(), Some("1988"));
        let none = ExtractedTrack { release_year: None, ..old };
        update_tags(&new, &none).unwrap();
        assert_eq!(date(&path), None);
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn a_song_can_be_edited_while_it_plays() {
        let path = silent_wav("while-playing");
        let before = details(&path);
        write_tags(&path, &before).unwrap();
        let old = fs::read(&path).unwrap();

        let mut playing = fs::File::open(&path).unwrap();
        let mut heard = vec![0; 100];
        playing.read_exact(&mut heard).unwrap();
        let after = ExtractedTrack { title: "A much longer title".repeat(50), ..before.clone() };
        update_tags(&before, &after).unwrap();

        playing.read_to_end(&mut heard).unwrap();
        assert!(heard == old, "the player has to keep reading the file it opened");
        assert_eq!(extract_track_metadata(&before.file_path).unwrap().title, after.title);
        drop(playing);
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn other_kinds_of_tags_are_taken_along() {
        let path = silent_wav("other-tags");
        let mut tag = Tag::new(TagType::RiffInfo);
        tag.set_title("Old".into());
        tag.set_artist("Someone".into());
        tag.save_to_path(&path, WriteOptions::default()).unwrap();

        let before = details(&path);
        let after = ExtractedTrack { title: "New".into(), ..before.clone() };
        update_tags(&before, &after).unwrap();
        let read = extract_track_metadata(&before.file_path).unwrap();
        assert_eq!((read.title.as_str(), read.artist.as_str()), ("New", "Someone"));
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn a_failed_edit_leaves_the_file_alone() {
        let dir = std::env::temp_dir().join(format!("tama-edit-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("broken.mp3");
        fs::write(&path, b"not a song").unwrap();
        let before = details(&path);
        let after = ExtractedTrack { title: "New".into(), ..before.clone() };

        assert!(update_tags(&before, &after).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"not a song");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1, "the copy has to be gone");
        fs::remove_file(&path).unwrap();
        assert!(update_tags(&before, &after).unwrap_err().contains("isn't there"));
        fs::remove_dir(&dir).unwrap();
    }
}
