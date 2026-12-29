import { createEffect, createRoot, createSignal } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { playerStore } from "./playerStore";
import { queueStore } from "./queueStore";
import {
  POPOUT_CLOSED,
  POPOUT_CONTROL,
  POPOUT_QUEUE,
  POPOUT_READY,
  POPOUT_STATE,
  type PopoutControl,
  type PopoutQueue,
  type PopoutState,
} from "../types/popout";

const QUEUE_SHOWN = 50; // songs, more than fit in its window

// The main window's side of the popout player, see types/popout.ts
function createPopoutStore() {
  // goes up when its page is loaded, so that one gets everything. 0 = closed
  const [loads, setLoads] = createSignal(0);

  void listen(POPOUT_READY, () => setLoads((n) => n + 1));
  void listen(POPOUT_CLOSED, () => setLoads(0));

  void listen<PopoutControl>(POPOUT_CONTROL, ({ payload: [action, value] }) => {
    if (action === "toggle") void playerStore.togglePlay();
    else if (action === "next") void queueStore.skipNext();
    else if (action === "previous") void queueStore.skipPrev();
    else if (action === "shuffle") void queueStore.toggleShuffle();
    else if (action === "repeat") void queueStore.cycleRepeat();
    else if (action === "mute") void playerStore.toggleMute();
    else if (value === undefined) return;
    else if (action === "volume") void playerStore.setVolumeLevel([value]);
    else if (action === "seek") void playerStore.seek(value);
    else if (action === "jump") {
      // the queue may have changed since the popout heard about it
      const index = queueStore.items().findIndex((song) => song.queue_item_id === value);
      if (index >= 0) void queueStore.playAtIndex(index);
    }
  });

  const tell = (event: string, payload: PopoutState | PopoutQueue) =>
    void emitTo("popout", event, payload).catch((e) =>
      console.error("Updating the popout player failed:", e),
    );

  createEffect(() => {
    if (loads() === 0) return;
    const state: PopoutState = {
      title: playerStore.songTitle(),
      artist: playerStore.artistName(),
      cover: playerStore.albumCover(),
      isPlaying: playerStore.isPlaying(),
      time: playerStore.currentTime(),
      duration: playerStore.duration(),
      shuffle: queueStore.shuffleEnabled(),
      repeat: queueStore.repeatMode(),
      volume: playerStore.volume()[0],
      isMuted: playerStore.isMuted(),
    };
    tell(POPOUT_STATE, state);
  });

  // on its own, as the state changes all the time while a song plays
  createEffect(() => {
    if (loads() === 0) return;
    const upcoming = queueStore.upcoming();
    const songs = upcoming.slice(0, QUEUE_SHOWN).map((song) => ({
      id: song.queue_item_id,
      title: song.title,
      artist: song.artist_name,
      durationMs: song.duration_ms,
    }));
    tell(POPOUT_QUEUE, { songs, total: upcoming.length });
  });

  const toggle = () =>
    invoke("toggle_popout").catch((e) => console.error("Opening the popout player failed:", e));

  return { isOpen: () => loads() > 0, toggle };
}

export const popoutStore = createRoot(createPopoutStore);
