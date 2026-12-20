// Albums: deciding which album a new song belongs to, and reading albums back.
//
// An album is a property of its songs: it appears with its first song and disappears with
// its last one. It's identified by title + ALBUM artist, not the artist of a single song.

use sqlx::SqliteConnection;

use crate::models::{AlbumMatch, AlbumPreview, AppState as Database, ExtractedTrack, Track};

use super::{db_err, UNKNOWN_ALBUM_ID, UNKNOWN_ARTIST_ID};

const VARIOUS_ARTISTS: &str = "Various Artists";

// disc, then track number; songs without a number go last, in the order they were added
const ALBUM_ORDER: &str =
    "COALESCE(t.disc_number, 1), t.track_number IS NULL, t.track_number, t.id";

// what two spellings of the same name have in common (SQLite's NOCASE only knows ASCII)
fn key(name: &str) -> String {
    name.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

fn non_empty(name: Option<&str>) -> Option<&str> {
    name.map(str::trim).filter(|n| !n.is_empty())
}

// "X, Y", "X & Y" and "X feat. Y" are still songs by X
fn is_credited(song_artist: &str, album_artist: &str) -> bool {
    let (song, album) = (key(song_artist), key(album_artist));
    match song.strip_prefix(&album) {
        Some("") => true,
        Some(rest) => [",", ";", "/", " /", " &", " x ", " feat", " ft", " (feat", " (ft"]
            .iter()
            .any(|sep| rest.starts_with(sep)),
        None => false,
    }
}

pub(super) async fn find_or_create_artist(
    conn: &mut SqliteConnection,
    name: &str,
) -> Result<i64, String> {
    let name = name.trim();
    if name.is_empty() {
        return Ok(UNKNOWN_ARTIST_ID);
    }

    let existing = sqlx::query_scalar::<_, i64>("SELECT id FROM artists WHERE name = ?")
        .bind(name)
        .fetch_optional(&mut *conn)
        .await
        .map_err(db_err)?;
    if let Some(id) = existing {
        return Ok(id);
    }

    sqlx::query_scalar("INSERT INTO artists (name) VALUES (?) RETURNING id")
        .bind(name)
        .fetch_one(&mut *conn)
        .await
        .map_err(db_err)
}

// Which album does a song with these tags belong to? Never changes anything.
async fn match_album(
    conn: &mut SqliteConnection,
    title: &str,
    artist: &str,
    album_artist: Option<&str>,
) -> Result<AlbumMatch, String> {
    let title_key = key(title);
    if title_key.is_empty() || title_key == "unknown album" {
        return Ok(AlbumMatch::None);
    }

    // titles first: loading every album's cover just to compare names would be slow
    let titles: Vec<(i64, String)> = sqlx::query_as("SELECT id, title FROM albums WHERE id != ?")
        .bind(UNKNOWN_ALBUM_ID)
        .fetch_all(&mut *conn)
        .await
        .map_err(db_err)?;
    let mut same_title: Vec<AlbumPreview> = Vec::new();
    for (id, _) in titles.iter().filter(|(_, t)| key(t) == title_key) {
        same_title.extend(previews(conn, Some(*id)).await?);
    }

    let artist_key = key(if artist.trim().is_empty() { "Unknown Artist" } else { artist });
    let tag_key = non_empty(album_artist).map(key);

    // the album artist is the strongest signal; without a tag, the song's own artist
    let wanted = tag_key.as_ref().unwrap_or(&artist_key);
    if let Some(i) = same_title.iter().position(|a| key(&a.artist_name) == *wanted) {
        return Ok(AlbumMatch::Existing { album: same_title.swap_remove(i) });
    }

    // the tag names another album artist than this album's own tag: not the same album
    if tag_key.is_some() {
        same_title.retain(|a| !a.artist_tagged);
    }

    // an album that already has a song by this artist
    for i in 0..same_title.len() {
        let artists: Vec<String> = sqlx::query_scalar(
            "SELECT DISTINCT ar.name FROM tracks t
             JOIN artists ar ON ar.id = t.artist_id WHERE t.album_id = ?",
        )
        .bind(same_title[i].id)
        .fetch_all(&mut *conn)
        .await
        .map_err(db_err)?;

        if artists.iter().any(|a| key(a) == artist_key || Some(key(a)) == tag_key) {
            return Ok(AlbumMatch::Existing { album: same_title.swap_remove(i) });
        }
    }

    // same title, unrelated artist: a compilation or a coincidence, only the user knows
    Ok(if same_title.is_empty() {
        AlbumMatch::New
    } else {
        AlbumMatch::Suggested { albums: same_title }
    })
}

// Finds the album for a song that's being added, creating it if needed
pub(super) async fn album_for_track(
    conn: &mut SqliteConnection,
    track: &ExtractedTrack,
    artist_id: i64,
) -> Result<i64, String> {
    let album_artist = non_empty(track.album_artist.as_deref());

    let joined = match match_album(conn, &track.album, &track.artist, album_artist).await? {
        AlbumMatch::None => return Ok(UNKNOWN_ALBUM_ID),
        AlbumMatch::Existing { album } => Some((album, false)),
        // not picked by the user -> a separate album
        AlbumMatch::Suggested { albums } => albums
            .into_iter()
            .find(|a| Some(a.id) == track.album_id)
            .map(|a| (a, true)),
        AlbumMatch::New => None,
    };

    if let Some((album, confirmed_by_user)) = joined {
        if !album.artist_tagged {
            // the album artist was only a guess so far; this song may tell us more
            if let Some(name) = album_artist {
                set_album_artist(conn, album.id, name, true).await?;
            } else if confirmed_by_user && !is_credited(&track.artist, &album.artist_name) {
                set_album_artist(conn, album.id, VARIOUS_ARTISTS, false).await?;
            }
        }
        return Ok(album.id);
    }

    let owner_id = match album_artist {
        Some(name) => find_or_create_artist(conn, name).await?,
        None => artist_id,
    };
    sqlx::query_scalar(
        "INSERT INTO albums (title, artist_id, artist_tagged) VALUES (?, ?, ?) RETURNING id",
    )
    .bind(track.album.trim())
    .bind(owner_id)
    .bind(album_artist.is_some())
    .fetch_one(&mut *conn)
    .await
    .map_err(db_err)
}

async fn set_album_artist(
    conn: &mut SqliteConnection,
    album_id: i64,
    name: &str,
    tagged: bool,
) -> Result<(), String> {
    let artist_id = find_or_create_artist(conn, name).await?;
    // OR IGNORE: if that artist already has an album with this title, keep the old label
    sqlx::query("UPDATE OR IGNORE albums SET artist_id = ?, artist_tagged = ? WHERE id = ?")
        .bind(artist_id)
        .bind(tagged)
        .bind(album_id)
        .execute(&mut *conn)
        .await
        .map_err(db_err)?;
    Ok(())
}

// an album without songs doesn't exist
pub(super) async fn remove_empty_albums(conn: &mut SqliteConnection) -> Result<(), String> {
    sqlx::query(
        "DELETE FROM albums
         WHERE id != ? AND NOT EXISTS (SELECT 1 FROM tracks WHERE album_id = albums.id)",
    )
    .bind(UNKNOWN_ALBUM_ID)
    .execute(&mut *conn)
    .await
    .map_err(db_err)?;
    Ok(())
}

// every album except "Unknown Album"; the cover is the first song's
async fn previews(
    conn: &mut SqliteConnection,
    id: Option<i64>,
) -> Result<Vec<AlbumPreview>, String> {
    let sql = format!(
        r#"
        SELECT
            al.id,
            al.title,
            al.artist_tagged,
            ar.name AS artist_name,
            (SELECT COUNT(*) FROM tracks WHERE album_id = al.id) AS track_count,
            cover.thumbnail_base64,
            cover.thumbnail_mime
        FROM albums al
        JOIN artists ar ON ar.id = al.artist_id
        LEFT JOIN tracks cover ON cover.id = (
            SELECT t.id FROM tracks t
            WHERE t.album_id = al.id AND t.thumbnail_base64 IS NOT NULL
            ORDER BY {ALBUM_ORDER} LIMIT 1
        )
        WHERE al.id != ?1 AND (?2 IS NULL OR al.id = ?2)
        ORDER BY al.title COLLATE NOCASE, ar.name COLLATE NOCASE
        "#
    );
    sqlx::query_as(&sql)
        .bind(UNKNOWN_ALBUM_ID)
        .bind(id)
        .fetch_all(conn)
        .await
        .map_err(db_err)
}

impl Database {
    pub async fn get_albums(&self) -> Result<Vec<AlbumPreview>, String> {
        let mut conn = self.db.acquire().await.map_err(db_err)?;
        previews(&mut conn, None).await
    }

    pub async fn get_album(&self, id: i64) -> Result<AlbumPreview, String> {
        let mut conn = self.db.acquire().await.map_err(db_err)?;
        previews(&mut conn, Some(id))
            .await?
            .pop()
            .ok_or_else(|| format!("album {id} doesn't exist"))
    }

    // same shape as get_playlist_tracks
    pub async fn get_album_tracks(&self, album_id: i64) -> Result<Vec<Track>, String> {
        let sql = format!(
            "SELECT t.*, ar.name AS artist_name, al.title AS album_name
             FROM tracks t
             LEFT JOIN artists ar ON ar.id = t.artist_id
             LEFT JOIN albums  al ON al.id = t.album_id
             WHERE t.album_id = ?
             ORDER BY {ALBUM_ORDER}"
        );
        sqlx::query_as(&sql)
            .bind(album_id)
            .fetch_all(&self.db)
            .await
            .map_err(db_err)
    }
}

// Tauri Commands
#[tauri::command]
pub async fn get_albums(state: tauri::State<'_, Database>) -> Result<Vec<AlbumPreview>, String> {
    state.get_albums().await
}

#[tauri::command]
pub async fn get_album(state: tauri::State<'_, Database>, id: i64) -> Result<AlbumPreview, String> {
    state.get_album(id).await
}

#[tauri::command]
pub async fn get_album_tracks(
    state: tauri::State<'_, Database>,
    album_id: i64,
) -> Result<Vec<Track>, String> {
    state.get_album_tracks(album_id).await
}

// lets the add-song window show which album a song will end up in
#[tauri::command]
pub async fn find_album_match(
    state: tauri::State<'_, Database>,
    title: String,
    artist: String,
    album_artist: Option<String>,
) -> Result<AlbumMatch, String> {
    let mut conn = state.db.acquire().await.map_err(db_err)?;
    match_album(&mut conn, &title, &artist, album_artist.as_deref()).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::SqlitePool;

    const M1: &str = include_str!("../../migrations/001_create_tables.sql");
    const M2: &str = include_str!("../../migrations/002_queue_play_order.sql");
    const M3: &str = include_str!("../../migrations/003_album_identity.sql");

    async fn pool(migrations: &[&str]) -> SqlitePool {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        for sql in migrations {
            sqlx::raw_sql(sql).execute(&pool).await.unwrap();
        }
        pool
    }

    async fn library() -> Database {
        Database {
            db: pool(&[M1, M2, M3]).await,
            queue: Default::default(),
        }
    }

    fn song(title: &str, artist: &str, album: &str) -> ExtractedTrack {
        ExtractedTrack {
            file_path: format!("/music/{artist} - {title}.mp3"),
            title: title.into(),
            artist: artist.into(),
            album: album.into(),
            album_artist: None,
            track_number: None,
            disc_number: None,
            album_id: None,
            duration_ms: 1000,
            file_format: "mp3".into(),
            file_size: 1,
            date_added: None,
            thumbnail_base64: None,
            thumbnail_mime: None,
        }
    }

    fn tagged(title: &str, artist: &str, album: &str, album_artist: &str) -> ExtractedTrack {
        ExtractedTrack {
            album_artist: Some(album_artist.into()),
            ..song(title, artist, album)
        }
    }

    async fn find(lib: &Database, title: &str, artist: &str, tag: Option<&str>) -> AlbumMatch {
        let mut conn = lib.db.acquire().await.unwrap();
        match_album(&mut conn, title, artist, tag).await.unwrap()
    }

    // (title, album artist, songs)
    async fn albums(lib: &Database) -> Vec<(String, String, i64)> {
        let all = lib.get_albums().await.unwrap();
        all.into_iter().map(|a| (a.title, a.artist_name, a.track_count)).collect()
    }

    fn row(title: &str, artist: &str, songs: i64) -> (String, String, i64) {
        (title.into(), artist.into(), songs)
    }

    #[tokio::test]
    async fn songs_by_the_same_artist_share_an_album() {
        let lib = library().await;
        lib.add_track(song("One", "Björk", "Début")).await.unwrap();
        lib.add_track(song("Two", "BJÖRK", "  DÉBUT ")).await.unwrap();
        assert_eq!(albums(&lib).await, vec![row("Début", "Björk", 2)]);
    }

    #[tokio::test]
    async fn album_artist_tag_keeps_a_compilation_together() {
        let lib = library().await;
        for artist in ["A", "B", "C"] {
            lib.add_track(tagged("Song", artist, "Hits", "Label")).await.unwrap();
        }
        assert_eq!(albums(&lib).await, vec![row("Hits", "Label", 3)]);
        // a different album artist is a different album, no question asked
        assert!(matches!(find(&lib, "Hits", "Queen", Some("Queen")).await, AlbumMatch::New));
    }

    #[tokio::test]
    async fn unrelated_artist_is_suggested_and_joins_only_when_confirmed() {
        let lib = library().await;
        lib.add_track(song("absolute", "nuphory", "OWC 2026")).await.unwrap();

        let AlbumMatch::Suggested { albums: found } = find(&lib, "owc 2026", "Billium", None).await
        else {
            panic!("expected a suggestion");
        };
        let mut joining = song("Capriccio", "Billium", "owc 2026");
        joining.album_id = Some(found[0].id);
        lib.add_track(joining).await.unwrap();
        assert_eq!(albums(&lib).await, vec![row("OWC 2026", "Various Artists", 2)]);

        // both artists are known to be on it now, so their next songs join by themselves
        lib.add_track(song("Another", "Billium", "OWC 2026")).await.unwrap();
        lib.add_track(song("Another", "nuphory", "OWC 2026")).await.unwrap();
        assert_eq!(albums(&lib).await, vec![row("OWC 2026", "Various Artists", 4)]);

        // not confirmed -> separate
        lib.add_track(song("Other", "Someone", "OWC 2026")).await.unwrap();
        assert_eq!(albums(&lib).await.len(), 2);
    }

    #[tokio::test]
    async fn joining_with_a_guest_keeps_the_album_artist() {
        let lib = library().await;
        lib.add_track(song("One", "Drake", "Views")).await.unwrap();
        let mut guest = song("Two", "Drake feat. Rihanna", "Views");
        guest.album_id = Some(lib.get_albums().await.unwrap()[0].id);
        lib.add_track(guest).await.unwrap();
        assert_eq!(albums(&lib).await, vec![row("Views", "Drake", 2)]);
        assert!(!is_credited("Drakes", "Drake"));
    }

    #[tokio::test]
    async fn a_later_tag_corrects_a_guessed_album_artist() {
        let lib = library().await;
        lib.add_track(song("One", "Daft Punk", "RAM")).await.unwrap();
        lib.add_track(tagged("Two", "Daft Punk, Pharrell", "RAM", "Daft Punk")).await.unwrap();
        lib.add_track(tagged("Three", "Giorgio", "RAM", "Daft Punk")).await.unwrap();
        assert_eq!(albums(&lib).await, vec![row("RAM", "Daft Punk", 3)]);
    }

    #[tokio::test]
    async fn an_album_id_for_another_title_is_ignored() {
        let lib = library().await;
        lib.add_track(song("One", "A", "First")).await.unwrap();
        let mut other = song("Two", "B", "Second");
        other.album_id = Some(lib.get_albums().await.unwrap()[0].id);
        lib.add_track(other).await.unwrap();
        assert_eq!(albums(&lib).await, vec![row("First", "A", 1), row("Second", "B", 1)]);
    }

    #[tokio::test]
    async fn songs_without_an_album_are_not_an_album() {
        let lib = library().await;
        lib.add_track(song("One", "A", "")).await.unwrap();
        lib.add_track(song("Two", "B", "Unknown Album")).await.unwrap();
        assert!(albums(&lib).await.is_empty());
        assert_eq!(lib.get_album_tracks(UNKNOWN_ALBUM_ID).await.unwrap().len(), 2);
    }

    #[tokio::test]
    async fn album_disappears_with_its_last_song() {
        let lib = library().await;
        let one = lib.add_track(song("One", "A", "Album")).await.unwrap();
        let two = lib.add_track(song("Two", "A", "Album")).await.unwrap();
        lib.remove_track(one).await.unwrap();
        assert_eq!(albums(&lib).await, vec![row("Album", "A", 1)]);
        lib.remove_track(two).await.unwrap();
        assert!(albums(&lib).await.is_empty());
    }

    #[tokio::test]
    async fn album_songs_are_in_disc_and_track_order() {
        let lib = library().await;
        for (title, disc, number) in [
            ("no number", None, None),
            ("2-1", Some(2), Some(1)),
            ("1-2", Some(1), Some(2)),
            ("1-1", None, Some(1)),
        ] {
            let mut s = song(title, "A", "Album");
            s.disc_number = disc;
            s.track_number = number;
            s.thumbnail_base64 = Some(title.into());
            lib.add_track(s).await.unwrap();
        }
        let album = lib.get_albums().await.unwrap().remove(0);
        assert_eq!(album.thumbnail_base64.as_deref(), Some("1-1"));
        let titles: Vec<String> = lib
            .get_album_tracks(album.id)
            .await
            .unwrap()
            .into_iter()
            .map(|t| t.title)
            .collect();
        assert_eq!(titles, ["1-1", "1-2", "no number", "2-1"]);
    }

    #[tokio::test]
    async fn migration_merges_split_albums() {
        let db = pool(&[M1, M2]).await;
        sqlx::raw_sql(
            "INSERT INTO artists (id, name) VALUES (2,'nuphory'), (3,'Billium'), (4,'Drake, Rihanna'), (5,'Drake');
             INSERT INTO albums (id, title, artist_id) VALUES
                (2,'OWC 2026',2), (3,'owc 2026',3), (4,'Views',4), (5,'Views',5),
                (6,'Unknown Album',2), (7,'Solo',2), (8,'Ghost',3);
             INSERT INTO tracks (id, file_path, title, artist_id, album_id, duration_ms, file_format, file_size)
             VALUES (1,'1','1',2,2,1,'mp3',1), (2,'2','2',3,3,1,'mp3',1), (3,'3','3',4,4,1,'mp3',1),
                    (4,'4','4',5,5,1,'mp3',1), (5,'5','5',2,6,1,'mp3',1), (6,'6','6',2,7,1,'mp3',1);",
        )
        .execute(&db)
        .await
        .unwrap();
        sqlx::raw_sql(M3).execute(&db).await.unwrap();

        let lib = Database { db, queue: Default::default() };
        assert_eq!(
            albums(&lib).await,
            vec![
                row("OWC 2026", "Various Artists", 2),
                row("Solo", "nuphory", 1),
                row("Views", "Drake", 2),
            ]
        );
        assert_eq!(lib.get_album_tracks(UNKNOWN_ALBUM_ID).await.unwrap().len(), 1);
    }
}
