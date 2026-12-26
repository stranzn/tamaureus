// Artists: working out who a credit like "A feat. B" refers to, and storing them.

use std::collections::HashSet;

use sqlx::SqliteConnection;

use crate::models::{AppState as Database, Artist, ArtistCredit};

use super::{db_err, name_key};

pub(super) const VARIOUS_ARTISTS: &str = "Various Artists";

// drops blanks, placeholders and repeats, keeps the order
pub(super) fn clean_names<S: AsRef<str>>(names: impl IntoIterator<Item = S>) -> Vec<String> {
    let mut seen = HashSet::new();
    names
        .into_iter()
        .map(|n| n.as_ref().trim().to_string())
        .filter(|n| {
            let key = name_key(n);
            !key.is_empty() && key != "unknown artist" && seen.insert(key)
        })
        .collect()
}

// "A feat. B", "A (ft. B)" and "A; B" never occur inside a single artist's name
fn split_certain(credit: &str) -> Vec<String> {
    let mut pieces = Vec::new();
    for section in credit.split([';', '\0']) {
        let mut piece: Vec<&str> = Vec::new();
        let mut bracketed = false;
        for word in section.split_whitespace() {
            let opened = word.starts_with(['(', '[']);
            let bare = word.trim_start_matches(['(', '[']).trim_end_matches('.').to_lowercase();
            if !piece.is_empty() && ["feat", "ft", "featuring"].contains(&bare.as_str()) {
                pieces.push((std::mem::take(&mut piece).join(" "), bracketed));
                bracketed = opened;
            } else {
                piece.push(word);
            }
        }
        pieces.push((piece.join(" "), bracketed));
    }
    pieces
        .into_iter()
        .map(|(name, bracketed)| {
            let name = if bracketed { name.trim_end_matches([')', ']']) } else { &name };
            name.to_string()
        })
        .collect()
}

// Cuts at ",", "&", "x"... which may separate artists or be part of a name.
// Each name comes with the separator that follows it
fn split_possible(credit: &str) -> Vec<(String, String)> {
    const WORDS: [&str; 9] = ["&", "+", "/", "x", "×", "vs", "vs.", "and", "with"];
    let words: Vec<&str> = credit.split_whitespace().collect();
    let mut names = Vec::new();
    let mut name: Vec<&str> = Vec::new();

    for (i, word) in words.iter().enumerate() {
        let is_last = i + 1 == words.len();
        if !name.is_empty() && !is_last && WORDS.contains(&word.to_lowercase().as_str()) {
            names.push((std::mem::take(&mut name).join(" "), format!(" {word} ")));
        } else if let (false, Some(start)) = (is_last, word.strip_suffix([',', '、'])) {
            name.push(start);
            names.push((std::mem::take(&mut name).join(" "), word[start.len()..].to_string() + " "));
        } else {
            name.push(word);
        }
    }
    names.push((name.join(" "), String::new()));
    names.retain(|(n, _)| !n.is_empty());
    names
}

// Who is meant by `credit`. `listed` are the names if the source already had them apart.
//
// Uncertain separators only split when every name is an artist in the library (`known`
// holds their keys), so "Simon & Garfunkel" survives. Otherwise the credit stays one
// artist with the possible names in `parts`, for the user to decide.
pub(super) fn split_credit(
    credit: &str,
    listed: &[String],
    known: &HashSet<String>,
) -> Vec<ArtistCredit> {
    let single = |name: String| ArtistCredit { name, parts: Vec::new() };

    let listed = clean_names(listed);
    if listed.len() > 1 {
        return listed.into_iter().map(single).collect();
    }
    // sources often "list" the whole credit as one name, so a single entry proves nothing
    let credit = match listed.first() {
        Some(name) if credit.trim().is_empty() => name.as_str(),
        _ => credit,
    };

    let mut result: Vec<ArtistCredit> = Vec::new();
    for piece in clean_names(split_certain(credit)) {
        let names = split_possible(&piece);

        // the longest known names first: "Tyler, The Creator & X" is two artists, not three
        let mut groups = Vec::new();
        let mut all_known = true;
        let mut i = 0;
        while i < names.len() {
            let join = |end: usize| {
                let mut joined: String =
                    names[i..end - 1].iter().map(|(n, sep)| format!("{n}{sep}")).collect();
                joined.push_str(&names[end - 1].0);
                joined
            };
            let found = (i + 1..=names.len()).rev().find(|end| known.contains(&name_key(&join(*end))));
            all_known &= found.is_some();
            let end = found.unwrap_or(i + 1);
            groups.push(join(end));
            i = end;
        }

        let whole_is_known = all_known && groups.len() == 1;
        let parts = if whole_is_known {
            clean_names(names.iter().map(|(n, _)| n))
        } else {
            clean_names(groups)
        };

        if parts.len() == 1 && !whole_is_known {
            result.extend(parts.into_iter().map(single)); // "A, A"
        } else if all_known && !whole_is_known {
            result.extend(parts.into_iter().map(single));
        } else {
            let parts = if parts.len() > 1 { parts } else { Vec::new() };
            result.push(ArtistCredit { name: piece, parts });
        }
    }

    let mut seen = HashSet::new();
    result.retain(|a| seen.insert(name_key(&a.name)));
    result
}

pub(super) async fn known_artists(conn: &mut SqliteConnection) -> Result<HashSet<String>, String> {
    let keys: Vec<String> = sqlx::query_scalar("SELECT name_key FROM artists")
        .fetch_all(conn)
        .await
        .map_err(db_err)?;
    Ok(keys.into_iter().collect())
}

// main artist first
pub(super) async fn artists_of_track(
    conn: &mut SqliteConnection,
    track_id: i64,
) -> Result<Vec<String>, String> {
    sqlx::query_scalar(
        "SELECT ar.name FROM track_artists ta JOIN artists ar ON ar.id = ta.artist_id
         WHERE ta.track_id = ? AND ta.role = 'performer' ORDER BY ta.position",
    )
    .bind(track_id)
    .fetch_all(conn)
    .await
    .map_err(db_err)
}

pub(super) async fn find_or_create_artist(
    conn: &mut SqliteConnection,
    name: &str,
) -> Result<i64, String> {
    // the no-op update makes RETURNING work for an existing artist; its spelling is kept
    sqlx::query_scalar(
        "INSERT INTO artists (name, name_key) VALUES (?, ?)
         ON CONFLICT (name_key) DO UPDATE SET name = name RETURNING id",
    )
    .bind(name.trim())
    .bind(name_key(name))
    .fetch_one(conn)
    .await
    .map_err(db_err)
}

impl Database {
    pub async fn get_artists(&self) -> Result<Vec<Artist>, String> {
        sqlx::query_as("SELECT id, name FROM artists ORDER BY name_key")
            .fetch_all(&self.db)
            .await
            .map_err(db_err)
    }
}

#[tauri::command]
pub async fn get_artists(state: tauri::State<'_, Database>) -> Result<Vec<Artist>, String> {
    state.get_artists().await
}

#[tauri::command]
pub async fn split_artist_credit(
    state: tauri::State<'_, Database>,
    credit: String,
    listed: Vec<String>,
) -> Result<Vec<ArtistCredit>, String> {
    let mut conn = state.db.acquire().await.map_err(db_err)?;
    let known = known_artists(&mut conn).await?;
    Ok(split_credit(&credit, &listed, &known))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn split(credit: &str, known: &[&str]) -> Vec<(String, Vec<String>)> {
        let known = known.iter().map(|n| name_key(n)).collect();
        split_credit(credit, &[], &known).into_iter().map(|a| (a.name, a.parts)).collect()
    }

    fn one(name: &str, parts: &[&str]) -> (String, Vec<String>) {
        (name.into(), parts.iter().map(|p| p.to_string()).collect())
    }

    #[test]
    fn certain_separators_always_split() {
        let ab = vec![one("A", &[]), one("B", &[])];
        for credit in ["A feat. B", "A ft B", "A (feat. B)", "A [Ft. B]", "A featuring B", "A; B", "A;B"] {
            assert_eq!(split(credit, &[]), ab, "{credit}");
        }
        // only as a word of its own
        assert_eq!(split("Daft Punk", &[]), vec![one("Daft Punk", &[])]);
        assert_eq!(split("Feature (UK)", &[]), vec![one("Feature (UK)", &[])]);
    }

    #[test]
    fn uncertain_separators_split_only_known_artists() {
        let ab = vec![one("A", &[]), one("B", &[])];
        for credit in ["A & B", "A, B", "A x B", "A and B", "A vs. B", "A / B", "A、 B"] {
            assert_eq!(split(credit, &["a", "b"]), ab, "{credit}");
            assert_eq!(split(credit, &["a"]), vec![one(credit, &["A", "B"])], "{credit}");
        }
        assert_eq!(
            split("Simon & Garfunkel", &[]),
            vec![one("Simon & Garfunkel", &["Simon", "Garfunkel"])]
        );
        assert_eq!(split("X Ambassadors", &[]), vec![one("X Ambassadors", &[])]);
        assert_eq!(split("AC/DC", &[]), vec![one("AC/DC", &[])]);
    }

    #[test]
    fn known_names_with_separators_stay_whole() {
        let known = ["Tyler, The Creator", "Kali Uchis"];
        assert_eq!(
            split("Tyler, The Creator & Kali Uchis", &known),
            vec![one("Tyler, The Creator", &[]), one("Kali Uchis", &[])]
        );
        assert_eq!(
            split("Tyler, The Creator", &known),
            vec![one("Tyler, The Creator", &["Tyler", "The Creator"])]
        );
        assert_eq!(
            split("Tyler, The Creator & New", &known),
            vec![one("Tyler, The Creator & New", &["Tyler, The Creator", "New"])]
        );
    }

    #[test]
    fn repeats_and_placeholders_are_dropped() {
        assert_eq!(split("A, B, B, A", &[]), vec![one("A, B, B, A", &["A", "B"])]);
        assert_eq!(split("A, a", &[]), vec![one("A", &[])]);
        assert!(split("Unknown Artist", &[]).is_empty());
        assert!(split("  ", &[]).is_empty());
    }

    #[test]
    fn a_real_list_is_trusted() {
        let listed = ["Simon & Garfunkel".to_string(), "B".into(), "b".into()];
        let names: Vec<String> = split_credit("whatever", &listed, &HashSet::new())
            .into_iter()
            .map(|a| a.name)
            .collect();
        assert_eq!(names, ["Simon & Garfunkel", "B"]);
        // one entry is just the credit again
        assert_eq!(split_credit("", &["A feat. B".to_string()], &HashSet::new()).len(), 2);
    }
}
