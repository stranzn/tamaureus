import { createEffect, createRoot, createSignal, on, onCleanup } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { queueStore } from "./queueStore";

// Waveforms of the songs played since the app was opened. The backend saves them: only the
// first time a song plays does it have to read the whole file, which takes a moment
function createWaveformStore() {
  const [waveforms, setWaveforms] = createSignal<ReadonlyMap<number, number[]>>(new Map());
  const failed = new Set<number>(); // not tried again until the app restarts

  const load = async (trackId: number) => {
    if (waveforms().has(trackId) || failed.has(trackId)) return;
    try {
      const peaks = await invoke<number[]>("get_waveform", { trackId });
      setWaveforms((prev) => new Map(prev).set(trackId, peaks));
    } catch (e) {
      failed.add(trackId); // the seek bar stays a plain line
      console.error("Failed to load the waveform:", e);
    }
  };

  const nextTrackId = () => queueStore.upcoming()[0]?.track_id;

  createEffect(
    on([() => queueStore.currentTrack()?.track_id, nextTrackId], ([current, next]) => {
      if (current === undefined) return;
      // waits a moment, so skipping through songs doesn't make one for each of them
      const timer = setTimeout(async () => {
        await load(current);
        if (next !== undefined) await load(next); // then it's there when that song starts
      }, 300);
      onCleanup(() => clearTimeout(timer));
    }),
  );

  // of the current song, 0-255; undefined while there is none
  const currentPeaks = () => {
    const id = queueStore.currentTrack()?.track_id;
    return id === undefined ? undefined : waveforms().get(id);
  };

  return { currentPeaks };
}

export const waveformStore = createRoot(createWaveformStore);
