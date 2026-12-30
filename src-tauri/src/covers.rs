use sqlx::SqlitePool;
use tauri::http::{header, Response, StatusCode};
use tauri::{Manager, Runtime, UriSchemeContext, UriSchemeResponder};

use crate::models::AppState;

// Covers are large, so songs, albums and playlists only have the hash of theirs. The window
// loads the picture itself from cover://localhost/<hash> once it's shown, see coverUrl in
// image.ts
pub const SCHEME: &str = "cover";

pub fn serve<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: tauri::http::Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let hash = request.uri().path().trim_start_matches('/').to_string();
    let db = ctx.app_handle().try_state::<AppState>().map(|state| state.db.clone());
    tauri::async_runtime::spawn(async move {
        let cover = match db {
            Some(db) => find(&db, &hash).await,
            None => Ok(None), // the library couldn't be opened
        };
        responder.respond(response(cover));
    });
}

type Cover = (String, Vec<u8>); // mime, data

async fn find(db: &SqlitePool, hash: &str) -> Result<Option<Cover>, sqlx::Error> {
    sqlx::query_as("SELECT mime, data FROM artworks WHERE hash = ?")
        .bind(hash)
        .fetch_optional(db)
        .await
}

fn response(cover: Result<Option<Cover>, sqlx::Error>) -> Response<Vec<u8>> {
    let failed = |status| {
        let mut response = Response::new(Vec::new());
        *response.status_mut() = status;
        response
    };
    match cover {
        Ok(Some((mime, data))) => Response::builder()
            .header(header::CONTENT_TYPE, mime)
            // the page may read its colours, for the visualizer
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            // another picture has another hash, so this one never changes
            .header(header::CACHE_CONTROL, "max-age=31536000, immutable")
            .body(data)
            // the mime comes from the file, so it can be anything
            .unwrap_or_else(|_| failed(StatusCode::UNSUPPORTED_MEDIA_TYPE)),
        Ok(None) => failed(StatusCode::NOT_FOUND),
        Err(e) => {
            eprintln!("could not load a cover: {e}");
            failed(StatusCode::INTERNAL_SERVER_ERROR)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_with_the_picture_or_an_error() {
        let found = response(Ok(Some(("image/png".into(), b"cover".to_vec()))));
        assert_eq!(found.status(), StatusCode::OK);
        assert_eq!(found.headers()[header::CONTENT_TYPE], "image/png");
        assert_eq!(found.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN], "*");
        assert_eq!(found.body(), b"cover");

        assert_eq!(response(Ok(None)).status(), StatusCode::NOT_FOUND);
        let odd = response(Ok(Some(("image/\npng".into(), Vec::new()))));
        assert_eq!(odd.status(), StatusCode::UNSUPPORTED_MEDIA_TYPE);
    }
}
