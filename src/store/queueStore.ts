import { createMemo, createRoot, createSignal } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { playerStore } from "./playerStore";

// The backend owns the queue; this store mirrors what it returns and never computes
// positions on its own, so the sidebar always shows exactly what will play.
//
// Order is play order: items[0] plays first. Songs before the current one are history,
// songs after it are up next.

// ── types (mirror src-tauri/src/models) ─────────────────────────────────────

export interface QueueTrack {
  queue_item_id: number;
  position: number;
  track_id: number;
  title: string;
  file_path: string;
  duration_ms: number;
  artist_name: string;
  album_title: string | null;
  thumbnail_base64?: string | null;
  thumbnail_mime?: string | null;
}

export type RepeatMode = "none" | "one" | "all";

interface QueueResponse {
  // null when only the current song / settings changed
  items: QueueTrack[] | null;
  current_item_id: number | null;
  repeat_mode: RepeatMode;
  shuffle_enabled: boolean;
}

interface AdvanceResponse {
  queue: QueueResponse;
  ended: boolean;
}

// ── store ───────────────────────────────────────────────────────────────────

function createQueueStore() {
  const [items, setItems] = createSignal<QueueTrack[]>([]);
  const [currentItemId, setCurrentItemId] = createSignal<number | null>(null);
  const [repeatMode, setRepeatMode] = createSignal<RepeatMode>("none");
  const [shuffleEnabled, setShuffleEnabled] = createSignal(false);
  const [isOpen, setIsOpen] = createSignal(false);

  const currentIndex = createMemo(() => {
    const id = currentItemId();
    return id === null ? -1 : items().findIndex((t) => t.queue_item_id === id);
  });
  const currentTrack = () => items()[currentIndex()] ?? null;
  // with nothing current, everything is "up next"
  const upcoming = () => items().slice(currentIndex() + 1);
  const history = () => (currentIndex() > 0 ? items().slice(0, currentIndex()) : []);

  const apply = (response: QueueResponse) => {
    if (response.items) setItems(response.items);
    setCurrentItemId(response.current_item_id);
    setRepeatMode(response.repeat_mode);
    setShuffleEnabled(response.shuffle_enabled);
  };

  const call = async (command: string, args?: Record<string, unknown>) => {
    const response = await invoke<QueueResponse>(command, args);
    apply(response);
    return response;
  };

  // Everything that changes the queue and/or what's playing runs one at a time, in order.
  // Otherwise a double click, or a song ending while the user clicks "next", could
  // interleave two invoke/load sequences and leave the player and sidebar disagreeing.
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(label: string, task: () => Promise<T>): Promise<T | undefined> => {
    const run = chain.then(task).catch((e) => {
      console.error(`Queue: ${label} failed:`, e);
      return undefined;
    });
    chain = run;
    return run;
  };

  // Loads the current song into the player. A file that can't be opened (moved, deleted,
  // corrupt) is skipped instead of silently stopping playback.
  const playCurrent = async (autoplay: boolean) => {
    const attempts = Math.max(1, items().length);
    for (let i = 0; i < attempts; i++) {
      const track = currentTrack();
      if (!track) break;

      const ok = await playerStore.loadTrack(
        track.file_path,
        track.title,
        track.artist_name,
        track.thumbnail_base64 ?? null,
        track.thumbnail_mime ?? null,
        autoplay,
      );
      if (ok) return;

      const next = await invoke<AdvanceResponse>("queue_advance", {
        direction: "next",
        auto: false,
      });
      apply(next.queue);
      if (next.ended) break;
    }
    await playerStore.reset();
  };

  const nothingLoaded = () => !playerStore.currentPath();

  // ── actions ───────────────────────────────────────────────────────────────

  const syncFromBackend = () => serial("sync", () => call("queue_get"));

  // on startup: show the saved queue and load (but don't start) the song that was playing
  const restoreFromQueue = () =>
    serial("restore", async () => {
      await call("queue_get");
      if (currentTrack()) await playCurrent(false);
    });

  // play a list (what's on screen: library view, playlist...) starting at `startIndex`.
  // shuffle: true for a "shuffle play" button; omit to keep the user's shuffle setting
  const playTracks = (trackIds: number[], startIndex = 0, shuffle?: boolean) =>
    serial("play", async () => {
      if (trackIds.length === 0) return;
      await call("queue_play", { trackIds, startIndex, shuffle: shuffle ?? null });
      await playCurrent(true);
    });

  const playNext = (trackIds: number[]) =>
    serial("play next", async () => {
      const wasEmpty = nothingLoaded();
      await call("queue_play_next", { trackIds });
      if (wasEmpty) await playCurrent(true);
    });

  const addToQueue = (trackIds: number[]) =>
    serial("add", async () => {
      const wasEmpty = nothingLoaded();
      await call("queue_add", { trackIds });
      if (wasEmpty) await playCurrent(true);
    });

  const removeFromQueue = (queueItemId: number) =>
    serial("remove", () => call("queue_remove", { queueItemId }));

  // toIndex: index in items() where the song should end up
  const moveTrack = (queueItemId: number, toIndex: number) =>
    serial("move", () => call("queue_move", { queueItemId, toIndex }));

  // drops everything except the song that's playing
  const clearQueue = () => serial("clear", () => call("queue_clear"));

  const playAtIndex = (index: number) =>
    serial("jump", async () => {
      await call("queue_jump", { index });
      await playCurrent(true);
    });

  // auto = the song ended by itself (vs. the next button)
  const next = (auto: boolean, isCurrent?: () => boolean) =>
    serial("next", async () => {
      if (items().length === 0 || isCurrent?.() === false) return;
      const result = await invoke<AdvanceResponse>("queue_advance", {
        direction: "next",
        auto,
      });
      apply(result.queue);

      if (!result.ended) {
        await playCurrent(true);
      } else if (auto) {
        // finished the last song with repeat off: leave it loaded at the start, paused
        await playCurrent(false);
      }
      // "next" pressed on the last song with repeat off: keep playing it
    });

  const skipNext = () => next(false);
  // isCurrent: asked when it's this one's turn, as the user may have started another song
  const songEnded = (isCurrent: () => boolean) => next(true, isCurrent);

  const skipPrev = () =>
    serial("previous", async () => {
      if (items().length === 0) return;
      // past the first few seconds, "previous" restarts the current song
      if (playerStore.currentTime() > 3) {
        await playerStore.seek(0);
        return;
      }
      const result = await invoke<AdvanceResponse>("queue_advance", {
        direction: "previous",
        auto: false,
      });
      apply(result.queue);
      await playCurrent(true);
    });

  const cycleRepeat = () =>
    serial("repeat", () => {
      const next: RepeatMode =
        repeatMode() === "none" ? "all" : repeatMode() === "all" ? "one" : "none";
      return call("queue_set_repeat", { mode: next });
    });

  const toggleShuffle = () =>
    serial("shuffle", () => call("queue_set_shuffle", { enabled: !shuffleEnabled() }));

  // after a track was deleted from the library (the backend already removed it from the
  // queue). currentRemoved: it was the song playing, so load whatever replaced it
  const handleTrackDeleted = (currentRemoved: boolean) =>
    serial("library delete", async () => {
      await call("queue_get");
      if (currentRemoved) await playCurrent(playerStore.isPlaying());
    });

  return {
    // state
    items,
    currentIndex,
    currentTrack,
    upcoming,
    history,
    repeatMode,
    shuffleEnabled,
    isOpen,

    // actions
    setIsOpen,
    syncFromBackend,
    restoreFromQueue,
    playTracks,
    playNext,
    addToQueue,
    removeFromQueue,
    moveTrack,
    clearQueue,
    playAtIndex,
    skipNext,
    songEnded,
    skipPrev,
    cycleRepeat,
    toggleShuffle,
    handleTrackDeleted,
  };
}

export const queueStore = createRoot(createQueueStore);
