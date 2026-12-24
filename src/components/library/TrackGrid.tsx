import { For } from "solid-js";
import { PlayFill, PauseFill } from "../icons";
import type { Track } from "../../types/library";
import { imageUrl } from "../../utils/image";

interface Props {
  tracks: Track[];
  // Passed as accessors so this component stays reactive to playback state changes
  currentPath: () => string | null;
  isPlaying: () => boolean;
  onTrackClick: (track: Track) => void;
  onContextMenu: (e: MouseEvent, track: Track) => void;
}

export default function TrackGrid(props: Props) {
  return (
    <div class="flex flex-wrap gap-4">
      <For each={props.tracks}>
        {(track) => (
          <button
            type="button"
            onClick={() => props.onTrackClick(track)}
            onContextMenu={(e) => props.onContextMenu(e, track)}
            class="flex flex-col group w-32 rounded-lg text-left cursor-pointer"
          >
            <div
              class={`w-32 h-32 rounded-lg bg-art overflow-hidden relative shadow-sm transition-shadow ${
                props.currentPath() === track.file_path ? "ring-2 ring-playing" : ""
              }`}
            >
              {track.thumbnail_base64 ? (
                <img
                  src={imageUrl(track.thumbnail_base64, track.thumbnail_mime)}
                  class="w-full h-full object-cover"
                />
              ) : (
                <div class="w-full h-full flex items-center justify-center bg-art">
                  <span class="text-3xl text-ink opacity-20 font-bold select-none">
                    {track.title ? track.title.charAt(0).toUpperCase() : "?"}
                  </span>
                </div>
              )}
              <div class={`absolute inset-0 flex items-center justify-center transition-opacity ${
                props.currentPath() === track.file_path
                  ? "bg-overlay opacity-100"
                  : "bg-overlay opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
              }`}>
                {props.currentPath() === track.file_path && props.isPlaying()
                  ? <PauseFill size={20} class="text-on-overlay" />
                  : <PlayFill size={20} class="text-on-overlay" />
                }
              </div>
            </div>

            <div class="mt-2 w-full">
              <h3 class={`font-medium truncate text-sm ${
                props.currentPath() === track.file_path
                  ? "text-playing"
                  : "text-ink"
              }`}>
                {track.title || "Unknown Title"}
              </h3>
              <p class="text-xs text-ink-muted truncate mt-0.5">
                {track.artist_name || "Unknown Artist"}
              </p>
            </div>
          </button>
        )}
      </For>
    </div>
  );
}