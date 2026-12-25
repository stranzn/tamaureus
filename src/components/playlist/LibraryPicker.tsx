import { For, Show } from "solid-js";
import { MagnifyingGlass, Plus } from "../icons";
import ThumbCell from "./ThumbCell";

interface Props {
  tracks: any[];
  searchQuery: string;
  onSearchChange: (v: string) => void;
  onAdd: (track: any) => void;
}

export default function LibraryPicker(props: Props) {
  return (
    <div class="relative flex-1 flex flex-col min-w-0 min-h-0 px-5 py-4">
      <p class="text-sm font-semibold text-ink mb-3 shrink-0">
        Your library
      </p>

      <div class="relative mb-3 shrink-0">
        <input
          type="text"
          placeholder="Search songs"
          aria-label="Search songs"
          class="w-full h-10 pl-3 pr-9 text-sm rounded-lg bg-field border border-line-strong text-ink focus:outline-none focus:border-accent transition-colors"
          value={props.searchQuery}
          onInput={(e) => props.onSearchChange(e.currentTarget.value)}
        />
        <MagnifyingGlass
          size={16}
          class="absolute right-3 top-1/2 -translate-y-1/2 text-ink-muted pointer-events-none"
        />
      </div>

      <div class="flex-1 overflow-y-auto space-y-px pr-1">
        <Show
          when={props.tracks.length > 0}
          fallback={
            <p class="text-sm text-ink-muted text-center mt-10">
              {props.searchQuery.trim() ? "No songs found" : "Every song is already in this playlist"}
            </p>
          }
        >
          <For each={props.tracks}>
            {(track) => (
              <button
                onclick={() => props.onAdd(track)}
                class="w-full group flex items-center gap-3 px-2 py-2 rounded-lg hover:bg-raised transition-colors text-left"
              >
                <ThumbCell
                  thumbnail_base64={track.thumbnail_base64}
                  thumbnail_mime={track.thumbnail_mime}
                  title={track.title}
                />
                <div class="flex-1 min-w-0">
                  <p class="text-sm font-medium text-ink truncate">
                    {track.title || "Unknown Title"}
                  </p>
                  <p class="text-xs text-ink-muted truncate">
                    {track.artist_name || "Unknown Artist"}
                  </p>
                </div>
                <Plus
                  size={16}
                  class="text-ink-muted group-hover:text-accent transition-colors shrink-0"
                />
              </button>
            )}
          </For>
        </Show>
      </div>
    </div>
  );
}