import { For, Show, createSignal } from "solid-js";
import { GripVertical, ListX, Repeat, Repeat1, Shuffle } from "lucide-solid";
import { queueStore, type QueueTrack } from "../store/queueStore";

function formatDuration(ms: number) {
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? `${hours}:${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`
    : `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

const headerButton = "p-1.5 rounded-md transition-colors";
const inactive = "text-[var(--color-secondary)] hover:text-[var(--color-primary)]";
const active = "text-[var(--color-tertiary)]";

export default function QueueSidebar() {
  const {
    items,
    currentIndex,
    currentTrack,
    upcoming,
    history,
    repeatMode,
    shuffleEnabled,
    isOpen,
    setIsOpen,
    removeFromQueue,
    moveTrack,
    playAtIndex,
    clearQueue,
    toggleShuffle,
    cycleRepeat,
  } = queueStore;

  // indices are absolute positions in items()
  const [dragFrom, setDragFrom] = createSignal<number | null>(null);
  const [dragOver, setDragOver] = createSignal<number | null>(null);

  const upcomingStart = () => currentIndex() + 1;
  const upcomingDuration = () => upcoming().reduce((sum, t) => sum + t.duration_ms, 0);

  const endDrag = () => {
    setDragFrom(null);
    setDragOver(null);
  };

  const handleDrop = (target: number) => {
    const from = dragFrom();
    const item = from !== null ? items()[from] : undefined;
    if (item && from !== target) moveTrack(item.queue_item_id, target);
    endDrag();
  };

  return (
    <Show when={isOpen()}>
      <div class="flex flex-col h-full w-[360px] shrink-0 border-l border-[var(--color-muted)] overflow-hidden bg-[var(--color-surface)]">
        {/* Header */}
        <div class="flex items-center justify-between px-4 py-3 border-b border-[var(--color-muted)] shrink-0">
          <h2 class="text-sm font-semibold tracking-wide text-[var(--color-primary)]">Queue</h2>
          <div class="flex items-center gap-1">
            <button
              class={`${headerButton} ${shuffleEnabled() ? active : inactive}`}
              onClick={() => toggleShuffle()}
              aria-label={shuffleEnabled() ? "Turn shuffle off" : "Turn shuffle on"}
              title={shuffleEnabled() ? "Shuffle: on" : "Shuffle: off"}
            >
              <Shuffle size={16} />
            </button>
            <button
              class={`${headerButton} ${repeatMode() !== "none" ? active : inactive}`}
              onClick={() => cycleRepeat()}
              aria-label="Change repeat mode"
              title={`Repeat: ${repeatMode() === "one" ? "this song" : repeatMode() === "all" ? "queue" : "off"}`}
            >
              <Show when={repeatMode() === "one"} fallback={<Repeat size={16} />}>
                <Repeat1 size={16} />
              </Show>
            </button>
            <button
              class={`${headerButton} ${inactive} disabled:opacity-30 disabled:pointer-events-none`}
              onClick={() => clearQueue()}
              disabled={items().length <= (currentTrack() ? 1 : 0)}
              aria-label="Clear queue"
              title="Clear queue (keeps the song that's playing)"
            >
              <ListX size={16} />
            </button>
            <button
              class={`${headerButton} ${inactive}`}
              onClick={() => setIsOpen(false)}
              aria-label="Close queue"
            >
              ✕
            </button>
          </div>
        </div>

        <div class="flex-1 overflow-y-auto px-2 py-3">
          {/* Now playing */}
          <Show when={currentTrack()}>
            <div class="mb-4">
              <p class="text-xs font-medium text-[var(--color-secondary)] uppercase tracking-wide px-2 mb-2">
                Now playing
              </p>
              <TrackRow track={currentTrack()!} active />
            </div>
          </Show>

          {/* Up next, in play order */}
          <Show when={upcoming().length > 0}>
            <div class="flex items-baseline justify-between px-2 mb-2">
              <p class="text-xs font-medium text-[var(--color-secondary)] uppercase tracking-wide">
                Next up
              </p>
              <p class="text-[11px] text-[var(--color-secondary)]">
                {upcoming().length} {upcoming().length === 1 ? "song" : "songs"} ·{" "}
                {formatDuration(upcomingDuration())}
              </p>
            </div>
            <div class="flex flex-col">
              <For each={upcoming()}>
                {(track, i) => {
                  const position = () => upcomingStart() + i();
                  return (
                    <div
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer?.setData("text/plain", String(track.queue_item_id));
                        setDragFrom(position());
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragOver(position());
                      }}
                      onDragLeave={() => setDragOver(null)}
                      onDrop={(e) => {
                        e.preventDefault();
                        handleDrop(position());
                      }}
                      onDragEnd={endDrag}
                      class="rounded-md"
                      classList={{
                        "outline outline-1 outline-[var(--color-accent)]":
                          dragOver() === position() && dragFrom() !== position(),
                        "opacity-40": dragFrom() === position(),
                      }}
                    >
                      <TrackRow
                        track={track}
                        draggable
                        onClick={() => playAtIndex(position())}
                        onRemove={() => removeFromQueue(track.queue_item_id)}
                      />
                    </div>
                  );
                }}
              </For>
            </div>
          </Show>

          <Show when={currentTrack() && upcoming().length === 0}>
            <p class="text-xs text-[var(--color-secondary)] px-2 py-4">
              {repeatMode() === "all"
                ? "End of queue: starts over from the top."
                : "Nothing after this song."}
            </p>
          </Show>

          {/* Empty state */}
          <Show when={items().length === 0}>
            <div class="flex flex-col items-center justify-center text-center py-16 px-6 gap-1">
              <p class="text-sm text-[var(--color-secondary)]">Queue is empty</p>
              <p class="text-xs text-[var(--color-secondary)]">
                Play a song, or right-click one and choose "Add to queue".
              </p>
            </div>
          </Show>

          {/* History, most recent first */}
          <Show when={history().length > 0}>
            <details class="mt-4 group">
              <summary class="text-xs font-medium text-[var(--color-secondary)] uppercase tracking-wide px-2 mb-2 cursor-pointer select-none list-none">
                Previously played ({history().length})
              </summary>
              <div class="flex flex-col mt-1">
                <For each={[...history()].reverse()}>
                  {(track, i) => {
                    const position = () => currentIndex() - 1 - i();
                    return (
                      <TrackRow
                        track={track}
                        dimmed
                        onClick={() => playAtIndex(position())}
                        onRemove={() => removeFromQueue(track.queue_item_id)}
                      />
                    );
                  }}
                </For>
              </div>
            </details>
          </Show>
        </div>
      </div>
    </Show>
  );
}

function TrackRow(props: {
  track: QueueTrack;
  active?: boolean;
  dimmed?: boolean;
  draggable?: boolean;
  onClick?: () => void;
  onRemove?: () => void;
}) {
  const cover = () =>
    props.track.thumbnail_base64
      ? `data:${props.track.thumbnail_mime};base64,${props.track.thumbnail_base64}`
      : "https://media.tenor.com/ifD1GaekwpoAAAAi/uma-musume-agnes-tachyon.gif";

  return (
    <div
      class="group/row flex items-center gap-3 px-2 py-2 rounded-md transition-colors hover:bg-[var(--color-muted)]"
      classList={{
        "bg-[var(--color-card)]": props.active,
        "cursor-pointer": !!props.onClick,
      }}
      onClick={props.onClick}
    >
      <Show when={props.draggable}>
        <GripVertical
          size={14}
          class="-ml-1 shrink-0 text-[var(--color-secondary)] opacity-0 group-hover/row:opacity-100 cursor-grab"
        />
      </Show>
      <img
        src={cover()}
        class="w-10 h-10 rounded object-cover shrink-0"
        classList={{ "opacity-50": props.dimmed }}
      />
      <div class="flex-1 min-w-0">
        <p
          class="text-sm truncate"
          classList={{ "font-medium": props.active }}
          style={{
            color: props.active
              ? "var(--color-tertiary)"
              : props.dimmed
                ? "var(--color-secondary)"
                : "var(--color-content)",
          }}
        >
          {props.track.title}
        </p>
        <p class="text-xs text-[var(--color-secondary)] truncate">{props.track.artist_name}</p>
      </div>
      <span class="text-xs text-[var(--color-secondary)] shrink-0">
        {formatDuration(props.track.duration_ms)}
      </span>
      <Show when={props.onRemove}>
        <button
          class="opacity-0 group-hover/row:opacity-100 text-[var(--color-secondary)] hover:text-[var(--color-primary)] transition-opacity shrink-0 p-1"
          onClick={(e) => {
            e.stopPropagation();
            props.onRemove?.();
          }}
          aria-label="Remove from queue"
        >
          ✕
        </button>
      </Show>
    </div>
  );
}
