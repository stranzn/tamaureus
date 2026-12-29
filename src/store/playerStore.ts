import { batch, createSignal, createEffect, createMemo, createRoot, on, onCleanup } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { message } from "@tauri-apps/plugin-dialog";
import defaultCover from "../assets/default-cover.gif";
import { coverUrl } from "../utils/image";

// slider position (0-100) to signal strength (0-1). Hearing isn't linear: a quarter of the
// signal still sounds about half as loud, so a straight conversion is loud right from the
// start. Cubing it makes the slider feel even
const toGain = (percent: number) => (percent / 100) ** 3;

// the volume from last time, or halfway if there is none
const savedVolume = () => {
  const saved = parseFloat(localStorage.getItem("volume") ?? "");
  return saved >= 0 && saved <= 100 ? saved : 50;
};

// where in which song it was, to go on from there after a restart
const savedPosition = (path: string): number => {
  try {
    const saved = JSON.parse(localStorage.getItem("position") ?? "");
    return saved.path === path && saved.seconds > 0 ? saved.seconds : 0;
  } catch {
    return 0; // nothing saved yet
  }
};
const SAVE_EVERY = 5; // seconds

const VOLUME_STEP = 5; // for a hotkey, of 100

const NO_OUTPUT = "No audio output"; // same as in engine.rs

function tellNoOutput() {
  void message("Connect headphones or speakers, and press play again.", {
    title: "There's nothing to play this on",
    kind: "warning",
  });
}

export function tellUnplayable(title: string) {
  void message("Its file may have been moved, deleted or damaged.", {
    title: `"${title}" can't be played`,
    kind: "warning",
  });
}

function createPlayerStore() {
  // ── Core playback state ────────────────────────────────────────────────
  const [isPlaying, setIsPlaying] = createSignal(false);
  const [currentPath, setCurrentPath] = createSignal<string | null>(null);
  const [duration, setDuration] = createSignal(0);
  const [currentTime, setCurrentTime] = createSignal(0); // real backend time
  const [previewTime, setPreviewTime] = createSignal<number | null>(null); // during drag
  const [isDragging, setIsDragging] = createSignal(false);

  // UI-facing time (what the slider should show)
  const displayTime = createMemo(() => previewTime() ?? currentTime());

  // ── Other UI state ─────────────────────────────────────────────────────
  const [volume, setVolume] = createSignal([savedVolume()]);
  const [isMuted, setIsMuted] = createSignal(false);
  let audibleVolume = savedVolume() || 50; // the last one above 0, for unmuting
  let volumeTimer: number | undefined;

  const [songTitle, setSongTitle] = createSignal("Nothing playing");
  const [artistName, setArtistName] = createSignal("");
  const [albumCover, setAlbumCover] = createSignal(defaultCover);
  const [edits, setEdits] = createSignal(0); // how often the details of the song were edited

  // Goes up with every load and seek, here and in the backend, so late updates from before
  // that are ignored
  let localVersion = 0;
  let loadedVersion = -1; // of the song that's loaded

  // One at a time, in this order: the backend runs some commands next to each other, so a
  // quick "pause" could overtake the "play" before it. isWanted: asked when it's its turn
  let lastSent: Promise<unknown> = Promise.resolve();
  const send = <T>(command: string, args?: Record<string, unknown>, isWanted = () => true) => {
    const sent = lastSent.then(() =>
      isWanted() ? invoke<T>(command, args) : (undefined as T),
    );
    lastSent = sent.catch(() => {});
    return sent;
  };

  // How often the user asked to play or pause, and which one it was the last time. When that
  // happens while another song is being loaded, it's meant for that one
  let requests = 0;
  let shouldPlay = false;

  // Backend position listener
  const setupListener = async () => {
    const unlisten = await listen<[number, number]>(
      "audio_position",
      (event) => {
        const [pos, incomingVersion] = event.payload;

        // Only accept this update if:
        // 1. We're not currently dragging
        // 2. This is not an old/stale update from before our last seek
        if (!isDragging() && incomingVersion >= localVersion) {
          setCurrentTime(pos);
          localVersion = incomingVersion;
        }
      },
    );

    onCleanup(() => unlisten());
  };

  const setupTrackEndedListener = async () => {
    const unlisten = await listen<number>("track_ended", async ({ payload: version }) => {
      const { queueStore } = await import("./queueStore");
      // the song finished by itself (repeat-one replays it). Not if the user started another
      // one in the same moment, that would skip it
      await queueStore.songEnded(() => version === loadedVersion);
    });
    onCleanup(() => unlisten());
  };

  // the audio output is gone: unplugged, and there's no other one
  const setupInterruptedListener = async () => {
    const unlisten = await listen<number>("playback_interrupted", ({ payload: version }) => {
      if (version >= localVersion) setIsPlaying(false);
    });
    onCleanup(() => unlisten());
  };

  // Media keys, hotkeys, and the buttons in the system's "now playing". See media_controls and
  // hotkeys
  const setupMediaControls = async () => {
    const unlisten = await listen<[string, number]>("media_control", async ({ payload }) => {
      const [action, value] = payload;
      const limit = (time: number) => Math.max(0, Math.min(time, duration() || Infinity));

      if (action === "play" && !isPlaying()) togglePlay();
      else if (action === "pause" && isPlaying()) togglePlay();
      else if (action === "toggle") togglePlay();
      else if (action === "next") skip("next");
      else if (action === "previous") skip("prev");
      else if (action === "seek") seek(limit(value));
      else if (action === "seek_by") seek(limit(currentTime() + value));
      // only hotkeys. Turning it down doesn't unmute it
      else if (action === "volume_up") setVolumeLevel([Math.min(100, volume()[0] + VOLUME_STEP)]);
      else if (action === "volume_down") {
        if (!isMuted()) setVolumeLevel([Math.max(0, volume()[0] - VOLUME_STEP)]);
      }
      // only on Linux
      else if (action === "volume") setVolumeLevel([value]);
      else if (action === "shuffle" || action === "repeat") {
        const { queueStore, REPEAT_MODES } = await import("./queueStore");
        if (action === "shuffle") queueStore.setShuffle(value === 1);
        else queueStore.setRepeat(REPEAT_MODES[value]);
      }
    });
    onCleanup(() => unlisten());
  };

  const savePosition = () => {
    if (!currentPath()) return; // may still be loaded later, see playAgain in queueStore.ts
    localStorage.setItem(
      "position",
      JSON.stringify({ path: currentPath(), seconds: currentTime() }),
    );
  };
  // not only when the app is closed, that can happen without the page being told
  const savedPart = createMemo(() => Math.floor(currentTime() / SAVE_EVERY));
  createEffect(on([currentPath, savedPart, isPlaying], savePosition));

  // tells the system which song it is, also after its details were edited
  createEffect(
    on([currentPath, edits], ([path]) => {
      if (!path) return;
      invoke("set_now_playing", { path }).catch((e) =>
        console.error("Updating the media controls failed:", e),
      );
    }),
  );

  // the engine starts at full volume, whatever the slider shows
  const applyVolume = () =>
    invoke("set_volume", { volume: isMuted() ? 0 : toGain(volume()[0]) });

  applyVolume().catch((e) => console.error("Setting the volume failed:", e));
  setupListener();
  setupTrackEndedListener();
  setupInterruptedListener();
  setupMediaControls();

  // ── Actions ─────────────────────────────────────────────────────────────

  // Shown right away and not only once it's done, so pressing it again always does the opposite
  const setPlayback = async (play: boolean) => {
    if (!currentPath()) return;
    const request = ++requests;
    shouldPlay = play;
    setIsPlaying(play);

    try {
      await send(play ? "resume" : "pause");
    } catch (e) {
      console.error(`${play ? "Playing" : "Pausing"} failed:`, e);
      if (request !== requests) return;
      setIsPlaying(false);
      if (e === NO_OUTPUT) tellNoOutput();
      else tellUnplayable(songTitle());
    }
  };

  const pauseAudio = () => setPlayback(false);
  const resumeAudio = () => setPlayback(true);

  const togglePlay = async () => {
    if (currentPath()) return setPlayback(!isPlaying());
    // the song of the queue couldn't be loaded before, maybe it can now
    const { queueStore } = await import("./queueStore");
    await queueStore.playAgain();
  };

  // loads a song into the audio engine; `autoplay` false = load it paused (e.g. on startup).
  // returns false when the file couldn't be opened/decoded (moved, deleted, corrupt)
  const loadTrack = async (
    path: string,
    title: string,
    artist: string,
    cover: string | null,
    autoplay = true,
    since = requests, // the requests at the time this song was asked for
  ): Promise<boolean> => {
    const request = requests;
    if (request !== since && !shouldPlay) autoplay = false; // paused in the meantime

    try {
      // playing: false when there's no audio output, the song is ready for when there is
      const loaded = await send<{ duration: number; playing: boolean; version: number }>(
        autoplay ? "play_track" : "load_track",
        { path },
      );

      batch(() => {
        localVersion = loadedVersion = loaded.version;
        cancelDrag();
        setCurrentPath(path);
        setSongTitle(title || "Unknown");
        setArtistName(artist || "");
        setDuration(loaded.duration);
        setAlbumCover(coverUrl(cover) ?? defaultCover);
        setCurrentTime(0);
        // otherwise it already shows what the user pressed while this was loading
        if (request === requests) setIsPlaying(loaded.playing);
      });
      if (autoplay && !loaded.playing) tellNoOutput();
      return true;
    } catch (e) {
      console.error(`Failed to load ${path}:`, e);
      return false;
    }
  };

  // nothing left to play: silence the engine and clear the now-playing bar
  const reset = async () => {
    try {
      await send("stop_track");
    } catch (e) {
      console.error("Stop failed:", e);
    }
    batch(() => {
      loadedVersion = -1;
      cancelDrag();
      setCurrentPath(null);
      setSongTitle("Nothing playing");
      setArtistName("");
      setAlbumCover(defaultCover);
      setDuration(0);
      setCurrentTime(0);
      setIsPlaying(false);
    });
  };

  // the details of the song that's loaded were edited
  const showEdited = (title: string, artist: string, cover: string | null) =>
    batch(() => {
      setSongTitle(title);
      setArtistName(artist);
      setAlbumCover(coverUrl(cover) ?? defaultCover);
      setEdits((n) => n + 1);
    });

  const setVolumeLevel = async (val: number[]) => {
    setVolume(val);
    localStorage.setItem("volume", String(val[0]));
    clearTimeout(volumeTimer);
    if (val[0] > 0) {
      setIsMuted(false);
      // where it stays, and not everything that's passed on the way down to 0
      volumeTimer = window.setTimeout(() => (audibleVolume = val[0]), 500);
    }
    await applyVolume();
  };

  const toggleMute = async () => {
    // turned down to 0 is as silent as muted, so this makes it audible again
    if (volume()[0] === 0) return setVolumeLevel([audibleVolume]);
    setIsMuted(!isMuted());
    await applyVolume();
  };

  const skip = async (direction: "next" | "prev") => {
    const { queueStore } = await import("./queueStore");
    if (direction === "next") await queueStore.skipNext();
    else await queueStore.skipPrev();
  };

  // Called continuously during drag (live preview)
  const previewSeek = (seconds: number) => {
    setPreviewTime(seconds);
  };

  // The drag ends without seeking. Also when another song starts during it: the slider was let
  // go in the wrong song then
  const cancelDrag = () => {
    setPreviewTime(null);
    setIsDragging(false);
  };

  const seek = async (seconds: number) => {
    if (!currentPath()) return;

    // Immediately increment version so stale backend messages are ignored
    localVersion++;
    batch(() => {
      cancelDrag();
      setCurrentTime(seconds);
    });
    savePosition();

    const song = loadedVersion;
    try {
      // another song may be loading, this isn't meant for that one
      await send("seek_track", { seconds }, () => song === loadedVersion);
    } catch (err) {
      console.error("Seek failed:", err);
    }
  };

  return {
    // State
    isPlaying,
    volume,
    isMuted,
    songTitle,
    artistName,
    albumCover,
    duration,
    currentTime, // real backend time
    displayTime, // UI-facing time
    currentPath,
    isDragging,

    // Actions
    setIsDragging,
    togglePlay,
    setVolumeLevel,
    toggleMute,
    previewSeek,
    cancelDrag,
    seek,
    loadTrack,
    reset,
    showEdited,
    requests: () => requests,
    savedPosition,
    pauseAudio,
    resumeAudio,
    skip,
  };
}

export const playerStore = createRoot(createPlayerStore);
