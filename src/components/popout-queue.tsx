import { For, Show } from "solid-js";
import { formatDuration } from "../utils/format";
import type { PopoutQueue, PopoutSong } from "../types/popout";

// What's next in the popout player: only names and lengths, a click plays the song
export default function PopoutQueueList(props: {
  queue: PopoutQueue;
  repeatsAll: boolean;
  isBeside: boolean; // next to the player instead of below it
  onPlay: (song: PopoutSong) => void;
}) {
  const hidden = () => props.queue.total - props.queue.songs.length;

  return (
    <section
      aria-label="Queue"
      class="relative flex flex-col border-line"
      classList={{
        "w-60 shrink-0 border-l": props.isBeside,
        "min-h-0 flex-1 border-t": !props.isBeside,
      }}
    >
      {/* beside the player it's below the buttons of the window */}
      <h2
        data-tauri-drag-region
        class="flex shrink-0 items-center px-4 text-xs font-semibold"
        classList={{ "h-10": props.isBeside, "h-9": !props.isBeside }}
      >
        Next up
      </h2>
      <Show
        when={props.queue.songs.length > 0}
        fallback={
          <p class="px-4 text-xs text-ink/80">
            {props.repeatsAll ? "End of queue: starts over from the top" : "Nothing after this song"}
          </p>
        }
      >
        <div class="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          <For each={props.queue.songs}>
            {(song) => (
              <button
                class="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left transition-colors
                  hover:bg-ink/10 focus-visible:-outline-offset-2"
                onClick={() => props.onPlay(song)}
              >
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-sm leading-tight font-medium">{song.title}</span>
                  <span class="block truncate text-xs text-ink/80">{song.artist}</span>
                </span>
                <span class="shrink-0 text-xs tabular-nums text-ink/80">
                  {formatDuration(song.durationMs)}
                </span>
              </button>
            )}
          </For>
          <Show when={hidden() > 0}>
            <p class="px-2 py-1.5 text-xs text-ink/80">and {hidden()} more</p>
          </Show>
        </div>
      </Show>
    </section>
  );
}
