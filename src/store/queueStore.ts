import { batch, createEffect, createMemo, createRoot, createSignal } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { playerStore, tellUnplayable } from "./playerStore";
import { isLinux } from "../utils/platform";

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
  cover: string | null; // for coverUrl
}

// same order as in queue.rs
export const REPEAT_MODES = ["none", "one", "all"] as const;
export type RepeatMode = (typeof REPEAT_MODES)[number];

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

// the page a list was played from
export type QueueSource = `album:${number}` | `playlist:${number}`;

interface PlayedFrom {
  source: QueueSource;
  // Ids of queue items only go up, so what was added to the queue afterwards comes after this
  lastItemId: number;
}

// from last time, as the queue is kept too
const savedPlayedFrom = (): PlayedFrom | null => {
  try {
    return JSON.parse(localStorage.getItem("played-from") ?? "null");
  } catch {
    return null;
  }
};

const lastId = (items: QueueTrack[]) =>
  items.reduce((last, t) => Math.max(last, t.queue_item_id), 0);

// ── store ───────────────────────────────────────────────────────────────────

function createQueueStore() {
  const [items, setItems] = createSignal<QueueTrack[]>([]);
  const [currentItemId, setCurrentItemId] = createSignal<number | null>(null);
  const [repeatMode, setRepeatMode] = createSignal<RepeatMode>("none");
  const [shuffleEnabled, setShuffleEnabled] = createSignal(false);
  const [isOpen, setIsOpen] = createSignal(false);
  const [playedFrom, setPlayedFrom] = createSignal(savedPlayedFrom());

  const currentIndex = createMemo(() => {
    const id = currentItemId();
    return id === null ? -1 : items().findIndex((t) => t.queue_item_id === id);
  });
  const currentTrack = () => items()[currentIndex()] ?? null;
  // with nothing current, everything is "up next"
  const upcoming = () => items().slice(currentIndex() + 1);
  const history = () => (currentIndex() > 0 ? items().slice(0, currentIndex()) : []);

  const rememberSource = (from: PlayedFrom | null) => {
    setPlayedFrom(from);
    localStorage.setItem("played-from", JSON.stringify(from));
  };

  // whether the song in the player was started from this album or playlist, and not from
  // somewhere else that has it too
  const isPlayingFrom = (source: QueueSource) => {
    const from = playedFrom();
    const track = currentTrack();
    return (
      !!track &&
      from?.source === source &&
      track.queue_item_id <= from.lastItemId &&
      track.file_path === playerStore.currentPath()
    );
  };

  const apply = (response: QueueResponse) =>
    batch(() => {
      if (response.items) setItems(response.items);
      setCurrentItemId(response.current_item_id);
      setRepeatMode(response.repeat_mode);
      setShuffleEnabled(response.shuffle_enabled);
    });

  const call = async (command: string, args?: Record<string, unknown>) => {
    const response = await invoke<QueueResponse>(command, args);
    apply(response);
    return response;
  };

  // Everything that changes the queue and/or what's playing runs one at a time, in order.
  // Otherwise a double click, or a song ending while the user clicks "next", could
  // interleave two invoke/load sequences and leave the player and sidebar disagreeing.
  let chain: Promise<unknown> = Promise.resolve();
  // since: see loadTrack, for the tasks that load a song
  const serial = <T>(label: string, task: (since: number) => Promise<T>): Promise<T | undefined> => {
    const since = playerStore.requests();
    const run = chain.then(() => task(since)).catch((e) => {
      console.error(`Queue: ${label} failed:`, e);
      return undefined;
    });
    chain = run;
    return run;
  };

  const loadCurrent = (track: QueueTrack, autoplay: boolean, since: number) =>
    playerStore.loadTrack(
      track.file_path,
      track.title,
      track.artist_name,
      track.cover,
      autoplay,
      since,
    );

  const advance = async (direction: "next" | "previous", auto = false) => {
    const result = await invoke<AdvanceResponse>("queue_advance", { direction, auto });
    apply(result.queue);
    return result;
  };

  // Loads the current song into the player. A file that can't be opened (moved, deleted,
  // corrupt) is skipped instead of silently stopping playback.
  // picked: the user chose this song, so they hear about it when it's another one
  const playCurrent = async (
    autoplay: boolean,
    since: number,
    { direction = "next" as "next" | "previous", picked = false } = {},
  ) => {
    const failed = new Set<number>();
    let firstFailed: QueueTrack | undefined;

    while (failed.size < items().length) {
      const track = currentTrack();
      if (!track) break;

      if (!failed.has(track.queue_item_id)) {
        if (await loadCurrent(track, autoplay, since)) {
          if (firstFailed && picked) tellUnplayable(firstFailed.title);
          return;
        }
        failed.add(track.queue_item_id);
        firstFailed ??= track;
      }

      const result = await advance(direction);
      // nothing before the first song: back to where it came from
      if (direction === "previous" && currentTrack() === track) direction = "next";
      if (result.ended) break;
    }
    await playerStore.reset();
    if (firstFailed) tellUnplayable(firstFailed.title);
  };

  const nothingLoaded = () => !playerStore.currentPath();

  // ── actions ───────────────────────────────────────────────────────────────

  const syncFromBackend = () => serial("sync", () => call("queue_get"));

  // loads (but doesn't start) the current song where it was when the app was closed
  const loadWhereItWas = async (since: number) => {
    const track = currentTrack();
    if (!track) return false;
    const seconds = playerStore.savedPosition(track.file_path); // loading it resets this
    if (!(await loadCurrent(track, false, since))) return false;
    if (seconds > 0) await playerStore.seek(seconds);
    return true;
  };

  // on startup: show the saved queue and load (but don't start) the song that was playing
  const restoreFromQueue = () =>
    serial("restore", async (since) => {
      await call("queue_get");
      // the backend goes on counting from the last id that's left
      const from = playedFrom();
      if (from) {
        rememberSource({ ...from, lastItemId: Math.min(from.lastItemId, lastId(items())) });
      }
      // not another one if this fails: with the songs on a drive that isn't connected yet,
      // the place in the queue would be lost. See playAgain
      await loadWhereItWas(since);
    });

  // play was pressed with nothing in the player
  const playAgain = () =>
    serial("play again", async (since) => {
      if (!nothingLoaded() || !currentTrack()) return;
      if (await loadWhereItWas(since)) await playerStore.resumeAudio();
      else await playCurrent(true, since, { picked: true });
    });

  // play a list (what's on screen: library view, playlist...) starting at `startIndex`.
  // shuffle: true for a "shuffle play" button; omit to keep the user's shuffle setting
  // source: the album or playlist it is, if it's one
  const playTracks = (
    trackIds: number[],
    startIndex = 0,
    { shuffle, source }: { shuffle?: boolean; source?: QueueSource } = {},
  ) =>
    serial("play", async (since) => {
      if (trackIds.length === 0) return;
      await call("queue_play", { trackIds, startIndex, shuffle: shuffle ?? null });
      rememberSource(source ? { source, lastItemId: lastId(items()) } : null);
      await playCurrent(true, since, { picked: true });
    });

  const playNext = (trackIds: number[]) =>
    serial("play next", async (since) => {
      const wasEmpty = nothingLoaded();
      await call("queue_play_next", { trackIds });
      if (wasEmpty) await playCurrent(true, since, { picked: true });
    });

  const addToQueue = (trackIds: number[]) =>
    serial("add", async (since) => {
      const wasEmpty = nothingLoaded();
      await call("queue_add", { trackIds });
      if (wasEmpty) await playCurrent(true, since, { picked: true });
    });

  const removeFromQueue = (queueItemId: number) =>
    serial("remove", () => call("queue_remove", { queueItemId }));

  // toIndex: index in items() where the song should end up
  const moveTrack = (queueItemId: number, toIndex: number) =>
    serial("move", () => call("queue_move", { queueItemId, toIndex }));

  // drops everything except the song that's playing
  const clearQueue = () => serial("clear", () => call("queue_clear"));

  const playAtIndex = (index: number) =>
    serial("jump", async (since) => {
      await call("queue_jump", { index });
      await playCurrent(true, since, { picked: true });
    });

  // auto = the song ended by itself (vs. the next button)
  const next = (auto: boolean, isCurrent?: () => boolean) =>
    serial("next", async (since) => {
      if (items().length === 0 || isCurrent?.() === false) return;
      const result = await advance("next", auto);

      if (!result.ended) {
        await playCurrent(true, since);
      } else if (auto) {
        // finished the last song with repeat off: leave it loaded at the start, paused
        await playCurrent(false, since);
      }
      // "next" pressed on the last song with repeat off: keep playing it
    });

  const skipNext = () => next(false);
  // isCurrent: asked when it's this one's turn, as the user may have started another song
  const songEnded = (isCurrent: () => boolean) => next(true, isCurrent);

  const skipPrev = () =>
    serial("previous", async (since) => {
      if (items().length === 0) return;
      // past the first few seconds, "previous" restarts the current song
      if (playerStore.currentTime() > 3) {
        await playerStore.seek(0);
        return;
      }
      await advance("previous");
      await playCurrent(true, since, { direction: "previous" });
    });

  const cycleRepeat = () =>
    serial("repeat", () => {
      const next: RepeatMode =
        repeatMode() === "none" ? "all" : repeatMode() === "all" ? "one" : "none";
      return call("queue_set_repeat", { mode: next });
    });

  const setRepeat = (mode: RepeatMode) =>
    serial("repeat", () => call("queue_set_repeat", { mode }));

  const toggleShuffle = () =>
    serial("shuffle", () => call("queue_set_shuffle", { enabled: !shuffleEnabled() }));

  const setShuffle = (enabled: boolean) =>
    serial("shuffle", () => call("queue_set_shuffle", { enabled }));

  // the system's media controls show these too on Linux. See mpris.rs
  if (isLinux) {
    createEffect(() => {
      const volume = playerStore.isMuted() ? 0 : playerStore.volume()[0] / 100;
      const options = { volume, shuffle: shuffleEnabled(), repeat: repeatMode() };
      invoke("set_media_options", options).catch((e) =>
        console.error("Updating the media controls failed:", e),
      );
    });
  }

  // after a track was deleted from the library (the backend already removed it from the
  // queue). currentRemoved: it was the song playing, so load whatever replaced it
  const handleTrackDeleted = (currentRemoved: boolean) =>
    serial("library delete", async (since) => {
      await call("queue_get");
      if (currentRemoved) await playCurrent(playerStore.isPlaying(), since);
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
    isPlayingFrom,

    // actions
    setIsOpen,
    syncFromBackend,
    restoreFromQueue,
    playAgain,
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
    setRepeat,
    toggleShuffle,
    setShuffle,
    handleTrackDeleted,
  };
}

export const queueStore = createRoot(createQueueStore);
