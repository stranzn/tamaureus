use crate::models::{AdvanceResponse, AppState, QueueResponse};
use crate::playback_queue::queue::{Advance, Direction};
use crate::playback_queue::{AppQueue, RepeatMode};
use tauri::State;

// Applies `f` to a copy of the queue, persists it, and only then makes it the live queue,
// so a failed write can never leave memory and the database disagreeing. The list of songs is
// only written and sent back to the UI when it changed.
async fn mutate<T>(
    state: &AppState,
    f: impl FnOnce(&mut AppQueue) -> Result<T, String>,
) -> Result<(T, QueueResponse), String> {
    let mut live = state.queue.lock().await;
    let mut next = live.clone();
    let out = f(&mut next)?;

    let changed = next.differs_from(&live);
    if changed {
        next.save_all(&state.db).await?;
    } else {
        next.save_state(&state.db).await?;
    }

    *live = next;
    let response = live.response(&state.db, changed).await?;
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
    let (_, response) = mutate(&state, |q| {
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
    let (_, response) = mutate(&state, |q| {
        q.play_next(&track_ids);
        Ok(())
    })
    .await?;
    Ok(response)
}

#[tauri::command]
pub async fn queue_add(track_ids: Vec<i64>, state: State<'_, AppState>) -> Result<QueueResponse, String> {
    let (_, response) = mutate(&state, |q| {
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
    let (_, response) = mutate(&state, |q| q.remove(queue_item_id)).await?;
    Ok(response)
}

#[tauri::command]
pub async fn queue_move(
    queue_item_id: i64,
    to_index: usize,
    state: State<'_, AppState>,
) -> Result<QueueResponse, String> {
    let (_, response) = mutate(&state, |q| q.move_entry(queue_item_id, to_index)).await?;
    Ok(response)
}

#[tauri::command]
pub async fn queue_clear(state: State<'_, AppState>) -> Result<QueueResponse, String> {
    let (_, response) = mutate(&state, |q| {
        q.clear();
        Ok(())
    })
    .await?;
    Ok(response)
}

#[tauri::command]
pub async fn queue_jump(index: usize, state: State<'_, AppState>) -> Result<QueueResponse, String> {
    let (_, response) = mutate(&state, |q| q.jump(index)).await?;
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

    let (outcome, queue) = mutate(&state, |q| Ok(q.advance(direction, auto))).await?;
    Ok(AdvanceResponse {
        queue,
        ended: outcome == Advance::Ended,
    })
}

#[tauri::command]
pub async fn queue_set_repeat(mode: String, state: State<'_, AppState>) -> Result<QueueResponse, String> {
    let mode = RepeatMode::parse(&mode).ok_or_else(|| format!("invalid repeat mode: {mode}"))?;
    let (_, response) = mutate(&state, |q| {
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
    let (_, response) = mutate(&state, |q| {
        q.set_shuffle(enabled);
        Ok(())
    })
    .await?;
    Ok(response)
}
