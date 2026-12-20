use sqlx::Row;

pub mod albums;

use crate::{
    models::{
        AppState as Database, Artist, ExtractedTrack, Playlist, PlaylistPreview, Track,
    },
    utils::current_date_as_int,
};

const UNKNOWN_ARTIST_ID: i64 = 1;
const UNKNOWN_ALBUM_ID: i64 = 1;

fn db_err(e: sqlx::Error) -> String {
    format!("Database error: {}", e)
}

#[allow(dead_code)]
impl Database {
    // artist queries
    pub async fn get_artists(&self) -> Result<Vec<Artist>, String> {
        sqlx::query_as::<_, Artist>("SELECT id, name FROM artists ORDER BY name")
            .fetch_all(&self.db)
            .await
            .map_err(|e| format!("Database error: {}", e))
    }

    pub async fn get_artist(&self, name: String) -> Result<Artist, String> {
        sqlx::query_as::<_, Artist>("SELECT id, name FROM artists WHERE name = ?")
            .bind(name)
            .fetch_one(&self.db)
            .await
            .map_err(|e| format!("Database error: {}", e))
    }

    pub async fn add_artist(&self, name: String) -> Result<i64, String> {
        let name = name.trim().to_string();

        // try to insert, ignore if exists
        sqlx::query("INSERT OR IGNORE INTO artists (name) VALUES (?)")
            .bind(&name)
            .execute(&self.db)
            .await
            .map_err(|e| format!("Database error: {}", e))?;

        // fetch id
        let (id,): (i64,) = sqlx::query_as("SELECT id FROM artists WHERE name = ?")
            .bind(&name)
            .fetch_one(&self.db)
            .await
            .map_err(|e| format!("Database error: {}", e))?;

        Ok(id)
    }

    pub async fn remove_artist(&self, id: i64) -> Result<(), String> {
        sqlx::query("DELETE FROM artists WHERE id = ?")
            .bind(id)
            .execute(&self.db)
            .await
            .map_err(|e| format!("Database error: {}", e))?;

        Ok(())
    }

    pub async fn artist_exists(&self, name: &str) -> Result<bool, String> {
        let count: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM artists WHERE name = ?")
            .bind(name.trim())
            .fetch_one(&self.db)
            .await
            .map_err(|e| format!("Database error: {}", e))?;

        Ok(count.0 > 0)
    }

    pub async fn find_or_create_artist(&self, name: &str) -> Result<i64, String> {
        let mut conn = self.db.acquire().await.map_err(db_err)?;
        albums::find_or_create_artist(&mut conn, name).await
    }

    // track queries

    // TODO: implement functions for tracks

    //
    pub async fn get_tracks(&self) -> Result<Vec<Track>, String> {
        sqlx::query_as::<_, Track>("SELECT id, file_path, title, artist_id, album_id, duration_ms, file_format, file_size, date_added, thumbnail_base64, thumbnail_mime FROM tracks ORDER BY title")
            .fetch_all(&self.db)
            .await
            .map_err(|e| format!("Database error: {}", e))
    }

    pub async fn get_tracks_with_names(&self) -> Result<Vec<Track>, String> {
        sqlx::query_as::<_, Track>(
            r#"
        SELECT 
            t.*,
            a.name          AS artist_name,
            al.title        AS album_name
        FROM tracks t
        LEFT JOIN artists   a  ON t.artist_id = a.id
        LEFT JOIN albums    al ON t.album_id  = al.id
        ORDER BY t.title COLLATE NOCASE
        "#,
        )
        .fetch_all(&self.db)
        .await
        .map_err(|e| format!("Database error: {}", e))
    }

    // opting to have struct as argument here because of the number of properties
    pub async fn add_track(&self, track: ExtractedTrack) -> Result<i64, String> {
        let file_path = track.file_path.clone();

        // check if exists
        if let Some(existing_id) = self.track_exists(&file_path).await? {
            return Ok(-existing_id); // negative value indicates dupe
        }

        // one transaction: a failed insert must not leave an empty album or artist behind
        let mut tx = self.db.begin_with("BEGIN IMMEDIATE").await.map_err(db_err)?;
        let artist_id = albums::find_or_create_artist(&mut tx, &track.artist).await?;
        let album_id = albums::album_for_track(&mut tx, &track, artist_id).await?;

        // insert
        let id = sqlx::query("INSERT INTO tracks (file_path, title,
         artist_id, album_id, duration_ms, file_format, file_size, date_added, thumbnail_base64, thumbnail_mime,
         track_number, disc_number)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id")
        .bind(&file_path)
        .bind(track.title)
        .bind(artist_id)
        .bind(album_id)
        .bind(track.duration_ms)
        .bind(track.file_format)
        .bind(track.file_size)
        .bind(track.date_added.unwrap_or_else(|| current_date_as_int()))
        .bind(track.thumbnail_base64.as_deref())
        .bind(track.thumbnail_mime.as_deref())
        .bind(track.track_number)
        .bind(track.disc_number)
        .fetch_one(&mut *tx) // Use fetch_one with RETURNING id
        .await
        .map_err(db_err)?
        .get::<i64, _>(0); // Retrieve the returned ID

        tx.commit().await.map_err(db_err)?;

        Ok(id)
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
        albums::remove_empty_albums(&mut tx).await?;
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

    // This is hella long because it fetches 4 separate thumbnails for the playlist preview, but it saves a lot of complexity on the frontend
    pub async fn get_playlists_with_previews(&self) -> Result<Vec<PlaylistPreview>, String> {
        sqlx::query_as::<_, PlaylistPreview>(
            r#"
            SELECT
                p.id,
                p.name,
                p.description,
                p.cover_path,
                (SELECT COUNT(*) FROM playlist_tracks WHERE playlist_id = p.id) AS track_count,
                (SELECT t.thumbnail_base64 FROM playlist_tracks pt JOIN tracks t ON pt.track_id = t.id
                WHERE pt.playlist_id = p.id AND t.thumbnail_base64 IS NOT NULL
                ORDER BY pt.position LIMIT 1 OFFSET 0) AS thumb1_base64,
                (SELECT t.thumbnail_mime FROM playlist_tracks pt JOIN tracks t ON pt.track_id = t.id
                WHERE pt.playlist_id = p.id AND t.thumbnail_base64 IS NOT NULL
                ORDER BY pt.position LIMIT 1 OFFSET 0) AS thumb1_mime,
                (SELECT t.thumbnail_base64 FROM playlist_tracks pt JOIN tracks t ON pt.track_id = t.id
                WHERE pt.playlist_id = p.id AND t.thumbnail_base64 IS NOT NULL
                ORDER BY pt.position LIMIT 1 OFFSET 1) AS thumb2_base64,
                (SELECT t.thumbnail_mime FROM playlist_tracks pt JOIN tracks t ON pt.track_id = t.id
                WHERE pt.playlist_id = p.id AND t.thumbnail_base64 IS NOT NULL
                ORDER BY pt.position LIMIT 1 OFFSET 1) AS thumb2_mime,
                (SELECT t.thumbnail_base64 FROM playlist_tracks pt JOIN tracks t ON pt.track_id = t.id
                WHERE pt.playlist_id = p.id AND t.thumbnail_base64 IS NOT NULL
                ORDER BY pt.position LIMIT 1 OFFSET 2) AS thumb3_base64,
                (SELECT t.thumbnail_mime FROM playlist_tracks pt JOIN tracks t ON pt.track_id = t.id
                WHERE pt.playlist_id = p.id AND t.thumbnail_base64 IS NOT NULL
                ORDER BY pt.position LIMIT 1 OFFSET 2) AS thumb3_mime,
                (SELECT t.thumbnail_base64 FROM playlist_tracks pt JOIN tracks t ON pt.track_id = t.id
                WHERE pt.playlist_id = p.id AND t.thumbnail_base64 IS NOT NULL
                ORDER BY pt.position LIMIT 1 OFFSET 3) AS thumb4_base64,
                (SELECT t.thumbnail_mime FROM playlist_tracks pt JOIN tracks t ON pt.track_id = t.id
                WHERE pt.playlist_id = p.id AND t.thumbnail_base64 IS NOT NULL
                ORDER BY pt.position LIMIT 1 OFFSET 3) AS thumb4_mime
            FROM playlists p
            WHERE p.is_system = 0
            ORDER BY p.name COLLATE NOCASE
            "#,
        )
        .fetch_all(&self.db)
        .await
        .map_err(|e| format!("Database error: {}", e))
    }

    pub async fn save_playlist(
        &self,
        name: String,
        description: Option<String>,
        cover_path: Option<String>,
        track_ids: Vec<i64>,
    ) -> Result<i64, String> {
        let playlist_id = sqlx::query_scalar!(
            "INSERT INTO playlists (name, description, cover_path) VALUES (?, ?, ?) RETURNING id",
            name,
            description,
            cover_path
        )
        .fetch_one(&self.db)
        .await
        .map_err(|e| format!("Failed to create playlist: {}", e))?;

        for (position, track_id) in track_ids.iter().enumerate() {
            let pos = position as i64;
            sqlx::query!(
                "INSERT INTO playlist_tracks (playlist_id, track_id, position) VALUES (?, ?, ?)",
                playlist_id,
                track_id,
                pos
            )
            .execute(&self.db)
            .await
            .map_err(|e| format!("Failed to insert playlist track at position {}: {}", pos, e))?;
        }

        Ok(playlist_id)
    }

    // Returns tracks in position order, with artist/album names joined in
    // (same shape as get_tracks_with_names so the frontend can reuse the same type)
    pub async fn get_playlist_tracks(&self, playlist_id: i64) -> Result<Vec<Track>, String> {
        sqlx::query_as::<_, Track>(
            r#"
            SELECT
                t.*,
                a.name   AS artist_name,
                al.title AS album_name
            FROM playlist_tracks pt
            JOIN   tracks  t  ON pt.track_id  = t.id
            LEFT JOIN artists  a  ON t.artist_id  = a.id
            LEFT JOIN albums   al ON t.album_id   = al.id
            WHERE pt.playlist_id = ?
            ORDER BY pt.position
            "#,
        )
        .bind(playlist_id)
        .fetch_all(&self.db)
        .await
        .map_err(|e| format!("Database error: {}", e))
    }

    // Delete + re-insert is the cleanest way to handle reordering without
    // fighting the UNIQUE(playlist_id, position) constraint
    pub async fn update_playlist(
        &self,
        id: i64,
        name: String,
        description: Option<String>,
        cover_path: Option<String>,
        track_ids: Vec<i64>,
    ) -> Result<(), String> {
        sqlx::query!(
            "UPDATE playlists
            SET name = ?, description = ?, cover_path = ?, updated_at = unixepoch()
            WHERE id = ?",
            name,
            description,
            cover_path,
            id
        )
        .execute(&self.db)
        .await
        .map_err(|e| format!("Failed to update playlist: {}", e))?;

        sqlx::query!("DELETE FROM playlist_tracks WHERE playlist_id = ?", id)
            .execute(&self.db)
            .await
            .map_err(|e| format!("Failed to clear old tracks: {}", e))?;

        for (position, track_id) in track_ids.iter().enumerate() {
            let pos = position as i64;
            sqlx::query!(
                "INSERT INTO playlist_tracks (playlist_id, track_id, position) VALUES (?, ?, ?)",
                id,
                track_id,
                pos
            )
            .execute(&self.db)
            .await
            .map_err(|e| format!("Failed to insert track at position {}: {}", pos, e))?;
        }

        Ok(())
    }

    pub async fn delete_playlist(&self, id: i64) -> Result<(), String> {
        // ON DELETE CASCADE handles playlist_tracks automatically
        sqlx::query!("DELETE FROM playlists WHERE id = ?", id)
            .execute(&self.db)
            .await
            .map_err(|e| format!("Failed to delete playlist: {}", e))?;

        Ok(())
    }

    // maintenance functions

    // pub async fn sync_database();
}

// Tauri Commands
#[allow(dead_code)]
#[tauri::command]
pub async fn get_artists(state: tauri::State<'_, Database>) -> Result<Vec<Artist>, String> {
    state.get_artists().await
}

#[allow(dead_code)]
#[tauri::command]
pub async fn get_artist(state: tauri::State<'_, Database>, name: String) -> Result<Artist, String> {
    state.get_artist(name).await
}

#[allow(dead_code)]
#[tauri::command]
pub async fn add_artist(state: tauri::State<'_, Database>, name: String) -> Result<i64, String> {
    state.add_artist(name).await
}

#[allow(dead_code)]
#[tauri::command]
pub async fn remove_artist(state: tauri::State<'_, Database>, id: i64) -> Result<(), String> {
    state.remove_artist(id).await
}

#[allow(dead_code)]
#[tauri::command]
pub async fn artist_exists(
    state: tauri::State<'_, Database>,
    name: String,
) -> Result<bool, String> {
    state.artist_exists(&name).await
}

#[allow(dead_code)]
#[tauri::command]
pub async fn find_or_create_artist(
    state: tauri::State<'_, Database>,
    name: &str,
) -> Result<i64, String> {
    state.find_or_create_artist(name).await
}

#[allow(dead_code)]
#[tauri::command]
pub async fn get_tracks(state: tauri::State<'_, Database>) -> Result<Vec<Track>, String> {
    state.get_tracks().await
}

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
) -> Result<(), String> {
    state
        .update_playlist(id, name, description, cover_path, track_ids)
        .await
}

#[allow(dead_code)]
#[tauri::command]
pub async fn delete_playlist(state: tauri::State<'_, Database>, id: i64) -> Result<(), String> {
    state.delete_playlist(id).await
}

#[allow(dead_code)]
#[tauri::command]
pub async fn remove_track(state: tauri::State<'_, Database>, track_id: i64) -> Result<bool, String> {
    state.remove_track(track_id).await
}
