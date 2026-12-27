// Opens the library when the app starts

use sqlx::migrate::MigrateError;
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
use sqlx::SqlitePool;
use std::path::{Path, PathBuf};

use crate::utils::download_track::unique_path;

pub struct Library {
    pub db: SqlitePool,
    // an older library this version can't read. It's kept there, and `db` is a new one
    pub set_aside: Option<PathBuf>,
}

async fn connect(path: &Path) -> Result<SqlitePool, String> {
    let options = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal);
    SqlitePoolOptions::new()
        .max_connections(10)
        .connect_with(options)
        .await
        .map_err(|e| e.to_string())
}

// SQLite can have two more files next to the database
fn set_aside(path: &Path) -> Result<PathBuf, String> {
    let backup = unique_path(path.parent().unwrap_or(Path::new("")), "tamaureus-old", "db");
    for suffix in ["-wal", "-shm", ""] {
        let with_suffix = |path: &Path| {
            let mut name = path.as_os_str().to_owned();
            name.push(suffix);
            PathBuf::from(name)
        };
        let from = with_suffix(path);
        if from.exists() {
            std::fs::rename(&from, with_suffix(&backup)).map_err(|e| e.to_string())?;
        }
    }
    Ok(backup)
}

pub async fn open_library(path: &Path) -> Result<Library, String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }

    let db = connect(path).await?;
    match sqlx::migrate!().run(&db).await {
        Ok(()) => return Ok(Library { db, set_aside: None }),
        // from before the tables were redone
        Err(MigrateError::VersionMismatch(_)) => {}
        Err(MigrateError::VersionMissing(_)) => {
            return Err("It was made by a newer version of Tamaureus. Please update the app.".into())
        }
        Err(e) => return Err(e.to_string()),
    }

    db.close().await;
    let backup = set_aside(path)?;
    let db = connect(path).await?;
    sqlx::migrate!().run(&db).await.map_err(|e| e.to_string())?;
    Ok(Library { db, set_aside: Some(backup) })
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn playlists(db: &SqlitePool) -> i64 {
        sqlx::query_scalar("SELECT COUNT(*) FROM playlists").fetch_one(db).await.unwrap()
    }

    #[tokio::test]
    async fn an_unreadable_library_is_never_lost() {
        let dir = std::env::temp_dir().join(format!("tamaureus-open-{}", std::process::id()));
        let path = dir.join("tamaureus.db");

        let library = open_library(&path).await.unwrap(); // also makes the folder
        assert!(library.set_aside.is_none());
        sqlx::query("INSERT INTO playlists (name) VALUES ('Mine')").execute(&library.db).await.unwrap();
        library.db.close().await;

        // one that's fine stays as it is
        let library = open_library(&path).await.unwrap();
        assert!(library.set_aside.is_none());
        assert_eq!(playlists(&library.db).await, 1);

        // an old one
        sqlx::query("UPDATE _sqlx_migrations SET checksum = x'00' WHERE version = 1")
            .execute(&library.db).await.unwrap();
        library.db.close().await;
        let library = open_library(&path).await.unwrap();
        let backup = library.set_aside.unwrap();
        assert_eq!(backup, dir.join("tamaureus-old.db"));
        assert_eq!(playlists(&library.db).await, 0);
        let old = connect(&backup).await.unwrap();
        assert_eq!(playlists(&old).await, 1);
        old.close().await;

        // a newer one isn't touched
        sqlx::query(
            "INSERT INTO _sqlx_migrations (version, description, success, checksum, execution_time)
             VALUES (999, 'later', 1, x'00', 0)",
        )
        .execute(&library.db).await.unwrap();
        library.db.close().await;
        assert!(open_library(&path).await.err().unwrap().contains("newer version"));
        assert!(!dir.join("tamaureus-old (2).db").exists());

        // neither is a broken one
        let broken = dir.join("broken.db");
        std::fs::write(&broken, "not a database, but long enough to look at".repeat(50)).unwrap();
        assert!(open_library(&broken).await.is_err());
        assert!(broken.exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
