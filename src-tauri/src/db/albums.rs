// Albums: deciding which album a new song belongs to, and reading albums back.
//
// An album is a property of its songs: it appears with its first song and disappears with
// its last one. It's identified by title + ALBUM artists, not the artists of a single song.

use std::collections::HashSet;

use sqlx::SqliteConnection;

use crate::models::{AlbumMatch, AlbumPreview, AppState as Database, ExtractedTrack, Track};

use super::artists::{
    clean_names, find_or_create_artist, known_artists, split_credit, VARIOUS_ARTISTS,
};
use super::{db_err, name_key, TRACK_SELECT};

// disc, then track number; songs without a number go last, in the order they were added
const ALBUM_ORDER: &str =
    "COALESCE(t.disc_number, 1), t.track_number IS NULL, t.track_number, t.id";

fn keys(names: &[String]) -> HashSet<String> {
    names.iter().map(|n| name_key(n)).collect()
}

pub(super) fn has_album(title: &str) -> bool {
    !["", "unknown album"].contains(&name_key(title).as_str())
}

// the artists named by an "album artist" tag; empty = no tag
async fn tagged_artists(
    conn: &mut SqliteConnection,
    credit: Option<&str>,
    listed: &[String],
) -> Result<Vec<String>, String> {
    let known = known_artists(conn).await?;
    let names = split_credit(credit.unwrap_or_default(), listed, &known)
        .into_iter()
        .map(|a| match name_key(&a.name).as_str() {
            "va" | "various" | "various artists" => VARIOUS_ARTISTS.to_string(),
            _ => a.name,
        });
    Ok(clean_names(names))
}

async fn album_artists(conn: &mut SqliteConnection, album_id: i64) -> Result<Vec<String>, String> {
    sqlx::query_scalar(
        "SELECT ar.name FROM album_artists aa JOIN artists ar ON ar.id = aa.artist_id
         WHERE aa.album_id = ? ORDER BY aa.position",
    )
    .bind(album_id)
    .fetch_all(conn)
    .await
    .map_err(db_err)
}

async fn artists_of_songs(
    conn: &mut SqliteConnection,
    album_id: i64,
) -> Result<Vec<String>, String> {
    sqlx::query_scalar(
        "SELECT DISTINCT ar.name FROM tracks t
         JOIN track_artists ta ON ta.track_id = t.id AND ta.role = 'performer'
         JOIN artists ar ON ar.id = ta.artist_id
         WHERE t.album_id = ?",
    )
    .bind(album_id)
    .fetch_all(conn)
    .await
    .map_err(db_err)
}

// Which album does a song with these tags belong to? Never changes anything.
// `tagged`: the album artists according to the song, empty when it doesn't say
async fn match_album(
    conn: &mut SqliteConnection,
    title: &str,
    artists: &[String],
    tagged: &[String],
) -> Result<AlbumMatch, String> {
    if !has_album(title) {
        return Ok(AlbumMatch::None);
    }

    let ids: Vec<i64> = sqlx::query_scalar("SELECT id FROM albums WHERE title_key = ? ORDER BY id")
        .bind(name_key(title))
        .fetch_all(&mut *conn)
        .await
        .map_err(db_err)?;

    let mut candidates = Vec::new();
    for id in ids {
        if let Some(album) = previews(conn, Some(id)).await?.pop() {
            let by = keys(&album_artists(conn, id).await?);
            candidates.push((album, by));
        }
    }

    // the album artist tag is the strongest signal. Two tags that disagree = two albums
    let exact = if tagged.is_empty() { keys(artists) } else { keys(tagged) };
    if let Some(i) = candidates.iter().position(|(_, by)| *by == exact) {
        return Ok(AlbumMatch::Existing { album: candidates.swap_remove(i).0 });
    }
    if !tagged.is_empty() {
        candidates.retain(|(album, _)| !album.artists_tagged);
    }

    // then an artist in common: first with the album itself, then with a song on it.
    // The song's main artist counts before its guests
    let wanted = || tagged.iter().chain(artists).map(|n| name_key(n));
    for artist in wanted() {
        if let Some(i) = candidates.iter().position(|(_, by)| by.contains(&artist)) {
            return Ok(AlbumMatch::Existing { album: candidates.swap_remove(i).0 });
        }
    }
    for i in 0..candidates.len() {
        let on_album = keys(&artists_of_songs(conn, candidates[i].0.id).await?);
        if wanted().any(|artist| on_album.contains(&artist)) {
            return Ok(AlbumMatch::Existing { album: candidates.swap_remove(i).0 });
        }
    }

    // same title, nobody in common: a compilation or a coincidence, only the user knows
    Ok(if candidates.is_empty() {
        AlbumMatch::New
    } else {
        AlbumMatch::Suggested { albums: candidates.into_iter().map(|(album, _)| album).collect() }
    })
}

// Finds the album for a song that's being added, creating it if needed
pub(super) async fn album_for_track(
    conn: &mut SqliteConnection,
    track: &ExtractedTrack,
    artists: &[String],
) -> Result<Option<i64>, String> {
    let tagged = tagged_artists(conn, track.album_artist.as_deref(), &track.album_artists).await?;

    let existing = match match_album(conn, &track.album, artists, &tagged).await? {
        AlbumMatch::None => return Ok(None),
        AlbumMatch::New => None,
        AlbumMatch::Existing { album } => {
            if !album.artists_tagged && tagged.is_empty() {
                // "A feat. B" and "A feat. C" on one album: the album is by A
                let mut shared = album_artists(conn, album.id).await?;
                let before = shared.len();
                let on_song = keys(artists);
                shared.retain(|n| on_song.contains(&name_key(n)));
                if !shared.is_empty() && shared.len() < before {
                    set_album_artists(conn, album.id, &shared).await?;
                }
            }
            Some(album)
        }
        // not picked by the user -> a separate album
        AlbumMatch::Suggested { albums } => {
            let picked = albums.into_iter().find(|a| Some(a.id) == track.album_id);
            if let (Some(album), true) = (&picked, tagged.is_empty()) {
                if !album.artists_tagged {
                    set_album_artists(conn, album.id, &[VARIOUS_ARTISTS.to_string()]).await?;
                }
            }
            picked
        }
    };

    if let Some(album) = existing {
        // so far the album artists were a guess, this song knows
        if !album.artists_tagged && !tagged.is_empty() {
            set_album_artists(conn, album.id, &tagged).await?;
            sqlx::query("UPDATE albums SET artists_tagged = 1 WHERE id = ?")
                .bind(album.id)
                .execute(&mut *conn)
                .await
                .map_err(db_err)?;
        }
        return Ok(Some(album.id));
    }

    let id: i64 = sqlx::query_scalar(
        "INSERT INTO albums (title, title_key, artists_tagged) VALUES (?, ?, ?) RETURNING id",
    )
    .bind(track.album.trim())
    .bind(name_key(&track.album))
    .bind(!tagged.is_empty())
    .fetch_one(&mut *conn)
    .await
    .map_err(db_err)?;
    set_album_artists(conn, id, if tagged.is_empty() { artists } else { &tagged }).await?;
    Ok(Some(id))
}

async fn set_album_artists(
    conn: &mut SqliteConnection,
    album_id: i64,
    names: &[String],
) -> Result<(), String> {
    sqlx::query("DELETE FROM album_artists WHERE album_id = ?")
        .bind(album_id)
        .execute(&mut *conn)
        .await
        .map_err(db_err)?;
    for (position, name) in names.iter().enumerate() {
        let artist_id = find_or_create_artist(conn, name).await?;
        sqlx::query("INSERT INTO album_artists (album_id, artist_id, position) VALUES (?, ?, ?)")
            .bind(album_id)
            .bind(artist_id)
            .bind(position as i64)
            .execute(&mut *conn)
            .await
            .map_err(db_err)?;
    }
    Ok(())
}

// the cover is the first song's
async fn previews(
    conn: &mut SqliteConnection,
    id: Option<i64>,
) -> Result<Vec<AlbumPreview>, String> {
    let sql = format!(
        r#"
        SELECT
            al.id,
            al.title,
            al.artists_tagged,
            COALESCE((
                SELECT group_concat(ar.name, ', ' ORDER BY aa.position)
                FROM album_artists aa JOIN artists ar ON ar.id = aa.artist_id
                WHERE aa.album_id = al.id
            ), '') AS artist_name,
            (SELECT COUNT(*) FROM tracks WHERE album_id = al.id) AS track_count,
            aw.data AS thumbnail_base64,
            aw.mime AS thumbnail_mime
        FROM albums al
        LEFT JOIN artworks aw ON aw.id = (
            SELECT t.artwork_id FROM tracks t
            WHERE t.album_id = al.id AND t.artwork_id IS NOT NULL
            ORDER BY {ALBUM_ORDER} LIMIT 1
        )
        WHERE ?1 IS NULL OR al.id = ?1
        ORDER BY al.title_key, al.id
        "#
    );
    sqlx::query_as(&sql).bind(id).fetch_all(conn).await.map_err(db_err)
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
        let sql = format!("{TRACK_SELECT} WHERE t.album_id = ? ORDER BY {ALBUM_ORDER}");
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
    artists: Vec<String>,
    album_artist: Option<String>,
    album_artists: Vec<String>,
) -> Result<AlbumMatch, String> {
    let mut conn = state.db.acquire().await.map_err(db_err)?;
    let tagged = tagged_artists(&mut conn, album_artist.as_deref(), &album_artists).await?;
    match_album(&mut conn, &title, &clean_names(artists), &tagged).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_library as library;

    fn song(title: &str, artist: &str, album: &str) -> ExtractedTrack {
        ExtractedTrack {
            file_path: format!("/music/{artist} - {title}.mp3"),
            title: title.into(),
            artist: artist.into(),
            album: album.into(),
            file_format: "mp3".into(),
            ..Default::default()
        }
    }

    fn tagged(title: &str, artist: &str, album: &str, album_artist: &str) -> ExtractedTrack {
        ExtractedTrack { album_artist: Some(album_artist.into()), ..song(title, artist, album) }
    }

    async fn find(lib: &Database, title: &str, artist: &str) -> AlbumMatch {
        let mut conn = lib.db.acquire().await.unwrap();
        match_album(&mut conn, title, &[artist.to_string()], &[]).await.unwrap()
    }

    // (title, album artists, songs)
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
            lib.add_track(tagged("Song", artist, "Hits", "VA")).await.unwrap();
        }
        assert_eq!(albums(&lib).await, vec![row("Hits", "Various Artists", 3)]);
        // a different album artist is a different album, no question asked
        lib.add_track(tagged("Song", "Queen", "Hits", "Queen")).await.unwrap();
        assert_eq!(albums(&lib).await.len(), 2);
    }

    #[tokio::test]
    async fn unrelated_artist_is_suggested_and_joins_only_when_confirmed() {
        let lib = library().await;
        lib.add_track(song("absolute", "nuphory", "OWC 2026")).await.unwrap();

        let AlbumMatch::Suggested { albums: found } = find(&lib, "owc 2026", "Billium").await else {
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
    async fn collaborations_join_the_album_of_the_shared_artist() {
        let lib = library().await;
        lib.add_track(song("One", "Drake feat. Rihanna", "Views")).await.unwrap();
        assert_eq!(albums(&lib).await, vec![row("Views", "Drake, Rihanna", 1)]);
        lib.add_track(song("Two", "Drake feat. Future", "Views")).await.unwrap();
        lib.add_track(song("Three", "Drake", "Views")).await.unwrap();
        assert_eq!(albums(&lib).await, vec![row("Views", "Drake", 3)]);
    }

    #[tokio::test]
    async fn an_album_can_have_several_artists() {
        let lib = library().await;
        lib.add_track(song("Solo", "JAY-Z", "4:44")).await.unwrap();
        lib.add_track(song("Solo", "Kanye West", "Ye")).await.unwrap();
        for title in ["One", "Two"] {
            let t = tagged(title, "JAY-Z & Kanye West", "Throne", "JAY-Z & Kanye West");
            lib.add_track(t).await.unwrap();
        }
        assert_eq!(albums(&lib).await[1], row("Throne", "JAY-Z, Kanye West", 2));
        assert_eq!(lib.get_artists().await.unwrap().len(), 2);
    }

    #[tokio::test]
    async fn a_later_tag_corrects_a_guessed_album_artist() {
        let lib = library().await;
        lib.add_track(song("One", "Daft Punk", "RAM")).await.unwrap();
        lib.add_track(tagged("Two", "Pharrell", "RAM", "Daft Punk")).await.unwrap();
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
    async fn unknown_artists_and_albums_are_not_stored() {
        let lib = library().await;
        lib.add_track(song("One", "", "")).await.unwrap();
        lib.add_track(song("Two", "Unknown Artist", "Unknown Album")).await.unwrap();
        assert!(albums(&lib).await.is_empty());
        assert!(lib.get_artists().await.unwrap().is_empty());
        let tracks = lib.get_tracks_with_names().await.unwrap();
        assert!(tracks.iter().all(|t| t.artist_name.is_empty() && t.album_id.is_none()));
        // an album with no known artist still stays together
        lib.add_track(song("Three", "", "Tape")).await.unwrap();
        lib.add_track(song("Four", "", "Tape")).await.unwrap();
        assert_eq!(albums(&lib).await, vec![row("Tape", "", 2)]);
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
            lib.add_track(s).await.unwrap();
        }
        let album = lib.get_albums().await.unwrap().remove(0);
        let songs = lib.get_album_tracks(album.id).await.unwrap();
        let titles: Vec<String> = songs.into_iter().map(|t| t.title).collect();
        assert_eq!(titles, ["1-1", "1-2", "no number", "2-1"]);
    }
}
