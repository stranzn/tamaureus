import { For, Show } from "solid-js";
import { PlayFill, PauseFill } from "../icons";
import type { Track } from "../../types/library";
import { formatDuration } from "../../utils/format";
import { imageUrl } from "../../utils/image";

interface Props {
  tracks: Track[];
  columns?: boolean; // up to 3 songs next to each other, as many as fit
  // Passed as accessors so this component stays reactive to playback state changes
  currentPath: () => string | null;
  isPlaying: () => boolean;
  onTrackClick: (track: Track) => void;
  onContextMenu: (e: MouseEvent, track: Track) => void;
}

export default function TrackList(props: Props) {
  return (
    <div class="@container">
      <div class="grid gap-x-4" classList={{ "@lg:grid-cols-2 @2xl:grid-cols-3": props.columns }}>
        <For each={props.tracks}>
          {(track) => (
            <button
              type="button"
              onClick={() => props.onTrackClick(track)}
              onContextMenu={(e) => props.onContextMenu(e, track)}
              class={`flex items-center gap-3 w-full min-w-0 text-left px-2 py-1.5 rounded-lg cursor-pointer group transition-colors ${
                props.currentPath() === track.file_path
                  ? "bg-playing-soft"
                  : "hover:bg-raised"
              }`}
            >
              {/* Thumbnail */}
              <div class="relative flex-shrink-0 w-10 h-10 rounded-md overflow-hidden bg-art">
                {track.thumbnail_base64 ? (
                  <img
                    src={imageUrl(track.thumbnail_base64, track.thumbnail_mime)}
                    class="w-full h-full object-cover"
                  />
                ) : (
                  <div class="w-full h-full flex items-center justify-center">
                    <span class="text-sm font-bold text-ink opacity-20 select-none">
                      {track.title ? track.title.charAt(0).toUpperCase() : "?"}
                    </span>
                  </div>
                )}
                <div class={`absolute inset-0 flex items-center justify-center bg-overlay transition-opacity ${
                  props.currentPath() === track.file_path
                    ? "opacity-100"
                    : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
                }`}>
                  {props.currentPath() === track.file_path && props.isPlaying()
                    ? <PauseFill size={12} class="text-on-overlay" />
                    : <PlayFill size={12} class="text-on-overlay" />
                  }
                </div>
              </div>

              {/* Track info */}
              <div class="flex-1 min-w-0">
                <p class={`text-sm font-medium truncate leading-tight ${
                  props.currentPath() === track.file_path
                    ? "text-playing"
                    : "text-ink"
                }`} title={track.title}>
                  {track.title || "Unknown Title"}
                </p>
                <p class="text-xs text-ink-muted truncate mt-0.5">
                  {track.artist_name || "Unknown Artist"}
                </p>
              </div>

              <Show when={track.duration_ms > 0}>
                <span class="shrink-0 text-xs text-ink-muted tabular-nums">
                  {formatDuration(track.duration_ms)}
                </span>
              </Show>
            </button>
          )}
        </For>
      </div>
    </div>
  );
}