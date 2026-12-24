import { For, Show, createSignal, onCleanup, onMount } from "solid-js";
import { PlayFill } from "../icons";
import { queueStore, type QueueTrack } from "../../store/queueStore";
import { formatDuration } from "../../utils/format";
import defaultCover from "../../assets/default-cover.gif";
import { imageUrl } from "../../utils/image";

const ROW_HEIGHT = 52; // h-13
const STACKED_ROWS = 3;

// The next songs, as many as fit in the height that's left beside the cover, but at least one.
// stacked: it's below the cover instead, where nothing limits the height
export default function UpNext(props: { stacked: boolean }) {
  const { currentIndex, upcoming, repeatMode, playAtIndex } = queueStore;

  let list!: HTMLDivElement;
  const [fitting, setFitting] = createSignal(0);

  onMount(() => {
    const observer = new ResizeObserver(() =>
      setFitting(Math.floor(list.clientHeight / ROW_HEIGHT)),
    );
    observer.observe(list);
    onCleanup(() => observer.disconnect());
  });

  const rows = () => upcoming().slice(0, props.stacked ? STACKED_ROWS : fitting());

  return (
    <section class="mt-5 flex flex-1 flex-col border-t border-ink/20 pt-4">
      <h2 class="mb-1.5 text-sm font-semibold text-ink">Up next</h2>
      <div ref={list} class="relative min-h-13 flex-1">
        {/* absolute: the songs shown must not decide the height they have to fit in */}
        <div classList={{ "absolute inset-0": !props.stacked }}>
          <For each={rows()}>
            {(track, i) => (
              <UpNextRow track={track} onPlay={() => playAtIndex(currentIndex() + 1 + i())} />
            )}
          </For>
          <Show when={upcoming().length === 0}>
            <p class="text-sm text-ink/80">
              {repeatMode() === "all"
                ? "End of queue: starts over from the top"
                : "Nothing after this song"}
            </p>
          </Show>
        </div>
      </div>
    </section>
  );
}

function UpNextRow(props: { track: QueueTrack; onPlay: () => void }) {
  const cover = () =>
    props.track.thumbnail_base64
      ? imageUrl(props.track.thumbnail_base64, props.track.thumbnail_mime)
      : defaultCover;

  return (
    <button
      onClick={props.onPlay}
      aria-label={`Play ${props.track.title}`}
      // as wide as the text above it, with the hover background sticking out on both sides
      class="group/row -mx-2 flex h-13 w-[calc(100%+1rem)] items-center gap-3 rounded-lg px-2 text-left
        transition-colors hover:bg-ink/10"
    >
      <span class="relative size-10 shrink-0 overflow-hidden rounded-md">
        <img src={cover()} alt="" class="size-full object-cover" />
        <span
          class="absolute inset-0 flex items-center justify-center bg-overlay text-on-overlay opacity-0
            transition-opacity group-hover/row:opacity-100 group-focus-visible/row:opacity-100"
        >
          <PlayFill size={16} />
        </span>
      </span>
      <span class="min-w-0 flex-1">
        <span class="block truncate text-sm font-medium text-ink">{props.track.title}</span>
        <span class="block truncate text-xs text-ink/80">
          {props.track.artist_name || "Unknown Artist"}
        </span>
      </span>
      <span class="text-xs tabular-nums text-ink/80">{formatDuration(props.track.duration_ms)}</span>
    </button>
  );
}
