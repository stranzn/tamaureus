use crate::models::{AdvanceResponse, AppState, QueueResponse};
use crate::playback_queue::queue::{Advance, Direction};
use crate::playback_queue::{AppQueue, RepeatMode};
use tauri::State;

// What a change touched: decides how much is written to the database and whether the
// (heavy, cover-art carrying) song list is sent back to the UI.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Change {
    // the list of songs (order, membership)
    Items,
    // only which song is current / repeat mode
    State,
}

// Applies `f` to a copy of the queue, persists it, and only then makes it the live queue,
// so a failed write can never leave memory and the database disagreeing.
async fn mutate<T>(
    state: &AppState,
    change: Change,
    f: impl FnOnce(&mut AppQueue) -> Result<T, String>,
) -> Result<(T, QueueResponse), String> {
    let mut live = state.queue.lock().await;
    let mut next = live.clone();
    let out = f(&mut next)?;

    match change {
        Change::Items => next.save_all(&state.db).await?,
        Change::State => next.save_state(&state.db).await?,
    }

    *live = next;
    let response = live.response(&state.db, change == Change::Items).await?;
    Ok((out, response))
}

#[tauri::command]
pub async fn queue_get(state: State<'_, AppState>) -> Result<QueueResponse, String> {
    let queue = state.queue.lock().await;
    queue.response(&state.db, true).await
}

// play a list (what the user is looking at) starting at `start_index`.
// `shuffle`: Some(true) for a "shuffle play" button, None to keep the current setting
#[tauri::command]
pub async fn queue_play(
    track_ids: Vec<i64>,
    start_index: usize,
    shuffle: Option<bool>,
    state: State<'_, AppState>,
) -> Result<QueueResponse, String> {
    if track_ids.is_empty() {
        return Err("nothing to play".to_string());
    }
    let (_, response) = mutate(&state, Change::Items, |q| {
        q.replace(&track_ids, start_index, shuffle);
        Ok(())
    })
    .await?;
    Ok(response)
}

#[tauri::command]
pub async fn queue_play_next(
    track_ids: Vec<i64>,
    state: State<'_, AppState>,
) -> Result<QueueResponse, String> {
    let (_, response) = mutate(&state, Change::Items, |q| {
        q.play_next(&track_ids);
        Ok(())
    })
    .await?;
    Ok(response)
}

#[tauri::command]
pub async fn queue_add(track_ids: Vec<i64>, state: State<'_, AppState>) -> Result<QueueResponse, String> {
    let (_, response) = mutate(&state, Change::Items, |q| {
        q.add(&track_ids);
        Ok(())
    })
    .await?;
    Ok(response)
}

#[tauri::command]
pub async fn queue_remove(
    queue_item_id: i64,
    state: State<'_, AppState>,
) -> Result<QueueResponse, String> {
    let (_, response) = mutate(&state, Change::Items, |q| q.remove(queue_item_id)).await?;
    Ok(response)
}

#[tauri::command]
pub async fn queue_move(
    queue_item_id: i64,
    to_index: usize,
    state: State<'_, AppState>,
) -> Result<QueueResponse, String> {
    let (_, response) =
        mutate(&state, Change::Items, |q| q.move_entry(queue_item_id, to_index)).await?;
    Ok(response)
}

#[tauri::command]
pub async fn queue_clear(state: State<'_, AppState>) -> Result<QueueResponse, String> {
    let (_, response) = mutate(&state, Change::Items, |q| {
        q.clear();
        Ok(())
    })
    .await?;
    Ok(response)
}

#[tauri::command]
pub async fn queue_jump(index: usize, state: State<'_, AppState>) -> Result<QueueResponse, String> {
    let (_, response) = mutate(&state, Change::State, |q| q.jump(index)).await?;
    Ok(response)
}

// direction: "next" | "previous". auto = the song ended by itself (vs. a button press)
#[tauri::command]
pub async fn queue_advance(
    direction: String,
    auto: bool,
    state: State<'_, AppState>,
) -> Result<AdvanceResponse, String> {
    let direction = match direction.as_str() {
        "next" => Direction::Next,
        "previous" => Direction::Previous,
        other => return Err(format!("invalid direction: {other}")),
    };

    let (outcome, queue) = mutate(&state, Change::State, |q| Ok(q.advance(direction, auto))).await?;
    Ok(AdvanceResponse {
        queue,
        ended: outcome == Advance::Ended,
    })
}

#[tauri::command]
pub async fn queue_set_repeat(mode: String, state: State<'_, AppState>) -> Result<QueueResponse, String> {
    let mode = RepeatMode::parse(&mode).ok_or_else(|| format!("invalid repeat mode: {mode}"))?;
    let (_, response) = mutate(&state, Change::State, |q| {
        q.repeat_mode = mode;
        Ok(())
    })
    .await?;
    Ok(response)
}

#[tauri::command]
pub async fn queue_set_shuffle(
    enabled: bool,
    state: State<'_, AppState>,
) -> Result<QueueResponse, String> {
    // reorders the songs, so it's an items change
    let (_, response) = mutate(&state, Change::Items, |q| {
        q.set_shuffle(enabled);
        Ok(())
    })
    .await?;
    Ok(response)
}
