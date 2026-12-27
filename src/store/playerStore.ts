import { createSignal, createEffect, createMemo, createRoot, on, onCleanup } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { message } from "@tauri-apps/plugin-dialog";
import defaultCover from "../assets/default-cover.gif";
import { imageUrl } from "../utils/image";


const coverUrl = (base64: string | null | undefined, mime: string | null | undefined) =>
  base64 ? imageUrl(base64, mime) : defaultCover;

// slider position (0-100) to signal strength (0-1). Hearing isn't linear: a quarter of the
// signal still sounds about half as loud, so a straight conversion is loud right from the
// start. Cubing it makes the slider feel even
const toGain = (percent: number) => (percent / 100) ** 3;

// the volume from last time, or halfway if there is none
const savedVolume = () => {
  const saved = parseFloat(localStorage.getItem("volume") ?? "");
  return saved >= 0 && saved <= 100 ? saved : 50;
};

const NO_OUTPUT = "No audio output"; // same as in engine.rs

function tellNoOutput() {
  void message("Connect headphones or speakers, and press play again.", {
    title: "There's nothing to play this on",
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

  const [songTitle, setSongTitle] = createSignal("Nothing playing");
  const [artistName, setArtistName] = createSignal("");
  const [albumCover, setAlbumCover] = createSignal(defaultCover);

  // Goes up with every load and seek, here and in the backend, so late updates from before
  // that are ignored
  let localVersion = 0;
  let loadedVersion = -1; // of the song that's loaded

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
    const unlisten = await listen<null>("playback_interrupted", () => setIsPlaying(false));
    onCleanup(() => unlisten());
  };

  // media keys, and the buttons in the system's "now playing". See media_controls.rs
  const setupMediaControls = async () => {
    const unlisten = await listen<[string, number]>("media_control", ({ payload }) => {
      const [action, seconds] = payload;
      const limit = (time: number) => Math.max(0, Math.min(time, duration()));

      if (action === "play" && !isPlaying()) togglePlay();
      else if (action === "pause" && isPlaying()) togglePlay();
      else if (action === "toggle") togglePlay();
      else if (action === "next") skip("next");
      else if (action === "previous") skip("prev");
      else if (action === "seek") seek(limit(seconds));
      else if (action === "seek_by") seek(limit(currentTime() + seconds));
    });
    onCleanup(() => unlisten());
  };

  // tells the system which song it is, also after its details were edited
  createEffect(
    on([currentPath, songTitle, artistName, albumCover], ([path]) => {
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

  const togglePlay = async () => {
    if (!currentPath()) return;
    const shouldPlay = !isPlaying();

    try {
      if (shouldPlay) {
        await invoke("resume");
      } else {
        await invoke("pause");
      }
      setIsPlaying(shouldPlay);
    } catch (e) {
      console.error("Playback toggle failed:", e);
      if (e === NO_OUTPUT) tellNoOutput();
    }
  };

  // loads a song into the audio engine; `autoplay` false = load it paused (e.g. on startup).
  // returns false when the file couldn't be opened/decoded (moved, deleted, corrupt)
  const loadTrack = async (
    path: string,
    title: string,
    artist: string,
    thumbnailBase64: string | null,
    thumbnailMime: string | null,
    autoplay = true,
  ): Promise<boolean> => {
    try {
      // playing: false when there's no audio output, the song is ready for when there is
      const loaded = await invoke<{ duration: number; playing: boolean; version: number }>(
        autoplay ? "play_track" : "load_track",
        { path },
      );

      localVersion = loadedVersion = loaded.version;
      cancelDrag();

      setCurrentPath(path);
      setSongTitle(title || "Unknown");
      setArtistName(artist || "");
      setDuration(loaded.duration);
      setAlbumCover(coverUrl(thumbnailBase64, thumbnailMime));
      setCurrentTime(0);
      setIsPlaying(loaded.playing);
      if (autoplay && !loaded.playing) tellNoOutput();
      return true;
    } catch (e) {
      console.error(`Failed to load ${path}:`, e);
      return false;
    }
  };

  const loadAndPlay = (
    path: string,
    title: string,
    artist: string,
    thumbnailBase64: string | null,
    thumbnailMime: string | null,
  ) => loadTrack(path, title, artist, thumbnailBase64, thumbnailMime, true);

  // nothing left to play: silence the engine and clear the now-playing bar
  const reset = async () => {
    try {
      await invoke("stop_track");
    } catch (e) {
      console.error("Stop failed:", e);
    }
    loadedVersion = -1;
    cancelDrag();
    setCurrentPath(null);
    setSongTitle("Nothing playing");
    setArtistName("");
    setAlbumCover(defaultCover);
    setDuration(0);
    setCurrentTime(0);
    setIsPlaying(false);
  };

  const pauseAudio = async () => {
    try {
      await invoke("pause");
      setIsPlaying(false);
    } catch (e) {
      console.error("Pause failed:", e);
    }
  };

  const resumeAudio = async () => {
    try {
      await invoke("resume");
      setIsPlaying(true);
    } catch (e) {
      console.error("Resume failed:", e);
      if (e === NO_OUTPUT) tellNoOutput();
    }
  };

  const setVolumeLevel = async (val: number[]) => {
    setVolume(val);
    localStorage.setItem("volume", String(val[0]));
    if (val[0] > 0) setIsMuted(false);
    await applyVolume();
  };

  const toggleMute = async () => {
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

  // Called when user releases the slider (commit)
  const commitSeek = async (seconds: number) => {
    if (!currentPath()) return;

    setPreviewTime(null); // stop preview → show real time again
    setIsDragging(false);

    // Immediately increment version so stale backend messages are ignored
    localVersion++;
    setCurrentTime(seconds);

    try {
      await invoke("seek_track", { seconds });
    } catch (err) {
      console.error("Seek failed:", err);
    }
  };

  // For programmatic seeking (keyboard, buttons, etc) — no preview needed
  const seek = async (seconds: number) => {
    if (!currentPath()) return;

    localVersion++;
    setCurrentTime(seconds);
    setPreviewTime(null);

    try {
      await invoke("seek_track", { seconds });
    } catch (err) {
      console.error("Programmatic seek failed:", err);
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

    // setters
    setCurrentPath,
    setSongTitle,
    setArtistName,
    setAlbumCover,
    setDuration,
    setIsPlaying,

    // Actions
    setIsDragging,
    togglePlay,
    setVolumeLevel,
    toggleMute,
    previewSeek,
    commitSeek,
    cancelDrag,
    seek,
    loadTrack,
    loadAndPlay,
    reset,
    pauseAudio,
    resumeAudio,
    skip,
  };
}

export const playerStore = createRoot(createPlayerStore);
