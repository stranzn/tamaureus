use sqlx::FromRow;
use serde::{Serialize, Deserialize};

// a picture: bytes in the database, base64 for the UI
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Image(pub String);

impl sqlx::Type<sqlx::Sqlite> for Image {
    fn type_info() -> sqlx::sqlite::SqliteTypeInfo {
        <Vec<u8> as sqlx::Type<sqlx::Sqlite>>::type_info()
    }
}

impl<'r> sqlx::Decode<'r, sqlx::Sqlite> for Image {
    fn decode(value: sqlx::sqlite::SqliteValueRef<'r>) -> Result<Self, sqlx::error::BoxDynError> {
        use base64::{engine::general_purpose::STANDARD, Engine as _};
        let bytes = <&[u8] as sqlx::Decode<sqlx::Sqlite>>::decode(value)?;
        Ok(Image(STANDARD.encode(bytes)))
    }
}

#[derive(Debug, Clone, FromRow, Serialize, Deserialize)]
pub struct Artist {
    pub id: i64,
    pub name: String,
}

// one artist found in a credit
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ArtistCredit {
    pub name: String,
    // the name may also be several artists ("X & Y"): the names it could be split into
    pub parts: Vec<String>,
}

#[derive(Debug, Clone, FromRow, Serialize, Deserialize)]
pub struct AlbumPreview {
    pub id: i64,
    pub title: String,
    pub artist_name: String, // the album artists, not necessarily those of every song
    pub artists_tagged: bool, // false = guessed from the songs
    pub track_count: i64,
    pub thumbnail_base64: Option<Image>,
    pub thumbnail_mime: Option<String>,
}

// which album a song that's about to be added belongs to
#[derive(Debug, Serialize)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum AlbumMatch {
    None, // the song has no album
    New,
    Existing { album: AlbumPreview },
    // same title but an unrelated artist: the user has to decide
    Suggested { albums: Vec<AlbumPreview> },
}

#[derive(Debug, Clone, FromRow, Serialize, Deserialize)]
pub struct Track {
    pub id: i64,
    pub file_path: String,
    pub title: String,
    pub artist_name: String, // as credited, "" = unknown
    pub album_id: Option<i64>,
    pub album_name: Option<String>,
    pub disc_number: Option<i64>,
    pub track_number: Option<i64>,
    pub duration_ms: i64,
    pub file_format: String, // ex. "mp3"
    pub file_size: i64, // bytes
    pub added_at: i64, // unix time
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumbnail_base64: Option<Image>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumbnail_mime: Option<String>,
}

// what the Listen page shows about the playing song, on top of what's in the queue
#[derive(Debug, Clone, PartialEq, FromRow, Serialize)]
pub struct TrackDetails {
    pub album_id: Option<i64>,
    pub track_number: Option<i64>,
    pub track_total: Option<i64>, // according to the file, not how many are in the library
    pub year: Option<i64>,
}

// after editing a song that's in the library
#[derive(Debug, Serialize)]
pub struct EditedTrack {
    pub album_id: Option<i64>, // may have moved to another album
    // why the file still has the old tags; the library has the new ones either way
    pub file_error: Option<String>,
}

// a song that isn't in the library yet, or the changes to one that is
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct ExtractedTrack {
    pub file_path: String,
    pub title: String,
    pub artist: String, // the credit as written, ex. "A feat. B"
    // extracted: the artists if the source lists them separately. added: who the song is by
    pub artists: Vec<String>,
    pub album: String,
    pub album_artist: Option<String>,
    pub album_artists: Vec<String>, // if the source lists them separately
    pub track_number: Option<i64>,
    pub disc_number: Option<i64>,
    // the suggested album (AlbumMatch::Suggested) the user chose to join
    pub album_id: Option<i64>,
    pub duration_ms: i64,
    pub file_format: String, // ex. "mp3"
    pub file_size: i64, // bytes
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumbnail_base64: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumbnail_mime: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, FromRow)]
pub struct Playlist {
    pub id: i64,
    pub name: String,
    pub description: Option<String>,
    pub cover_path: Option<String>,
    pub cover_color: Option<String>,
    pub is_system: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

// where more songs can be added to a playlist
#[derive(Debug, Serialize, FromRow)]
pub struct PlaylistEnd {
    pub id: i64,
    pub next_position: i64,
}

#[derive(Debug, Serialize, Deserialize, FromRow)]
pub struct PlaylistPreview {
    pub id: i64,
    pub name: String,
    pub description: Option<String>,
    pub cover_path: Option<String>,
    pub pin_position: Option<i64>, // place in the sidebar, None = not pinned
    pub track_count: i64,
    pub thumb1_base64: Option<Image>,
    pub thumb1_mime: Option<String>,
    pub thumb2_base64: Option<Image>,
    pub thumb2_mime: Option<String>,
    pub thumb3_base64: Option<Image>,
    pub thumb3_mime: Option<String>,
    pub thumb4_base64: Option<Image>,
    pub thumb4_mime: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct QueueResponse {
    // play order; None when only the current song / settings changed (the UI keeps its copy)
    pub items: Option<Vec<QueueItemWithTrack>>,
    // queue_item_id of the playing song (an id, not an index, so it can't drift)
    pub current_item_id: Option<i64>,
    pub repeat_mode: String, // "none", "one", "all"
    pub shuffle_enabled: bool,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct AdvanceResponse {
    pub queue: QueueResponse,
    // true when the end of the queue was reached with repeat off
    pub ended: bool,
}

#[derive(Debug, Serialize, Deserialize, FromRow)]
pub struct QueueItemWithTrack {
    pub queue_item_id: i64,
    pub position: i64,
    pub track_id: i64,

    // track w/ metadata
    pub title: String,
    pub file_path: String,
    pub duration_ms: i64,
    pub artist_name: String,
    pub album_title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumbnail_base64: Option<Image>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumbnail_mime: Option<String>,
}

#[derive(Clone)]
pub struct AppState {
    pub db: sqlx::SqlitePool,
    pub queue: std::sync::Arc<tokio::sync::Mutex<crate::playback_queue::AppQueue>>
}
