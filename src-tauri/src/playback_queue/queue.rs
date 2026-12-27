// The play queue.
//
// Model (the same one most offline players use — MPD, foobar2000, MusicBee, Rhythmbox):
//   * `items` is the list in PLAY ORDER: index 0 plays first.
//   * `current` points at the entry that is playing / loaded.
//   * everything before `current` is history, everything after it is "up next".
//   * playing something from a list (library, playlist) replaces the queue with that list,
//     starting at the clicked song; "play next" / "add to queue" insert into it.
//   * shuffle reorders only what's up next and remembers the original order, so turning it
//     off puts the remaining songs back in their real order. Starting over with repeat on
//     shuffles all of it again.
//
// All logic below is synchronous and operates on memory only (so it's unit tested);
// `save_all` / `save_state` persist it. Commands mutate a clone and only swap it in after
// the database write succeeded, so memory and the database never disagree.

use crate::models::{QueueItemWithTrack, QueueResponse};
use sqlx::{QueryBuilder, Row, Sqlite, SqlitePool};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum RepeatMode {
    #[default]
    None,
    One,
    All,
}

impl RepeatMode {
    pub fn as_str(self) -> &'static str {
        match self {
            RepeatMode::None => "none",
            RepeatMode::One => "one",
            RepeatMode::All => "all",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "none" => Some(RepeatMode::None),
            "one" => Some(RepeatMode::One),
            "all" => Some(RepeatMode::All),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct QueueEntry {
    // stable id of this queue slot (the same song can be queued twice)
    pub id: i64,
    pub track_id: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Direction {
    Next,
    Previous,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Advance {
    // `current` now points at the song to play (may be the same one, e.g. repeat-one)
    Play,
    // ran off the end of the queue with repeat off; `current` stays on the last song
    Ended,
}

#[derive(Debug, Clone)]
pub struct AppQueue {
    items: Vec<QueueEntry>,
    // entry ids in un-shuffled order; equals the order of `items` while shuffle is off
    original: Vec<i64>,
    current: Option<usize>,
    pub repeat_mode: RepeatMode,
    pub shuffle_enabled: bool,
    next_id: i64,
    rng: u64,
}

impl Default for AppQueue {
    fn default() -> Self {
        let seed = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos() as u64)
            .unwrap_or(0x9E37_79B9_7F4A_7C15);
        Self {
            items: Vec::new(),
            original: Vec::new(),
            current: None,
            repeat_mode: RepeatMode::None,
            shuffle_enabled: false,
            next_id: 1,
            rng: seed | 1, // xorshift must not start at 0
        }
    }
}

impl AppQueue {
    // ---- read ----

    // whether it has other songs than `other`, or in another order
    pub fn differs_from(&self, other: &Self) -> bool {
        self.items != other.items || self.original != other.original
    }

    #[cfg(test)]
    pub fn items(&self) -> &[QueueEntry] {
        &self.items
    }

    #[cfg(test)]
    pub fn current(&self) -> Option<usize> {
        self.current
    }

    pub fn current_entry(&self) -> Option<QueueEntry> {
        self.current.and_then(|c| self.items.get(c).copied())
    }

    fn index_of(&self, entry_id: i64) -> Option<usize> {
        self.items.iter().position(|e| e.id == entry_id)
    }

    // ---- internal helpers ----

    fn allocate(&mut self, track_ids: &[i64]) -> Vec<QueueEntry> {
        track_ids
            .iter()
            .map(|&track_id| {
                let id = self.next_id;
                self.next_id += 1;
                QueueEntry { id, track_id }
            })
            .collect()
    }

    fn sync_original(&mut self) {
        if !self.shuffle_enabled {
            self.original = self.items.iter().map(|e| e.id).collect();
        }
    }

    // re-point `current` at the entry with this id after a reorder
    fn follow(&mut self, entry_id: Option<i64>) {
        self.current = entry_id.and_then(|id| self.index_of(id));
    }

    fn next_random(&mut self) -> u64 {
        // xorshift64: plenty for shuffling a playlist
        let mut x = self.rng;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.rng = x;
        x
    }

    // fisher-yates over items[start..]
    fn shuffle_from(&mut self, start: usize) {
        let len = self.items.len();
        if start >= len {
            return;
        }
        for i in (start + 1..len).rev() {
            let j = start + (self.next_random() % (i - start + 1) as u64) as usize;
            self.items.swap(i, j);
        }
    }

    // ---- mutations ----

    // play a list (library view, playlist, album...) starting at `start`
    pub fn replace(&mut self, track_ids: &[i64], start: usize, shuffle: Option<bool>) {
        if let Some(on) = shuffle {
            self.shuffle_enabled = on;
        }

        self.items = self.allocate(track_ids);
        self.original = self.items.iter().map(|e| e.id).collect();

        if self.items.is_empty() {
            self.current = None;
            return;
        }

        let start = start.min(self.items.len() - 1);
        if self.shuffle_enabled {
            // the chosen song plays first, every other song of the list follows in random order
            let chosen = self.items.remove(start);
            self.items.insert(0, chosen);
            self.shuffle_from(1);
            self.current = Some(0);
        } else {
            self.current = Some(start);
        }
    }

    // insert right after the current song
    pub fn play_next(&mut self, track_ids: &[i64]) {
        if track_ids.is_empty() {
            return;
        }
        let entries = self.allocate(track_ids);
        let ids: Vec<i64> = entries.iter().map(|e| e.id).collect();
        let at = self.current.map(|c| c + 1).unwrap_or(self.items.len());
        self.items.splice(at..at, entries);

        if self.shuffle_enabled {
            // in the un-shuffled order they also belong right after the current song
            let original_at = self
                .current_entry()
                .and_then(|cur| self.original.iter().position(|&id| id == cur.id))
                .map(|p| p + 1)
                .unwrap_or(self.original.len());
            self.original.splice(original_at..original_at, ids);
        } else {
            self.sync_original();
        }

        if self.current.is_none() {
            self.current = Some(at);
        }
    }

    // append to the end
    pub fn add(&mut self, track_ids: &[i64]) {
        if track_ids.is_empty() {
            return;
        }
        let first_new = self.items.len();
        let entries = self.allocate(track_ids);
        self.original.extend(entries.iter().map(|e| e.id));
        self.items.extend(entries);

        if self.current.is_none() {
            self.current = Some(first_new);
        }
    }

    pub fn remove(&mut self, entry_id: i64) -> Result<(), String> {
        let index = self
            .index_of(entry_id)
            .ok_or_else(|| "that song is no longer in the queue".to_string())?;
        if Some(index) == self.current {
            return Err("can't remove the song that's currently playing".to_string());
        }

        self.items.remove(index);
        self.original.retain(|&id| id != entry_id);
        if let Some(c) = self.current {
            if index < c {
                self.current = Some(c - 1);
            }
        }
        Ok(())
    }

    // a track was deleted from the library: drop every entry of it.
    // returns true when the current song was one of them (the caller must load the new one)
    pub fn remove_track(&mut self, track_id: i64) -> bool {
        let before = self.current_entry();
        let old_current = self.current;
        let old_items = std::mem::take(&mut self.items);

        // where to go if the current song disappears: the next surviving song, else the
        // closest surviving one before it
        let replacement = old_current.and_then(|c| {
            old_items[c + 1..]
                .iter()
                .find(|e| e.track_id != track_id)
                .or_else(|| old_items[..c].iter().rev().find(|e| e.track_id != track_id))
                .map(|e| e.id)
        });

        self.items = old_items
            .into_iter()
            .filter(|e| e.track_id != track_id)
            .collect();
        let alive: std::collections::HashSet<i64> = self.items.iter().map(|e| e.id).collect();
        self.original.retain(|id| alive.contains(id));

        match before {
            Some(entry) if entry.track_id != track_id => {
                self.follow(Some(entry.id));
                false
            }
            Some(_) => {
                self.follow(replacement);
                true
            }
            None => {
                self.current = None;
                false
            }
        }
    }

    // drag & drop: put the entry at `to` (an index in the current list)
    pub fn move_entry(&mut self, entry_id: i64, to: usize) -> Result<(), String> {
        let from = self
            .index_of(entry_id)
            .ok_or_else(|| "that song is no longer in the queue".to_string())?;
        let playing = self.current_entry().map(|e| e.id);

        let entry = self.items.remove(from);
        let to = to.min(self.items.len());
        self.items.insert(to, entry);

        self.follow(playing);
        self.sync_original();
        Ok(())
    }

    pub fn jump(&mut self, index: usize) -> Result<(), String> {
        if index >= self.items.len() {
            return Err(format!(
                "position {index} is out of range (queue has {} songs)",
                self.items.len()
            ));
        }
        self.current = Some(index);
        Ok(())
    }

    // `auto` = the song finished by itself (only then does repeat-one replay it; pressing
    // "next" always moves on)
    pub fn advance(&mut self, direction: Direction, auto: bool) -> Advance {
        let Some(c) = self.current else {
            return Advance::Ended;
        };
        let len = self.items.len();
        let last = self.items[c];

        match direction {
            Direction::Next => {
                if auto && self.repeat_mode == RepeatMode::One {
                    Advance::Play
                } else if c + 1 < len {
                    self.current = Some(c + 1);
                    Advance::Play
                } else if self.repeat_mode != RepeatMode::None {
                    // repeat-all, or "next" pressed while on repeat-one: wrap around
                    if self.shuffle_enabled {
                        self.shuffle_from(0);
                        // not the song that just played again
                        if self.items[0] == last && len > 1 {
                            self.items.swap(0, len - 1);
                        }
                    }
                    self.current = Some(0);
                    Advance::Play
                } else {
                    Advance::Ended
                }
            }
            Direction::Previous => {
                self.current = Some(if c > 0 {
                    c - 1
                } else if self.repeat_mode == RepeatMode::All {
                    len - 1
                } else {
                    0
                });
                Advance::Play
            }
        }
    }

    pub fn set_shuffle(&mut self, on: bool) {
        if on == self.shuffle_enabled {
            return;
        }
        let playing = self.current_entry().map(|e| e.id);

        if on {
            self.sync_original();
            self.shuffle_enabled = true;
            // history stays as it was; only what's still to come is shuffled
            let start = self.current.map(|c| c + 1).unwrap_or(0);
            self.shuffle_from(start);
        } else {
            self.shuffle_enabled = false;
            let by_id: HashMap<i64, QueueEntry> = self.items.iter().map(|e| (e.id, *e)).collect();
            self.items = self
                .original
                .iter()
                .filter_map(|id| by_id.get(id).copied())
                .collect();
            self.follow(playing);
        }
    }

    // empties the queue but keeps the song that's playing
    pub fn clear(&mut self) {
        match self.current_entry() {
            Some(entry) => {
                self.items = vec![entry];
                self.original = vec![entry.id];
                self.current = Some(0);
            }
            None => {
                self.items.clear();
                self.original.clear();
                self.current = None;
            }
        }
    }

    // ---- persistence ----

    pub async fn load(db: &SqlitePool) -> Result<Self, String> {
        let rows = sqlx::query(
            "SELECT id, track_id, sort_key FROM queue_items ORDER BY position ASC",
        )
        .fetch_all(db)
        .await
        .map_err(|e| e.to_string())?;

        let items: Vec<QueueEntry> = rows
            .iter()
            .map(|r| QueueEntry {
                id: r.get("id"),
                track_id: r.get("track_id"),
            })
            .collect();

        let mut by_sort_key: Vec<(i64, usize, i64)> = rows
            .iter()
            .enumerate()
            .map(|(i, r)| (r.get::<i64, _>("sort_key"), i, r.get::<i64, _>("id")))
            .collect();
        by_sort_key.sort();
        let original = by_sort_key.into_iter().map(|(_, _, id)| id).collect();

        let state = sqlx::query(
            "SELECT current_position, repeat_mode, shuffle_enabled FROM queue_state WHERE id = 1",
        )
        .fetch_optional(db)
        .await
        .map_err(|e| e.to_string())?;

        let (current_position, repeat_mode, shuffle_enabled) = match state {
            Some(row) => (
                row.get::<i64, _>("current_position"),
                RepeatMode::parse(&row.get::<String, _>("repeat_mode")).unwrap_or_default(),
                row.get::<bool, _>("shuffle_enabled"),
            ),
            None => (0, RepeatMode::None, false),
        };

        let current = if items.is_empty() || current_position < 0 {
            None
        } else {
            Some((current_position as usize).min(items.len() - 1))
        };
        let next_id = items.iter().map(|e| e.id).max().unwrap_or(0) + 1;

        Ok(Self {
            items,
            original,
            current,
            repeat_mode,
            shuffle_enabled,
            next_id,
            ..Default::default()
        })
    }

    // current song / repeat / shuffle flag only — cheap, used when skipping songs
    pub async fn save_state(&self, db: &SqlitePool) -> Result<(), String> {
        let mut conn = db.acquire().await.map_err(|e| e.to_string())?;
        self.write_state(&mut conn).await
    }

    async fn write_state(&self, conn: &mut sqlx::SqliteConnection) -> Result<(), String> {
        let position = self.current.map(|c| c as i64).unwrap_or(-1);
        sqlx::query(
            "INSERT INTO queue_state (id, current_position, repeat_mode, shuffle_enabled, last_updated)
             VALUES (1, ?, ?, ?, unixepoch())
             ON CONFLICT(id) DO UPDATE SET
                current_position = excluded.current_position,
                repeat_mode = excluded.repeat_mode,
                shuffle_enabled = excluded.shuffle_enabled,
                last_updated = excluded.last_updated",
        )
        .bind(position)
        .bind(self.repeat_mode.as_str())
        .bind(self.shuffle_enabled)
        .execute(&mut *conn)
        .await
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    // rewrites the whole queue in one transaction. positions are always 0..n, so there is
    // no shifting of a UNIQUE column (which SQLite can't do row-by-row without conflicts)
    pub async fn save_all(&self, db: &SqlitePool) -> Result<(), String> {
        let mut tx = db.begin().await.map_err(|e| e.to_string())?;

        sqlx::query("DELETE FROM queue_items")
            .execute(&mut *tx)
            .await
            .map_err(|e| e.to_string())?;

        let sort_key: HashMap<i64, i64> = self
            .original
            .iter()
            .enumerate()
            .map(|(i, id)| (*id, i as i64))
            .collect();

        // 4 binds per row; stay far below SQLite's variable limit
        for (chunk_index, chunk) in self.items.chunks(500).enumerate() {
            let mut builder: QueryBuilder<Sqlite> =
                QueryBuilder::new("INSERT INTO queue_items (id, track_id, position, sort_key) ");
            builder.push_values(chunk.iter().enumerate(), |mut row, (i, entry)| {
                let position = (chunk_index * 500 + i) as i64;
                row.push_bind(entry.id)
                    .push_bind(entry.track_id)
                    .push_bind(position)
                    .push_bind(sort_key.get(&entry.id).copied().unwrap_or(position));
            });
            builder
                .build()
                .execute(&mut *tx)
                .await
                .map_err(|e| format!("could not save the queue: {e}"))?;
        }

        self.write_state(&mut tx).await?;
        tx.commit().await.map_err(|e| e.to_string())
    }

    // `with_items`: include the full song list (only needed when it changed)
    pub async fn response(&self, db: &SqlitePool, with_items: bool) -> Result<QueueResponse, String> {
        let items = if with_items {
            Some(
                sqlx::query_as::<_, QueueItemWithTrack>(
                    r#"
                    SELECT
                        qi.id AS queue_item_id,
                        qi.position,
                        qi.track_id,
                        t.title,
                        t.file_path,
                        t.duration_ms,
                        COALESCE(NULLIF(t.artist_credit, ''), 'Unknown Artist') AS artist_name,
                        al.title AS album_title,
                        aw.hash AS cover
                    FROM queue_items qi
                    JOIN tracks t ON qi.track_id = t.id
                    LEFT JOIN albums al ON t.album_id = al.id
                    LEFT JOIN artworks aw ON t.artwork_id = aw.id
                    ORDER BY qi.position ASC
                    "#,
                )
                .fetch_all(db)
                .await
                .map_err(|e| e.to_string())?,
            )
        } else {
            None
        };

        Ok(QueueResponse {
            items,
            current_item_id: self.current_entry().map(|e| e.id),
            repeat_mode: self.repeat_mode.as_str().to_string(),
            shuffle_enabled: self.shuffle_enabled,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tracks(q: &AppQueue) -> Vec<i64> {
        q.items().iter().map(|e| e.track_id).collect()
    }

    fn current_track(q: &AppQueue) -> Option<i64> {
        q.current_entry().map(|e| e.track_id)
    }

    fn queue_of(ids: &[i64], start: usize) -> AppQueue {
        let mut q = AppQueue::default();
        q.replace(ids, start, None);
        q
    }

    #[test]
    fn plays_a_list_in_order_from_the_clicked_song() {
        let mut q = queue_of(&[10, 20, 30, 40], 1);
        assert_eq!(current_track(&q), Some(20));

        assert_eq!(q.advance(Direction::Next, false), Advance::Play);
        assert_eq!(current_track(&q), Some(30));
        assert_eq!(q.advance(Direction::Next, true), Advance::Play);
        assert_eq!(current_track(&q), Some(40));

        // end of queue, repeat off: stops on the last song
        assert_eq!(q.advance(Direction::Next, true), Advance::Ended);
        assert_eq!(current_track(&q), Some(40));

        assert_eq!(q.advance(Direction::Previous, false), Advance::Play);
        assert_eq!(current_track(&q), Some(30));
    }

    #[test]
    fn previous_on_first_song_restarts_it_unless_repeat_all() {
        let mut q = queue_of(&[1, 2, 3], 0);
        q.advance(Direction::Previous, false);
        assert_eq!(current_track(&q), Some(1));

        q.repeat_mode = RepeatMode::All;
        q.advance(Direction::Previous, false);
        assert_eq!(current_track(&q), Some(3));
    }

    #[test]
    fn repeat_all_wraps_and_repeat_one_only_repeats_automatically() {
        let mut q = queue_of(&[1, 2], 1);
        q.repeat_mode = RepeatMode::All;
        assert_eq!(q.advance(Direction::Next, true), Advance::Play);
        assert_eq!(current_track(&q), Some(1));

        q.repeat_mode = RepeatMode::One;
        assert_eq!(q.advance(Direction::Next, true), Advance::Play);
        assert_eq!(current_track(&q), Some(1), "song ended by itself: replay it");
        q.advance(Direction::Next, false);
        assert_eq!(current_track(&q), Some(2), "user pressed next: move on");
    }

    #[test]
    fn play_next_and_add_put_songs_in_the_right_place() {
        let mut q = queue_of(&[1, 2, 3], 0);
        q.play_next(&[9]);
        q.add(&[8]);
        assert_eq!(tracks(&q), vec![1, 9, 2, 3, 8]);
        assert_eq!(current_track(&q), Some(1));

        // play-next items stack in the order they were added after the current song
        q.play_next(&[7]);
        assert_eq!(tracks(&q), vec![1, 7, 9, 2, 3, 8]);
    }

    #[test]
    fn adding_to_an_empty_queue_makes_the_first_song_current() {
        let mut q = AppQueue::default();
        q.add(&[5, 6]);
        assert_eq!(current_track(&q), Some(5));

        let mut q = AppQueue::default();
        q.play_next(&[7]);
        assert_eq!(current_track(&q), Some(7));
    }

    #[test]
    fn the_same_song_can_be_queued_twice() {
        let mut q = queue_of(&[1, 2], 0);
        q.add(&[1]);
        assert_eq!(tracks(&q), vec![1, 2, 1]);
        let ids: std::collections::HashSet<i64> = q.items().iter().map(|e| e.id).collect();
        assert_eq!(ids.len(), 3);
    }

    #[test]
    fn removing_keeps_pointing_at_the_playing_song() {
        let mut q = queue_of(&[1, 2, 3, 4], 2);
        let first = q.items()[0].id;
        let last = q.items()[3].id;
        let playing = q.items()[2].id;

        q.remove(first).unwrap();
        assert_eq!(current_track(&q), Some(3));
        q.remove(last).unwrap();
        assert_eq!(current_track(&q), Some(3));
        assert!(q.remove(playing).is_err());
        assert_eq!(tracks(&q), vec![2, 3]);
    }

    #[test]
    fn moving_songs_up_and_down_keeps_the_current_song() {
        let mut q = queue_of(&[1, 2, 3, 4, 5], 1);
        let five = q.items()[4].id;
        let one = q.items()[0].id;

        q.move_entry(five, 2).unwrap(); // up
        assert_eq!(tracks(&q), vec![1, 2, 5, 3, 4]);
        assert_eq!(current_track(&q), Some(2));

        q.move_entry(one, 4).unwrap(); // down, past the current song
        assert_eq!(tracks(&q), vec![2, 5, 3, 4, 1]);
        assert_eq!(current_track(&q), Some(2));
        assert_eq!(q.current(), Some(0));
    }

    #[test]
    fn deleting_a_track_from_the_library_cleans_up_the_queue() {
        let mut q = queue_of(&[1, 2, 1, 3], 1);
        assert!(!q.remove_track(1), "current song (2) survived");
        assert_eq!(tracks(&q), vec![2, 3]);
        assert_eq!(current_track(&q), Some(2));

        // deleting the playing song moves on to the next one
        assert!(q.remove_track(2));
        assert_eq!(current_track(&q), Some(3));

        // ...or back to the previous one when it was the last
        let mut q = queue_of(&[1, 2], 1);
        assert!(q.remove_track(2));
        assert_eq!(current_track(&q), Some(1));

        assert!(q.remove_track(1));
        assert_eq!(q.current(), None);
        assert!(q.items().is_empty());
    }

    #[test]
    fn shuffle_only_touches_upcoming_songs_and_unshuffle_restores_order() {
        let ids: Vec<i64> = (1..=50).collect();
        let mut q = queue_of(&ids, 9);

        q.set_shuffle(true);
        assert_eq!(&tracks(&q)[..10], &ids[..10], "history and current untouched");
        assert_eq!(current_track(&q), Some(10));
        let mut sorted = tracks(&q);
        sorted.sort();
        assert_eq!(sorted, ids, "same songs, nothing lost or duplicated");
        assert_ne!(tracks(&q), ids, "50 songs shuffling into the same order is ~impossible");

        q.advance(Direction::Next, false);
        let now_playing = current_track(&q);

        q.set_shuffle(false);
        assert_eq!(tracks(&q), ids);
        assert_eq!(current_track(&q), now_playing, "keeps playing the same song");
    }

    #[test]
    fn shuffled_play_starts_with_the_chosen_song() {
        let ids: Vec<i64> = (1..=20).collect();
        let mut q = AppQueue::default();
        q.replace(&ids, 7, Some(true));
        assert_eq!(q.current(), Some(0));
        assert_eq!(current_track(&q), Some(8));
        assert!(q.shuffle_enabled);

        q.set_shuffle(false);
        assert_eq!(tracks(&q), ids);
        assert_eq!(current_track(&q), Some(8));
    }

    #[test]
    fn starting_over_shuffles_again() {
        let ids: Vec<i64> = (1..=50).collect();
        let mut q = AppQueue::default();
        q.replace(&ids, 0, Some(true));
        q.repeat_mode = RepeatMode::All;
        q.jump(49).unwrap();
        let before = q.clone();

        assert_eq!(q.advance(Direction::Next, true), Advance::Play);
        assert_eq!(q.current(), Some(0));
        assert!(q.differs_from(&before));
        let mut sorted = tracks(&q);
        sorted.sort();
        assert_eq!(sorted, ids);

        q.set_shuffle(false);
        assert_eq!(tracks(&q), ids);
        // without shuffle the order stays
        q.jump(49).unwrap();
        q.advance(Direction::Next, true);
        assert_eq!(tracks(&q), ids);
    }

    #[test]
    fn starting_over_never_repeats_the_last_song() {
        let mut q = AppQueue::default();
        q.replace(&[1, 2, 3], 0, Some(true));
        q.repeat_mode = RepeatMode::All;
        for _ in 0..200 {
            let before = current_track(&q);
            q.advance(Direction::Next, true);
            assert_ne!(current_track(&q), before);
        }

        let mut one = AppQueue::default();
        one.replace(&[1], 0, Some(true));
        one.repeat_mode = RepeatMode::All;
        assert_eq!(one.advance(Direction::Next, true), Advance::Play);
        assert_eq!(current_track(&one), Some(1));
    }

    #[test]
    fn play_next_while_shuffled_survives_unshuffle() {
        let mut q = queue_of(&[1, 2, 3, 4], 0);
        q.set_shuffle(true);
        q.play_next(&[9]);
        assert_eq!(tracks(&q)[1], 9);

        q.set_shuffle(false);
        assert_eq!(tracks(&q), vec![1, 9, 2, 3, 4]);
    }

    #[test]
    fn clear_keeps_only_the_playing_song() {
        let mut q = queue_of(&[1, 2, 3], 1);
        q.clear();
        assert_eq!(tracks(&q), vec![2]);
        assert_eq!(q.current(), Some(0));

        let mut empty = AppQueue::default();
        empty.clear();
        assert_eq!(empty.current(), None);
    }

    #[test]
    fn jump_validates_the_index() {
        let mut q = queue_of(&[1, 2], 0);
        assert!(q.jump(1).is_ok());
        assert_eq!(current_track(&q), Some(2));
        assert!(q.jump(2).is_err());
    }

    // ---- database round trips (in-memory SQLite with the real migrations) ----

    async fn test_db() -> SqlitePool {
        let pool = crate::db::test_library().await.db;
        for id in 1..=6 {
            sqlx::query(
                "INSERT INTO tracks (id, file_path, title, duration_ms, file_format, file_size)
                 VALUES (?, ?, ?, 1000, 'mp3', 1)",
            )
            .bind(id)
            .bind(format!("/music/{id}.mp3"))
            .bind(format!("Song {id}"))
            .execute(&pool)
            .await
            .unwrap();
        }
        pool
    }

    #[tokio::test]
    async fn saves_and_reloads_everything() {
        let db = test_db().await;

        let mut q = AppQueue::default();
        q.replace(&[1, 2, 3, 4, 5], 2, None);
        q.repeat_mode = RepeatMode::All;
        q.set_shuffle(true);
        q.save_all(&db).await.unwrap();

        let loaded = AppQueue::load(&db).await.unwrap();
        assert_eq!(loaded.items(), q.items());
        assert_eq!(loaded.current(), q.current());
        assert_eq!(loaded.repeat_mode, RepeatMode::All);
        assert!(loaded.shuffle_enabled);

        // the un-shuffled order survives a restart too
        let mut loaded = loaded;
        loaded.set_shuffle(false);
        assert_eq!(tracks(&loaded), vec![1, 2, 3, 4, 5]);
        assert_eq!(current_track(&loaded), Some(3));

        // new entries after a reload don't reuse ids
        loaded.add(&[6]);
        let ids: std::collections::HashSet<i64> = loaded.items().iter().map(|e| e.id).collect();
        assert_eq!(ids.len(), 6);
        loaded.save_all(&db).await.unwrap();

        let response = loaded.response(&db, true).await.unwrap();
        let items = response.items.unwrap();
        assert_eq!(items.len(), 6);
        assert_eq!(items[2].title, "Song 3");
        assert_eq!(items[2].artist_name, "Unknown Artist");
        assert_eq!(response.current_item_id, Some(items[2].queue_item_id));
    }

    #[tokio::test]
    async fn empty_queue_round_trips_as_nothing_playing() {
        let db = test_db().await;
        AppQueue::default().save_all(&db).await.unwrap();
        let loaded = AppQueue::load(&db).await.unwrap();
        assert_eq!(loaded.current(), None);
        assert!(loaded.items().is_empty());
    }

    #[tokio::test]
    async fn unknown_track_ids_are_rejected_without_partial_writes() {
        let db = test_db().await;
        let mut q = AppQueue::default();
        q.replace(&[1, 2], 0, None);
        q.save_all(&db).await.unwrap();

        let mut bad = q.clone();
        bad.add(&[999]);
        assert!(bad.save_all(&db).await.is_err());
        assert_eq!(tracks(&AppQueue::load(&db).await.unwrap()), vec![1, 2]);
    }
}
