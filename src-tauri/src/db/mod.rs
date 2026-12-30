pub mod albums;
pub mod artists;
pub mod open;

use std::collections::HashSet;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use sha2::{Digest, Sha256};
use sqlx::SqliteConnection;

use crate::{
    models::{
        AppState as Database, EditedTrack, ExtractedTrack, Playlist, PlaylistEnd, PlaylistPreview,
        Track, TrackDetails,
    },
    utils::{tag_reader::{read_text_tags, read_year}, tag_writer::update_tags},
};

fn db_err(e: sqlx::Error) -> String {
    format!("Database error: {}", e)
}

// What different spellings of one name have in common. Stored in the *_key columns
// because SQLite's own case-insensitive comparison only knows ASCII
pub fn name_key(name: &str) -> String {
    name.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

// every query that returns a models::Track starts with this
const TRACK_SELECT: &str = "
    SELECT t.id, t.file_path, t.title, t.album_id, t.disc_number, t.track_number,
           t.duration_ms, t.file_format, t.file_size, t.added_at,
           t.artist_credit AS artist_name,
           al.title        AS album_name,
           aw.hash         AS cover
    FROM tracks t
    LEFT JOIN albums   al ON al.id = t.album_id
    LEFT JOIN artworks aw ON aw.id = t.artwork_id";

// the same picture is stored once, however many songs use it
async fn save_artwork(
    conn: &mut SqliteConnection,
    track: &ExtractedTrack,
) -> Result<Option<i64>, String> {
    let Some(encoded) = track.thumbnail_base64.as_deref().filter(|b| !b.is_empty()) else {
        return Ok(None);
    };
    let data = STANDARD.decode(encoded).map_err(|e| format!("Invalid cover art: {e}"))?;

    sqlx::query_scalar(
        "INSERT INTO artworks (hash, mime, data) VALUES (?, ?, ?)
         ON CONFLICT (hash) DO UPDATE SET hash = hash RETURNING id",
    )
    .bind(hex::encode(Sha256::digest(&data)))
    .bind(track.thumbnail_mime.as_deref().unwrap_or("image/jpeg"))
    .bind(data)
    .fetch_one(conn)
    .await
    .map(Some)
    .map_err(db_err)
}

// albums, artists and artworks exist as long as a song uses them
async fn remove_unused(conn: &mut SqliteConnection) -> Result<(), String> {
    for sql in [
        "DELETE FROM albums WHERE NOT EXISTS (SELECT 1 FROM tracks WHERE album_id = albums.id)",
        "DELETE FROM artists
         WHERE NOT EXISTS (SELECT 1 FROM track_artists WHERE artist_id = artists.id)
           AND NOT EXISTS (SELECT 1 FROM album_artists WHERE artist_id = artists.id)",
        "DELETE FROM artworks WHERE NOT EXISTS (SELECT 1 FROM tracks WHERE artwork_id = artworks.id)",
    ] {
        sqlx::query(sql).execute(&mut *conn).await.map_err(db_err)?;
    }
    Ok(())
}

// who a song is by, and how that's written on it
async fn credited_artists(
    conn: &mut SqliteConnection,
    track: &ExtractedTrack,
) -> Result<(Vec<String>, String), String> {
    // the artists as confirmed by the user; worked out from the credit if there are none
    let mut names = artists::clean_names(&track.artists);
    if names.is_empty() {
        let known = artists::known_artists(conn).await?;
        let credited = artists::split_credit(&track.artist, &[], &known);
        names = credited.into_iter().map(|a| a.name).collect();
    }
    let credit = match track.artist.trim() {
        _ if names.is_empty() => String::new(),
        "" => names.join(", "),
        credit => credit.to_string(),
    };
    Ok((names, credit))
}

async fn link_artists(
    conn: &mut SqliteConnection,
    track_id: i64,
    names: &[String],
) -> Result<(), String> {
    for (position, name) in names.iter().enumerate() {
        let artist_id = artists::find_or_create_artist(conn, name).await?;
        sqlx::query("INSERT INTO track_artists (track_id, artist_id, position) VALUES (?, ?, ?)")
            .bind(track_id)
            .bind(artist_id)
            .bind(position as i64)
            .execute(&mut *conn)
            .await
            .map_err(db_err)?;
    }
    Ok(())
}

fn playlist_err(e: sqlx::Error) -> String {
    match e.as_database_error() {
        Some(e) if e.is_unique_violation() => "There's already a playlist with this name".into(),
        _ => db_err(e),
    }
}

async fn insert_playlist_tracks(
    conn: &mut SqliteConnection,
    playlist_id: i64,
    track_ids: &[i64],
) -> Result<(), String> {
    for (position, track_id) in track_ids.iter().enumerate() {
        let pos = position as i64;
        sqlx::query!(
            "INSERT INTO playlist_tracks (playlist_id, track_id, position) VALUES (?, ?, ?)",
            playlist_id,
            track_id,
            pos
        )
        .execute(&mut *conn)
        .await
        .map_err(|e| format!("Failed to add song {} to the playlist: {}", pos + 1, e))?;
    }
    Ok(())
}

fn valid_year(year: Option<i64>) -> Result<Option<i64>, String> {
    match year {
        Some(year) if !(1000..=9999).contains(&year) => Err(format!("{year} isn't a year")),
        year => Ok(year),
    }
}

async fn track_fields(
    conn: &mut SqliteConnection,
    track_id: i64,
) -> Result<ExtractedTrack, String> {
    let track: Track = sqlx::query_as(&format!("{TRACK_SELECT} WHERE t.id = ?"))
        .bind(track_id)
        .fetch_optional(&mut *conn)
        .await
        .map_err(db_err)?
        .ok_or("This song isn't in your library anymore")?;
    let (release_year, upload_year) =
        sqlx::query_as("SELECT release_year, upload_year FROM tracks WHERE id = ?")
            .bind(track_id)
            .fetch_one(&mut *conn)
            .await
            .map_err(db_err)?;
    // only when they're known: a guess would become a fact by saving it
    let album_artists = match track.album_id {
        Some(id) => albums::known_album_artists(conn, id).await?,
        None => Vec::new(),
    };
    Ok(ExtractedTrack {
        artists: artists::artists_of_track(conn, track_id).await?,
        file_path: track.file_path,
        title: track.title,
        artist: track.artist_name,
        album: track.album_name.unwrap_or_default(),
        album_artist: (!album_artists.is_empty()).then(|| album_artists.join(", ")),
        album_artists,
        track_number: track.track_number,
        disc_number: track.disc_number,
        release_year,
        upload_year,
        album_id: track.album_id,
        duration_ms: track.duration_ms,
        file_format: track.file_format,
        file_size: track.file_size,
        ..Default::default() // the cover, see get_track_fields
    })
}

#[allow(dead_code)]
impl Database {
    // track queries
    pub async fn get_tracks_with_names(&self) -> Result<Vec<Track>, String> {
        sqlx::query_as(&format!("{TRACK_SELECT} ORDER BY t.title COLLATE NOCASE"))
            .fetch_all(&self.db)
            .await
            .map_err(db_err)
    }

    pub async fn get_track_details(&self, track_id: i64) -> Result<TrackDetails, String> {
        // totals look like 11: CAST gives 0 when there is no number at the start
        sqlx::query_as(
            "SELECT t.album_id, t.track_number, t.release_year, t.upload_year,
                (SELECT NULLIF(CAST(value AS INTEGER), 0) FROM track_tags
                 WHERE track_id = t.id AND key IN ('TRACKTOTAL', 'TOTALTRACKS')
                 LIMIT 1) AS track_total
             FROM tracks t WHERE t.id = ?",
        )
        .bind(track_id)
        .fetch_one(&self.db)
        .await
        .map_err(db_err)
    }

    // opting to have struct as argument here because of the number of properties
    pub async fn add_track(&self, track: ExtractedTrack) -> Result<i64, String> {
        // check if exists
        if let Some(existing_id) = self.track_exists(&track.file_path).await? {
            return Ok(-existing_id); // negative value indicates dupe
        }

        let release_year = valid_year(track.release_year)?;

        // blocking file IO, so before the transaction and off the async runtime
        let path = track.file_path.clone();
        let tags = tokio::task::spawn_blocking(move || read_text_tags(&path))
            .await
            .map_err(|e| e.to_string())?;

        // one transaction: a failed insert must not leave an empty album or artist behind
        let mut tx = self.db.begin_with("BEGIN IMMEDIATE").await.map_err(db_err)?;

        let (names, credit) = credited_artists(&mut tx, &track).await?;
        let album_id = albums::album_for_track(&mut tx, &track, &names).await?;
        let artwork_id = save_artwork(&mut tx, &track).await?;

        let id: i64 = sqlx::query_scalar(
            "INSERT INTO tracks (file_path, title, artist_credit, album_id, disc_number,
                track_number, artwork_id, duration_ms, file_format, file_size,
                release_year, upload_year)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
        )
        .bind(&track.file_path)
        .bind(&track.title)
        .bind(credit)
        .bind(album_id)
        .bind(track.disc_number)
        .bind(track.track_number)
        .bind(artwork_id)
        .bind(track.duration_ms)
        .bind(&track.file_format)
        .bind(track.file_size)
        .bind(release_year)
        .bind(track.upload_year)
        .fetch_one(&mut *tx)
        .await
        .map_err(db_err)?;

        link_artists(&mut tx, id, &names).await?;

        for (position, (key, value)) in tags.iter().enumerate() {
            sqlx::query("INSERT INTO track_tags (track_id, key, position, value) VALUES (?, ?, ?, ?)")
                .bind(id)
                .bind(key)
                .bind(position as i64)
                .bind(value)
                .execute(&mut *tx)
                .await
                .map_err(db_err)?;
        }

        // joining an album can replace its artists, leaving one unused
        remove_unused(&mut tx).await?;
        tx.commit().await.map_err(db_err)?;

        Ok(id)
    }

    // a song of the library, the way it would be added: the fields that can be edited
    pub async fn get_track_fields(&self, track_id: i64) -> Result<ExtractedTrack, String> {
        let mut conn = self.db.acquire().await.map_err(db_err)?;
        let mut track = track_fields(&mut conn, track_id).await?;
        let cover: Option<(Vec<u8>, String)> = sqlx::query_as(
            "SELECT aw.data, aw.mime FROM tracks t JOIN artworks aw ON aw.id = t.artwork_id
             WHERE t.id = ?",
        )
        .bind(track_id)
        .fetch_optional(&mut *conn)
        .await
        .map_err(db_err)?;
        if let Some((data, mime)) = cover {
            track.thumbnail_base64 = Some(STANDARD.encode(data));
            track.thumbnail_mime = Some(mime);
        }
        Ok(track)
    }

    // Changes the title, artists, album and release year; the rest of `track` is ignored. Returns the song
    // as it was and as it is now
    pub async fn update_track(
        &self,
        track_id: i64,
        track: ExtractedTrack,
    ) -> Result<(ExtractedTrack, ExtractedTrack), String> {
        let title = track.title.trim().to_string();
        if title.is_empty() {
            return Err("The song needs a title".to_string());
        }
        let release_year = valid_year(track.release_year)?;

        let mut tx = self.db.begin_with("BEGIN IMMEDIATE").await.map_err(db_err)?;
        let before = track_fields(&mut tx, track_id).await?;
        let (names, credit) = credited_artists(&mut tx, &track).await?;

        // a corrected spelling, ex. "daft punk": the same artist as before, so finding it by
        // name would keep the old one
        let named_before = before.artists.iter().chain(&before.album_artists);
        let named_before: Vec<&String> = named_before.collect();
        for name in names.iter().chain(&track.album_artists).chain(&track.album_artist) {
            let respelled = |old: &&String| name_key(old) == name_key(name);
            if !named_before.contains(&name) && named_before.iter().any(respelled) {
                sqlx::query("UPDATE artists SET name = ? WHERE name_key = ?")
                    .bind(name.trim())
                    .bind(name_key(name))
                    .execute(&mut *tx)
                    .await
                    .map_err(db_err)?;
            }
        }

        let album_id = albums::album_for_edited_track(&mut tx, track_id, &track, &names).await?;
        sqlx::query("UPDATE tracks SET title = ?, artist_credit = ?, album_id = ?, release_year = ? WHERE id = ?")
            .bind(title)
            .bind(credit)
            .bind(album_id)
            .bind(release_year)
            .bind(track_id)
            .execute(&mut *tx)
            .await
            .map_err(db_err)?;
        sqlx::query("DELETE FROM track_artists WHERE track_id = ? AND role = 'performer'")
            .bind(track_id)
            .execute(&mut *tx)
            .await
            .map_err(db_err)?;
        link_artists(&mut tx, track_id, &names).await?;

        for id in [before.album_id, album_id].into_iter().flatten() {
            albums::update_guessed_artists(&mut tx, id).await?;
        }
        remove_unused(&mut tx).await?;
        let after = track_fields(&mut tx, track_id).await?;
        tx.commit().await.map_err(db_err)?;
        Ok((before, after))
    }

    // the songs on an album with this title that have no track number
    pub async fn unnumbered_songs(&self, album: &str) -> Result<HashSet<i64>, String> {
        let ids: Vec<i64> = sqlx::query_scalar(
            "SELECT t.id FROM tracks t JOIN albums a ON a.id = t.album_id
             WHERE a.title_key = ? AND t.track_number IS NULL",
        )
        .bind(name_key(album))
        .fetch_all(&self.db)
        .await
        .map_err(db_err)?;
        Ok(ids.into_iter().collect())
    }

    // Only if it has no number yet and is on an album with this title. Returns the song as it
    // was and as it is now, or None if it stays as it is
    pub async fn number_song(
        &self,
        track_id: i64,
        album: &str,
        number: i64,
        total: Option<i64>,
    ) -> Result<Option<(ExtractedTrack, ExtractedTrack)>, String> {
        let mut tx = self.db.begin_with("BEGIN IMMEDIATE").await.map_err(db_err)?;
        let changed = sqlx::query(
            "UPDATE tracks SET track_number = ? WHERE id = ? AND track_number IS NULL
             AND album_id IN (SELECT id FROM albums WHERE title_key = ?)",
        )
        .bind(number)
        .bind(track_id)
        .bind(name_key(album))
        .execute(&mut *tx)
        .await
        .map_err(db_err)?;
        if changed.rows_affected() == 0 {
            return Ok(None);
        }
        if let Some(total) = total {
            sqlx::query("DELETE FROM track_tags WHERE track_id = ? AND key IN ('TRACKTOTAL', 'TOTALTRACKS')")
                .bind(track_id)
                .execute(&mut *tx)
                .await
                .map_err(db_err)?;
            sqlx::query(
                "INSERT INTO track_tags (track_id, key, position, value)
                 SELECT ?1, 'TRACKTOTAL', COALESCE(MAX(position) + 1, 0), ?2
                 FROM track_tags WHERE track_id = ?1",
            )
            .bind(track_id)
            .bind(total.to_string())
            .execute(&mut *tx)
            .await
            .map_err(db_err)?;
        }
        let mut after = track_fields(&mut tx, track_id).await?;
        tx.commit().await.map_err(db_err)?;
        after.track_total = total;
        Ok(Some((ExtractedTrack { track_number: None, ..after.clone() }, after)))
    }

    // returns true when the deleted track was the queue's current song
    pub async fn remove_track(&self, track_id: i64) -> Result<bool, String> {
        // hold the queue lock across the delete: the FK cascade removes the track's
        // queue_items rows, and the in-memory queue must be updated in the same step
        let mut queue = self.queue.lock().await;

        let mut tx = self.db.begin().await.map_err(db_err)?;
        sqlx::query("DELETE FROM tracks WHERE id = ?")
            .bind(track_id)
            .execute(&mut *tx)
            .await
            .map_err(db_err)?;
        remove_unused(&mut tx).await?;
        tx.commit().await.map_err(db_err)?;

        let mut next = queue.clone();
        let current_removed = next.remove_track(track_id);
        next.save_all(&self.db).await?;
        *queue = next;

        Ok(current_removed)
    }

    pub async fn track_exists(&self, file_path: &str) -> Result<Option<i64>, String> {
        // We use query_scalar to fetch a single value (the ID)
        let maybe_id = sqlx::query_scalar::<_, i64>("SELECT id FROM tracks WHERE file_path = ?")
            .bind(file_path)
            .fetch_optional(&self.db)
            .await
            .map_err(|e| format!("Failed to check track existence: {}", e))?;

        Ok(maybe_id)
    }

    pub async fn find_same_song(&self, title: &str, artist: &str) -> Result<Option<Track>, String> {
        let songs: Vec<Track> =
            sqlx::query_as(&format!("{TRACK_SELECT} WHERE t.title = ? COLLATE NOCASE ORDER BY t.id"))
                .bind(title.trim())
                .fetch_all(&self.db)
                .await
                .map_err(db_err)?;
        let artist = name_key(artist);
        Ok(songs.into_iter().find(|song| name_key(&song.artist_name) == artist))
    }

    // Songs that were downloaded before their upload year was kept: it's what their mp3 has as
    // its date. The release date, which newer ones have there, is never only a year without
    // also being in release_year
    pub async fn find_upload_years(&self) -> Result<(), String> {
        let songs: Vec<(i64, String)> = sqlx::query_as(
            "SELECT id, file_path FROM tracks
             WHERE release_year IS NULL AND upload_year IS NULL AND file_format = 'mp3'
               AND id IN (SELECT track_id FROM track_tags WHERE key = 'COMMENT' AND value LIKE 'http%')",
        )
        .fetch_all(&self.db)
        .await
        .map_err(db_err)?;
        for (id, path) in songs {
            let year = tokio::task::spawn_blocking(move || read_year(&path)).await;
            let Ok(Some(year)) = year else { continue };
            // unless the user filled one in just now
            sqlx::query("UPDATE tracks SET upload_year = ? WHERE id = ? AND release_year IS NULL")
                .bind(year)
                .bind(id)
                .execute(&self.db)
                .await
                .map_err(db_err)?;
        }
        Ok(())
    }

    // where the downloaded songs came from: yt-dlp leaves the link in the comment of the file,
    // or in PURL for ogg
    pub async fn source_links(&self) -> Result<Vec<(i64, String)>, String> {
        sqlx::query_as(
            "SELECT track_id, value FROM track_tags WHERE key IN ('COMMENT', 'PURL') AND value LIKE 'http%'",
        )
        .fetch_all(&self.db)
        .await
        .map_err(db_err)
    }

    // playlist queries
    pub async fn get_playlist(&self, id: i64) -> Result<Playlist, String> {
        sqlx::query_as::<_, Playlist>(
            "SELECT id, name, description, cover_path, cover_color, is_system, created_at, updated_at
            FROM playlists WHERE id = ?",
        )
        .bind(id)
        .fetch_one(&self.db)
        .await
        .map_err(|e| format!("Database error: {}", e))
    }

    // Fetches the first 4 covers along with each playlist, so the frontend doesn't have to
    pub async fn get_playlists_with_previews(&self) -> Result<Vec<PlaylistPreview>, String> {
        sqlx::query_as(
            "SELECT p.id, p.name, p.description, p.cover_path, p.pin_position,
                    (SELECT COUNT(*) FROM playlist_tracks WHERE playlist_id = p.id) AS track_count,
                    (SELECT json_group_array(hash) FROM (
                        SELECT aw.hash FROM playlist_tracks pt
                        JOIN tracks t    ON t.id  = pt.track_id
                        JOIN artworks aw ON aw.id = t.artwork_id
                        WHERE pt.playlist_id = p.id
                        ORDER BY pt.position LIMIT 4
                    )) AS covers
             FROM playlists p
             WHERE p.is_system = 0
             ORDER BY p.name COLLATE NOCASE",
        )
        .fetch_all(&self.db)
        .await
        .map_err(db_err)
    }

    // when there's already one with this name, it gets a number: "New Playlist 2"
    pub async fn save_playlist(
        &self,
        name: String,
        description: Option<String>,
        cover_path: Option<String>,
        track_ids: Vec<i64>,
    ) -> Result<i64, String> {
        let mut tx = self.db.begin_with("BEGIN IMMEDIATE").await.map_err(db_err)?;
        let taken: Vec<String> = sqlx::query_scalar("SELECT name FROM playlists WHERE is_system = 0")
            .fetch_all(&mut *tx)
            .await
            .map_err(db_err)?;
        let is_free = |name: &String| !taken.iter().any(|t| t.eq_ignore_ascii_case(name));
        let numbered = (2..).map(|n| format!("{name} {n}"));
        let name = std::iter::once(name.clone()).chain(numbered).find(is_free).unwrap_or(name);

        let playlist_id = sqlx::query_scalar!(
            "INSERT INTO playlists (name, description, cover_path) VALUES (?, ?, ?) RETURNING id",
            name,
            description,
            cover_path
        )
        .fetch_one(&mut *tx)
        .await
        .map_err(playlist_err)?;

        insert_playlist_tracks(&mut tx, playlist_id, &track_ids).await?;
        tx.commit().await.map_err(db_err)?;
        Ok(playlist_id)
    }

    // The playlist with this name, or a new one: downloading a playlist again, for its new
    // songs, continues the one from the first time
    pub async fn find_or_create_playlist(&self, name: &str) -> Result<PlaylistEnd, String> {
        let name = match name.trim() {
            "" => "New Playlist",
            name => name,
        };
        // names of the user's playlists are unique, see idx_playlists_name_unique_user
        sqlx::query_as(
            "INSERT INTO playlists (name) VALUES (?)
             ON CONFLICT (name COLLATE NOCASE) WHERE is_system = 0 DO UPDATE SET name = name
             RETURNING id, (
                 SELECT COALESCE(MAX(position) + 1, 0) FROM playlist_tracks
                 WHERE playlist_id = playlists.id
             ) AS next_position",
        )
        .bind(name)
        .fetch_one(&self.db)
        .await
        .map_err(db_err)
    }

    // Adds one song at a position, or at the end if that's taken because the playlist was
    // changed in the meantime. None = at the end. Does nothing if the song is already in it.
    // Positions may have gaps, so songs can be added in any order and still end up in the right one
    pub async fn add_to_playlist(
        &self,
        playlist_id: i64,
        track_id: i64,
        position: Option<i64>,
    ) -> Result<(), String> {
        sqlx::query(
            "INSERT INTO playlist_tracks (playlist_id, track_id, position)
             SELECT ?1, ?2, CASE
                 WHEN ?3 IS NULL
                   OR EXISTS (SELECT 1 FROM playlist_tracks WHERE playlist_id = ?1 AND position = ?3)
                 THEN (SELECT COALESCE(MAX(position) + 1, 0) FROM playlist_tracks WHERE playlist_id = ?1)
                 ELSE ?3 END
             WHERE NOT EXISTS (
                 SELECT 1 FROM playlist_tracks WHERE playlist_id = ?1 AND track_id = ?2)",
        )
        .bind(playlist_id)
        .bind(track_id)
        .bind(position)
        .execute(&self.db)
        .await
        .map(|_| ())
        .map_err(db_err)
    }

    // the ids of the playlists this song is in
    pub async fn get_playlists_with_track(&self, track_id: i64) -> Result<Vec<i64>, String> {
        sqlx::query_scalar("SELECT playlist_id FROM playlist_tracks WHERE track_id = ?")
            .bind(track_id)
            .fetch_all(&self.db)
            .await
            .map_err(db_err)
    }

    // Returns tracks in position order
    pub async fn get_playlist_tracks(&self, playlist_id: i64) -> Result<Vec<Track>, String> {
        sqlx::query_as(&format!(
            "{TRACK_SELECT}
             JOIN playlist_tracks pt ON pt.track_id = t.id
             WHERE pt.playlist_id = ?
             ORDER BY pt.position"
        ))
        .bind(playlist_id)
        .fetch_all(&self.db)
        .await
        .map_err(db_err)
    }

    // Delete + re-insert is the cleanest way to handle reordering without
    // fighting the UNIQUE(playlist_id, position) constraint.
    // known_ids: the songs that were in it when the user started editing. A download can add
    // more in the meantime, those stay in it, at the end
    pub async fn update_playlist(
        &self,
        id: i64,
        name: String,
        description: Option<String>,
        cover_path: Option<String>,
        mut track_ids: Vec<i64>,
        known_ids: Vec<i64>,
    ) -> Result<(), String> {
        // all of it or nothing, otherwise an error halfway would lose the songs after it
        let mut tx = self.db.begin_with("BEGIN IMMEDIATE").await.map_err(db_err)?;
        sqlx::query!(
            "UPDATE playlists
            SET name = ?, description = ?, cover_path = ?, updated_at = unixepoch()
            WHERE id = ?",
            name,
            description,
            cover_path,
            id
        )
        .execute(&mut *tx)
        .await
        .map_err(playlist_err)?;

        let current: Vec<i64> = sqlx::query_scalar(
            "SELECT track_id FROM playlist_tracks WHERE playlist_id = ? ORDER BY position",
        )
        .bind(id)
        .fetch_all(&mut *tx)
        .await
        .map_err(db_err)?;
        for track_id in current {
            if !known_ids.contains(&track_id) && !track_ids.contains(&track_id) {
                track_ids.push(track_id);
            }
        }

        sqlx::query!("DELETE FROM playlist_tracks WHERE playlist_id = ?", id)
            .execute(&mut *tx)
            .await
            .map_err(db_err)?;
        insert_playlist_tracks(&mut tx, id, &track_ids).await?;
        tx.commit().await.map_err(db_err)
    }

    pub async fn delete_playlist(&self, id: i64) -> Result<(), String> {
        // ON DELETE CASCADE handles playlist_tracks automatically
        sqlx::query!("DELETE FROM playlists WHERE id = ?", id)
            .execute(&self.db)
            .await
            .map_err(|e| format!("Failed to delete playlist: {}", e))?;

        Ok(())
    }

    // Pins a playlist to the sidebar, below the ones already there, or unpins it.
    // Returns its new pin_position. Pinning a pinned playlist leaves it where it is
    pub async fn set_playlist_pinned(&self, id: i64, pinned: bool) -> Result<Option<i64>, String> {
        sqlx::query_scalar(
            "UPDATE playlists
             SET pin_position = CASE WHEN ? THEN COALESCE(
                 pin_position,
                 (SELECT COALESCE(MAX(pin_position), -1) + 1 FROM playlists)
             ) END
             WHERE id = ? RETURNING pin_position",
        )
        .bind(pinned)
        .bind(id)
        .fetch_one(&self.db)
        .await
        .map_err(db_err)
    }

    // maintenance functions

    // pub async fn sync_database();
}

// Tauri Commands
#[allow(dead_code)]
#[tauri::command]
pub async fn get_tracks_with_names(
    state: tauri::State<'_, Database>,
) -> Result<Vec<Track>, String> {
    state.get_tracks_with_names().await
}

#[allow(dead_code)]
#[tauri::command]
pub async fn add_track(
    state: tauri::State<'_, Database>,
    track: ExtractedTrack,
) -> Result<i64, String> {
    state.add_track(track).await
}

#[allow(dead_code)]
#[tauri::command]
pub async fn get_playlist(state: tauri::State<'_, Database>, id: i64) -> Result<Playlist, String> {
    state.get_playlist(id).await
}

#[allow(dead_code)]
#[tauri::command]
pub async fn get_playlists_with_previews(
    state: tauri::State<'_, Database>,
) -> Result<Vec<PlaylistPreview>, String> {
    state.get_playlists_with_previews().await
}

#[allow(dead_code)]
#[tauri::command]
pub async fn save_playlist(
    state: tauri::State<'_, Database>,
    name: String,
    description: Option<String>,
    cover_path: Option<String>,
    track_ids: Vec<i64>,
) -> Result<i64, String> {
    state
        .save_playlist(name, description, cover_path, track_ids)
        .await
}

#[allow(dead_code)]
#[tauri::command]
pub async fn get_playlist_tracks(
    state: tauri::State<'_, Database>,
    playlist_id: i64,
) -> Result<Vec<Track>, String> {
    state.get_playlist_tracks(playlist_id).await
}

#[allow(dead_code)]
#[tauri::command]
pub async fn update_playlist(
    state: tauri::State<'_, Database>,
    id: i64,
    name: String,
    description: Option<String>,
    cover_path: Option<String>,
    track_ids: Vec<i64>,
    known_ids: Vec<i64>,
) -> Result<(), String> {
    state
        .update_playlist(id, name, description, cover_path, track_ids, known_ids)
        .await
}

#[allow(dead_code)]
#[tauri::command]
pub async fn delete_playlist(state: tauri::State<'_, Database>, id: i64) -> Result<(), String> {
    state.delete_playlist(id).await
}

#[tauri::command]
pub async fn find_or_create_playlist(
    state: tauri::State<'_, Database>,
    name: String,
) -> Result<PlaylistEnd, String> {
    state.find_or_create_playlist(&name).await
}

#[tauri::command]
pub async fn add_to_playlist(
    state: tauri::State<'_, Database>,
    playlist_id: i64,
    track_id: i64,
    position: Option<i64>,
) -> Result<(), String> {
    state.add_to_playlist(playlist_id, track_id, position).await
}

#[tauri::command]
pub async fn get_playlists_with_track(
    state: tauri::State<'_, Database>,
    track_id: i64,
) -> Result<Vec<i64>, String> {
    state.get_playlists_with_track(track_id).await
}

#[tauri::command]
pub async fn set_playlist_pinned(
    state: tauri::State<'_, Database>,
    id: i64,
    pinned: bool,
) -> Result<Option<i64>, String> {
    state.set_playlist_pinned(id, pinned).await
}

#[allow(dead_code)]
#[tauri::command]
pub async fn remove_track(state: tauri::State<'_, Database>, track_id: i64) -> Result<bool, String> {
    state.remove_track(track_id).await
}

#[tauri::command]
pub async fn get_track_fields(
    state: tauri::State<'_, Database>,
    track_id: i64,
) -> Result<ExtractedTrack, String> {
    state.get_track_fields(track_id).await
}

// saves the changes in the library, then in the file itself
#[tauri::command]
pub async fn update_track(
    state: tauri::State<'_, Database>,
    track_id: i64,
    track: ExtractedTrack,
) -> Result<EditedTrack, String> {
    let (before, after) = state.update_track(track_id, track).await?;
    let album_id = after.album_id;

    // blocking file IO, so off the async runtime
    let written = tokio::task::spawn_blocking(move || update_tags(&before, &after))
        .await
        .map_err(|e| e.to_string())?;
    let file_error = match written {
        Ok(None) => None, // nothing in it had to change
        Ok(Some(file_size)) => sqlx::query("UPDATE tracks SET file_size = ? WHERE id = ?")
            .bind(file_size)
            .bind(track_id)
            .execute(&state.db)
            .await
            .err()
            .map(db_err),
        Err(e) => Some(e),
    };
    Ok(EditedTrack { album_id, file_error })
}

#[derive(Debug, serde::Deserialize)]
pub struct SongNumber {
    track_id: i64,
    track_number: i64,
}

// Fills in the track numbers of songs that were added without one, now that an album link says
// what they are. Returns how many got one
#[tauri::command]
pub async fn number_album_songs(
    state: tauri::State<'_, Database>,
    album: String,
    total: Option<i64>,
    songs: Vec<SongNumber>,
) -> Result<usize, String> {
    let mut count = 0;
    for song in songs {
        let numbered = state.number_song(song.track_id, &album, song.track_number, total).await?;
        let Some((before, after)) = numbered else { continue };
        count += 1;
        let path = after.file_path.clone();
        let written = tokio::task::spawn_blocking(move || update_tags(&before, &after))
            .await
            .map_err(|e| e.to_string())?;
        match written {
            Ok(None) => {}
            Ok(Some(file_size)) => {
                sqlx::query("UPDATE tracks SET file_size = ? WHERE id = ?")
                    .bind(file_size)
                    .bind(song.track_id)
                    .execute(&state.db)
                    .await
                    .map_err(db_err)?;
            }
            // not fatal: the library has the number either way
            Err(e) => eprintln!("could not write the track number to {path}: {e}"),
        }
    }
    Ok(count)
}

#[tauri::command]
pub async fn find_same_song(
    state: tauri::State<'_, Database>,
    title: String,
    artist: String,
) -> Result<Option<Track>, String> {
    state.find_same_song(&title, &artist).await
}

#[tauri::command]
pub async fn get_track_details(
    state: tauri::State<'_, Database>,
    track_id: i64,
) -> Result<TrackDetails, String> {
    state.get_track_details(track_id).await
}

#[cfg(test)]
pub(crate) async fn test_library() -> Database {
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    sqlx::migrate!().run(&pool).await.unwrap();
    Database {
        db: pool,
        queue: Default::default(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn song(title: &str, artist: &str) -> ExtractedTrack {
        ExtractedTrack {
            file_path: format!("/music/{title}.mp3"),
            title: title.into(),
            artist: artist.into(),
            album: "Album".into(),
            file_format: "mp3".into(),
            thumbnail_base64: Some(STANDARD.encode(b"cover")),
            thumbnail_mime: Some("image/png".into()),
            ..Default::default()
        }
    }

    async fn count(lib: &Database, table: &str) -> i64 {
        sqlx::query_scalar(&format!("SELECT COUNT(*) FROM {table}"))
            .fetch_one(&lib.db)
            .await
            .unwrap()
    }

    async fn titles_by(lib: &Database, artist: &str) -> Vec<String> {
        sqlx::query_scalar(
            "SELECT t.title FROM tracks t
             JOIN track_artists ta ON ta.track_id = t.id
             JOIN artists ar ON ar.id = ta.artist_id
             WHERE ar.name_key = ? ORDER BY t.title",
        )
        .bind(name_key(artist))
        .fetch_all(&lib.db)
        .await
        .unwrap()
    }

    #[tokio::test]
    async fn upload_years_are_replaced_or_removed() {
        let lib = test_library().await;
        let official = "Provided to YouTube by A Label\n\nSong · A\n\nReleased on: 1987-11-12\n\nProducer: B";
        let mut ids = Vec::new();
        let link = "https://www.youtube.com/watch?v=1";
        for (title, description, comment) in [
            ("1", official, link),
            ("2", "My video. Released on: 1999-01-01", link),
            ("3", "Provided to YouTube by A Label\n\nSong", link),
            ("4", "", "bought on CD"), // not a download, so its year is right
        ] {
            let id = lib.add_track(song(title, "A")).await.unwrap();
            for (key, value) in [("DATE", "2021"), ("DESCRIPTION", description), ("COMMENT", comment)] {
                sqlx::query("INSERT INTO track_tags (track_id, key, position, value) VALUES (?, ?, 0, ?)")
                    .bind(id).bind(key).bind(value).execute(&lib.db).await.unwrap();
            }
            ids.push(id);
        }
        for migration in [
            include_str!("../../migrations/004_release_years.sql"),
            include_str!("../../migrations/005_upload_years.sql"),
        ] {
            sqlx::raw_sql(migration).execute(&lib.db).await.unwrap();
        }

        let mut years = Vec::new();
        for id in ids {
            let year: Option<String> =
                sqlx::query_scalar("SELECT value FROM track_tags WHERE track_id = ? AND key = 'DATE'")
                    .bind(id).fetch_optional(&lib.db).await.unwrap();
            years.push(year);
        }
        assert_eq!(years, [Some("1987-11-12".to_string()), None, None, Some("2021".to_string())]);
    }

    #[tokio::test]
    async fn the_note_that_was_saved_as_a_cover_is_removed() {
        let lib = test_library().await;
        for title in ["With a cover", "Without"] {
            let mut s = song(title, "A");
            s.thumbnail_base64 = Some(STANDARD.encode(title));
            lib.add_track(s).await.unwrap();
        }
        sqlx::query("UPDATE artworks SET hash = ? WHERE data = ?")
            .bind("ab5dfdab60a6e47c4a97bcabb3f1964dd243f59f9836b5e40cbd15ab4466ed49")
            .bind(b"Without".as_slice())
            .execute(&lib.db).await.unwrap();

        let migration = include_str!("../../migrations/007_missing_covers.sql");
        sqlx::raw_sql(migration).execute(&lib.db).await.unwrap();

        let tracks = lib.get_tracks_with_names().await.unwrap();
        let has_cover = |title: &str| tracks.iter().find(|t| t.title == title).unwrap().cover.is_some();
        assert!(has_cover("With a cover"));
        assert!(!has_cover("Without"));
        assert_eq!(count(&lib, "artworks").await, 1);
    }

    #[tokio::test]
    async fn finds_songs_with_the_same_name() {
        let lib = test_library().await;
        let id = lib.add_track(song("Song", "A feat. B")).await.unwrap();
        let find = |title: &'static str, artist: &'static str| {
            let lib = &lib;
            async move { lib.find_same_song(title, artist).await.unwrap().map(|t| t.id) }
        };
        assert_eq!(find(" song ", "a FEAT. b").await, Some(id));
        assert_eq!(find("Song (Live)", "A feat. B").await, None);
        assert_eq!(find("Song", "C").await, None);
    }

    #[tokio::test]
    async fn the_release_year_can_be_edited() {
        let lib = test_library().await;
        let mut s = song("1", "A");
        s.upload_year = Some(2024);
        let id = lib.add_track(s).await.unwrap();
        let years = |d: TrackDetails| (d.release_year, d.upload_year);
        assert_eq!(years(lib.get_track_details(id).await.unwrap()), (None, Some(2024)));

        for year in [Some(1987), None] {
            let mut fields = lib.get_track_fields(id).await.unwrap();
            fields.release_year = year;
            let (_, after) = lib.update_track(id, fields).await.unwrap();
            assert_eq!((after.release_year, after.upload_year), (year, Some(2024)));
            assert_eq!(years(lib.get_track_details(id).await.unwrap()), (year, Some(2024)));
        }
        let mut fields = lib.get_track_fields(id).await.unwrap();
        fields.release_year = Some(87);
        assert!(lib.update_track(id, fields).await.is_err());
    }

    #[tokio::test]
    async fn upload_years_are_found_in_older_downloads() {
        use lofty::{config::WriteOptions, prelude::*, tag::*};
        let lib = test_library().await;
        let mut ids = Vec::new();
        for (name, comment) in [("download", "https://youtu.be/1"), ("cd", "from a CD")] {
            let path = crate::utils::tag_reader::tests::silent_wav(name);
            let mut tag = Tag::new(TagType::Id3v2);
            tag.insert_text(ItemKey::RecordingDate, "2024".to_string());
            tag.insert_text(ItemKey::Comment, comment.to_string());
            tag.save_to_path(&path, WriteOptions::default()).unwrap();
            let mut s = song(name, "A");
            s.file_path = path.to_string_lossy().into_owned();
            ids.push(lib.add_track(s).await.unwrap());
        }
        lib.find_upload_years().await.unwrap();
        let mut found = Vec::new();
        for id in ids {
            let fields = lib.get_track_fields(id).await.unwrap();
            found.push((fields.release_year, fields.upload_year));
            std::fs::remove_file(fields.file_path).unwrap();
        }
        assert_eq!(found, [(None, Some(2024)), (None, None)]);
    }

    #[tokio::test]
    async fn a_collaboration_belongs_to_each_artist() {
        let lib = test_library().await;
        lib.add_track(song("1", "A")).await.unwrap();
        lib.add_track(song("2", "B")).await.unwrap();
        lib.add_track(song("3", "A & B")).await.unwrap();

        assert_eq!(count(&lib, "artists").await, 2);
        assert_eq!(titles_by(&lib, "A").await, ["1", "3"]);
        assert_eq!(titles_by(&lib, "B").await, ["2", "3"]);
        // shown the way it's written on the song
        assert_eq!(lib.get_tracks_with_names().await.unwrap()[2].artist_name, "A & B");
    }

    #[tokio::test]
    async fn the_confirmed_artists_win_over_the_credit() {
        let lib = test_library().await;
        let mut s = song("1", "New One & New Two");
        s.artists = vec!["New One".into(), "New Two".into()];
        lib.add_track(s).await.unwrap();
        assert_eq!(titles_by(&lib, "new two").await, ["1"]);

        let mut s = song("2", "");
        s.artists = vec!["X".into(), "Y".into()];
        lib.add_track(s).await.unwrap();
        assert_eq!(lib.get_tracks_with_names().await.unwrap()[1].artist_name, "X, Y");
    }

    #[tokio::test]
    async fn covers_are_shared_and_readable_everywhere() {
        let lib = test_library().await;
        let a = lib.add_track(song("1", "A")).await.unwrap();
        let b = lib.add_track(song("2", "A")).await.unwrap();
        assert_eq!(count(&lib, "artworks").await, 1);

        let cover = hex::encode(Sha256::digest(b"cover"));
        let tracks = lib.get_tracks_with_names().await.unwrap();
        assert_eq!(tracks[0].cover.as_ref(), Some(&cover));
        assert_eq!(lib.get_albums().await.unwrap()[0].cover.as_ref(), Some(&cover));

        let playlist = lib.save_playlist("P".into(), None, None, vec![b, a]).await.unwrap();
        let previews = lib.get_playlists_with_previews().await.unwrap();
        assert_eq!(previews[0].covers, [cover.clone(), cover]);
        let fields = lib.get_track_fields(a).await.unwrap();
        assert_eq!(fields.thumbnail_base64, Some(STANDARD.encode(b"cover")));
        assert_eq!(fields.thumbnail_mime.as_deref(), Some("image/png"));
        lib.save_playlist("Q".into(), None, None, vec![]).await.unwrap();
        assert!(lib.get_playlists_with_previews().await.unwrap()[1].covers.is_empty());
        let songs = lib.get_playlist_tracks(playlist).await.unwrap();
        assert_eq!(songs.iter().map(|t| t.id).collect::<Vec<_>>(), [b, a]);
    }

    #[tokio::test]
    async fn saving_a_playlist_never_loses_songs() {
        let lib = test_library().await;
        let mut ids = Vec::new();
        for title in ["1", "2", "3", "4"] {
            ids.push(lib.add_track(song(title, "A")).await.unwrap());
        }
        let [a, b, c, d] = ids[..] else { unreachable!() };
        let songs = async |id| -> Vec<i64> {
            lib.get_playlist_tracks(id).await.unwrap().iter().map(|t| t.id).collect()
        };
        let id = lib.save_playlist("P".into(), None, None, vec![a, b, c]).await.unwrap();

        // fails at the second song: everything stays as it was
        let known = vec![a, b, c];
        let failed = lib.update_playlist(id, "New".into(), None, None, vec![c, 999, a], known.clone());
        assert!(failed.await.is_err());
        assert_eq!(songs(id).await, [a, b, c]);
        assert_eq!(lib.get_playlist(id).await.unwrap().name, "P");
        assert!(lib.save_playlist("Half".into(), None, None, vec![a, 999]).await.is_err());
        assert_eq!(count(&lib, "playlists WHERE is_system = 0").await, 1);

        // a download added d while b was removed
        lib.add_to_playlist(id, d, Some(3)).await.unwrap();
        lib.update_playlist(id, "P".into(), None, None, vec![c, a], known).await.unwrap();
        assert_eq!(songs(id).await, [c, a, d]);

        lib.save_playlist("Other".into(), None, None, vec![]).await.unwrap();
        let taken = lib.update_playlist(id, "other".into(), None, None, vec![], vec![]).await;
        assert_eq!(taken.unwrap_err(), "There's already a playlist with this name");
        assert_eq!(songs(id).await, [c, a, d]);
    }

    #[tokio::test]
    async fn new_playlists_get_a_free_name() {
        let lib = test_library().await;
        let create = async |name: &str| -> (i64, String) {
            let id = lib.save_playlist(name.into(), None, None, vec![]).await.unwrap();
            (id, lib.get_playlist(id).await.unwrap().name)
        };
        create("New Playlist").await;
        let (second, name) = create("New Playlist").await;
        assert_eq!(name, "New Playlist 2");
        assert_eq!(create("new playlist").await.1, "new playlist 3");
        // a number that's free again is used again
        lib.delete_playlist(second).await.unwrap();
        assert_eq!(create("New Playlist").await.1, "New Playlist 2");
    }

    #[tokio::test]
    async fn pinned_playlists_keep_the_order_they_were_pinned_in() {
        async fn pinned(lib: &Database) -> Vec<String> {
            let mut all = lib.get_playlists_with_previews().await.unwrap();
            all.retain(|p| p.pin_position.is_some());
            all.sort_by_key(|p| p.pin_position);
            all.into_iter().map(|p| p.name).collect()
        }
        let lib = test_library().await;
        let mut ids = vec![];
        for name in ["A", "B", "C"] {
            ids.push(lib.save_playlist(name.into(), None, None, vec![]).await.unwrap());
        }
        let [a, b, c] = ids[..] else { unreachable!() };
        assert!(pinned(&lib).await.is_empty()); // new playlists aren't pinned

        for id in [c, a, b] {
            lib.set_playlist_pinned(id, true).await.unwrap();
        }
        assert_eq!(pinned(&lib).await, ["C", "A", "B"]);

        // pinning again or editing changes nothing
        lib.set_playlist_pinned(c, true).await.unwrap();
        lib.update_playlist(a, "A2".into(), None, None, vec![], vec![]).await.unwrap();
        assert_eq!(pinned(&lib).await, ["C", "A2", "B"]);

        // unpinned and pinned again: goes to the end
        assert_eq!(lib.set_playlist_pinned(c, false).await.unwrap(), None);
        assert_eq!(pinned(&lib).await, ["A2", "B"]);
        lib.set_playlist_pinned(c, true).await.unwrap();
        assert_eq!(pinned(&lib).await, ["A2", "B", "C"]);

        lib.delete_playlist(b).await.unwrap();
        assert_eq!(pinned(&lib).await, ["A2", "C"]);
        assert!(lib.set_playlist_pinned(b, true).await.is_err());
    }

    #[tokio::test]
    async fn removing_the_last_song_leaves_nothing_behind() {
        let lib = test_library().await;
        let a = lib.add_track(song("1", "A")).await.unwrap();
        let b = lib.add_track(song("2", "A feat. B")).await.unwrap();
        lib.remove_track(b).await.unwrap();
        assert_eq!((count(&lib, "artists").await, count(&lib, "albums").await), (1, 1));
        lib.remove_track(a).await.unwrap();
        for table in ["artists", "albums", "artworks", "track_artists", "album_artists"] {
            assert_eq!(count(&lib, table).await, 0, "{table}");
        }
    }

    #[tokio::test]
    async fn track_details_come_from_the_song_and_its_tags() {
        use lofty::{config::WriteOptions, prelude::*, tag::*};
        let path = crate::utils::tag_reader::tests::silent_wav("track-details");
        let mut tag = Tag::new(TagType::Id3v2);
        tag.set_track(3);
        tag.set_track_total(11);
        tag.insert_text(ItemKey::RecordingDate, "2023-05-01".to_string());
        tag.save_to_path(&path, WriteOptions::default()).unwrap();

        let lib = test_library().await;
        let mut s = song("1", "A");
        s.file_path = path.to_string_lossy().into_owned();
        s.track_number = Some(3);
        s.release_year = Some(2023);
        let id = lib.add_track(s).await.unwrap();
        let details = lib.get_track_details(id).await.unwrap();
        assert!(details.album_id.is_some());
        assert_eq!(
            (details.track_number, details.track_total, details.release_year),
            (Some(3), Some(11), Some(2023))
        );
        std::fs::remove_file(path).unwrap();

        // no album, no tags
        let mut s = song("2", "A");
        s.album = String::new();
        let id = lib.add_track(s).await.unwrap();
        let none = TrackDetails { album_id: None, track_number: None, track_total: None, release_year: None, upload_year: None };
        assert_eq!(lib.get_track_details(id).await.unwrap(), none);
        assert!(lib.get_track_details(999).await.is_err());
    }

    #[tokio::test]
    async fn only_songs_of_the_album_without_a_number_get_one() {
        let lib = test_library().await;
        let on = |title: &str, album: &str, number: Option<i64>| {
            let mut s = song(title, "A");
            s.album = album.into();
            s.track_number = number;
            s
        };
        let missing = lib.add_track(on("1", "Album", None)).await.unwrap();
        let numbered = lib.add_track(on("2", "Album", Some(7))).await.unwrap();
        let elsewhere = lib.add_track(on("3", "Other", None)).await.unwrap();
        assert_eq!(lib.unnumbered_songs(" album ").await.unwrap(), [missing].into());

        let (before, after) =
            lib.number_song(missing, "ALBUM", 2, Some(10)).await.unwrap().unwrap();
        assert_eq!((before.track_number, after.track_number), (None, Some(2)));
        for id in [missing, numbered, elsewhere] {
            assert!(lib.number_song(id, "Album", 5, Some(10)).await.unwrap().is_none());
        }
        let details = lib.get_track_details(missing).await.unwrap();
        assert_eq!((details.track_number, details.track_total), (Some(2), Some(10)));
        assert_eq!(lib.get_track_details(numbered).await.unwrap().track_number, Some(7));
        assert_eq!(lib.get_track_details(elsewhere).await.unwrap().track_number, None);
    }

    #[tokio::test]
    async fn songs_added_out_of_order_end_up_in_playlist_order() {
        let lib = test_library().await;
        let mut ids = Vec::new();
        for title in ["1", "2", "3", "4"] {
            ids.push(lib.add_track(song(title, "A")).await.unwrap());
        }
        let playlist = lib.find_or_create_playlist("Mix").await.unwrap().id;
        for (track, position) in [(2, 5), (0, 0), (1, 3), (0, 9)] {
            lib.add_to_playlist(playlist, ids[track], Some(position)).await.unwrap();
        }
        // taken: goes to the end
        lib.add_to_playlist(playlist, ids[3], Some(3)).await.unwrap();

        let titles: Vec<String> =
            lib.get_playlist_tracks(playlist).await.unwrap().into_iter().map(|t| t.title).collect();
        assert_eq!(titles, ["1", "2", "3", "4"]);
        // the playlist was deleted during the downloads
        assert!(lib.add_to_playlist(99, ids[0], Some(0)).await.is_err());
    }

    #[tokio::test]
    async fn without_a_position_a_song_goes_to_the_end() {
        let lib = test_library().await;
        let mut ids = Vec::new();
        for title in ["1", "2", "3"] {
            ids.push(lib.add_track(song(title, "A")).await.unwrap());
        }
        let playlist = lib.find_or_create_playlist("Mix").await.unwrap().id;
        let other = lib.find_or_create_playlist("Other").await.unwrap().id;
        // empty, after a gap, and one that's already in it
        lib.add_to_playlist(playlist, ids[0], None).await.unwrap();
        lib.add_to_playlist(playlist, ids[1], Some(7)).await.unwrap();
        lib.add_to_playlist(playlist, ids[2], None).await.unwrap();
        lib.add_to_playlist(playlist, ids[0], None).await.unwrap();

        let titles: Vec<String> =
            lib.get_playlist_tracks(playlist).await.unwrap().into_iter().map(|t| t.title).collect();
        assert_eq!(titles, ["1", "2", "3"]);

        assert_eq!(lib.get_playlists_with_track(ids[0]).await.unwrap(), [playlist]);
        lib.add_to_playlist(other, ids[0], None).await.unwrap();
        assert_eq!(lib.get_playlists_with_track(ids[0]).await.unwrap().len(), 2);
    }

    #[tokio::test]
    async fn a_playlist_with_the_same_name_is_continued() {
        let lib = test_library().await;
        let mut ids = Vec::new();
        for title in ["1", "2", "3", "4"] {
            ids.push(lib.add_track(song(title, "A")).await.unwrap());
        }
        let first = lib.find_or_create_playlist("Mix").await.unwrap();
        assert_eq!(first.next_position, 0);
        lib.add_to_playlist(first.id, ids[0], Some(0)).await.unwrap();
        lib.add_to_playlist(first.id, ids[1], Some(1)).await.unwrap();

        // later: a new song at the start of the downloaded playlist, and one at the end
        let again = lib.find_or_create_playlist(" mix ").await.unwrap();
        assert_eq!((again.id, again.next_position), (first.id, 2));
        for (track, position) in [(3, 3), (2, 0), (0, 1), (1, 2)] {
            let position = again.next_position + position;
            lib.add_to_playlist(again.id, ids[track], Some(position)).await.unwrap();
        }
        let songs = lib.get_playlist_tracks(first.id).await.unwrap();
        let titles: Vec<&str> = songs.iter().map(|t| t.title.as_str()).collect();
        assert_eq!(titles, ["1", "2", "3", "4"], "what was there stays in its place");
        assert_eq!(lib.get_playlist(first.id).await.unwrap().name, "Mix");

        assert_ne!(lib.find_or_create_playlist("Other").await.unwrap().id, first.id);
        let unnamed = lib.find_or_create_playlist("").await.unwrap().id;
        assert_eq!(lib.get_playlist(unnamed).await.unwrap().name, "New Playlist");
    }

    #[tokio::test]
    async fn every_text_tag_of_the_file_is_kept() {
        use lofty::{config::WriteOptions, prelude::*, tag::*};
        let path = crate::utils::tag_reader::tests::silent_wav("all-tags");
        let mut tag = Tag::new(TagType::Id3v2);
        tag.set_genre("Jazz".to_string());
        tag.insert_text(ItemKey::Isrc, "X123".to_string());
        tag.save_to_path(&path, WriteOptions::default()).unwrap();

        let lib = test_library().await;
        let mut s = song("1", "A");
        s.file_path = path.to_string_lossy().into_owned();
        lib.add_track(s).await.unwrap();
        let tags: Vec<(String, String)> =
            sqlx::query_as("SELECT key, value FROM track_tags ORDER BY key")
                .fetch_all(&lib.db)
                .await
                .unwrap();
        assert!(tags.contains(&("GENRE".into(), "Jazz".into())), "{tags:?}");
        assert!(tags.contains(&("ISRC".into(), "X123".into())), "{tags:?}");
        std::fs::remove_file(path).unwrap();
    }
}
