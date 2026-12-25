import { For, Show, createEffect, createSignal } from "solid-js";
import { DotsSixVertical, Broom, Repeat, RepeatOnce, Shuffle, X } from "./icons";
import { queueStore, type QueueTrack } from "../store/queueStore";
import { formatDuration } from "../utils/format";
import { onActivate } from "../utils/keyboard";
import defaultCover from "../assets/default-cover.gif";
import { imageUrl } from "../utils/image";

const headerButton = "p-1.5 rounded-md transition-colors";
const inactive = "text-ink-muted hover:text-ink";
const active = "text-accent";

const PAGE_SIZE = 20; // songs shown at first in each list, and added by "Show more"

const DEFAULT_WIDTH = 360;
const MIN_WIDTH = 260;
const MAX_WIDTH = 640;
const REST_WIDTH = 432; // always left for the menu and the page

const maxWidth = () => Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, window.innerWidth - REST_WIDTH));
const clampWidth = (width: number) => Math.round(Math.min(maxWidth(), Math.max(MIN_WIDTH, width)));

const loadWidth = () => {
  const saved = parseFloat(localStorage.getItem("queueWidth") ?? "");
  return saved >= MIN_WIDTH && saved <= MAX_WIDTH ? saved : DEFAULT_WIDTH;
};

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

  // what the user chose. It's shown narrower while the window has no room for it
  const [width, setWidth] = createSignal(loadWidth());
  const [isResizing, setIsResizing] = createSignal(false);
  let sidebar!: HTMLDivElement;

  const saveWidth = () => localStorage.setItem("queueWidth", String(width()));

  const startResize = (e: PointerEvent & { currentTarget: HTMLDivElement }) => {
    if (e.button !== 0) return;
    e.preventDefault(); // no text selection
    const handle = e.currentTarget;
    const startX = e.clientX;
    const startWidth = sidebar.offsetWidth;
    handle.setPointerCapture(e.pointerId); // keeps following the mouse outside the handle
    setIsResizing(true);

    const move = (e: PointerEvent) => {
      if (e.clientX !== startX) setWidth(clampWidth(startWidth + startX - e.clientX));
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener(
      "lostpointercapture", // released or cancelled
      () => {
        handle.removeEventListener("pointermove", move);
        setIsResizing(false);
        saveWidth();
      },
      { once: true },
    );
  };

  const resizeWithKeys = (e: KeyboardEvent) => {
    const step = { ArrowLeft: 20, ArrowRight: -20 }[e.key];
    if (!step) return;
    e.preventDefault();
    setWidth(clampWidth(sidebar.offsetWidth + step));
    saveWidth();
  };

  const resetWidth = () => {
    setWidth(DEFAULT_WIDTH);
    saveWidth();
  };

  // how many songs of each list are shown. The queue itself always has all of them
  const [upcomingShown, setUpcomingShown] = createSignal(PAGE_SIZE);
  const [historyShown, setHistoryShown] = createSignal(PAGE_SIZE);

  // back to short lists the next time the queue is opened
  createEffect(() => {
    if (isOpen()) return;
    setUpcomingShown(PAGE_SIZE);
    setHistoryShown(PAGE_SIZE);
  });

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
      <div
        ref={sidebar}
        class="relative flex flex-col h-full shrink-0 border-l border-line overflow-hidden bg-canvas"
        style={{ width: `min(${width()}px, max(${MIN_WIDTH}px, 100vw - ${REST_WIDTH}px))` }}
      >
        {/* Drag the left edge to resize */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize queue"
          aria-valuenow={width()}
          aria-valuemin={MIN_WIDTH}
          aria-valuemax={MAX_WIDTH}
          tabIndex={0}
          title="Drag to resize, double-click to reset"
          class="absolute inset-y-0 left-0 z-10 w-1.5 border-l-2 cursor-col-resize touch-none transition-colors
            outline-none hover:border-accent focus-visible:border-accent"
          classList={{ "border-accent": isResizing(), "border-transparent": !isResizing() }}
          onPointerDown={startResize}
          onKeyDown={resizeWithKeys}
          onDblClick={resetWidth}
        />

        {/* Header */}
        <div class="flex items-center justify-between px-4 py-3 border-b border-line shrink-0">
          <h2 class="text-sm font-semibold text-ink">Queue</h2>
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
                <RepeatOnce size={16} />
              </Show>
            </button>
            <button
              class={`${headerButton} ${inactive} disabled:opacity-30 disabled:pointer-events-none`}
              onClick={() => clearQueue()}
              disabled={items().length <= (currentTrack() ? 1 : 0)}
              aria-label="Clear queue"
              title="Clear queue (keeps the song that's playing)"
            >
              <Broom size={16} />
            </button>
            <button
              class={`${headerButton} ${inactive}`}
              onClick={() => setIsOpen(false)}
              aria-label="Close queue"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div class="flex-1 overflow-y-auto px-2 py-3">
          {/* Now playing */}
          <Show when={currentTrack()}>
            <div class="mb-4">
              <p class="text-xs font-semibold text-ink px-2 mb-2">
                Now playing
              </p>
              <TrackRow track={currentTrack()!} active />
            </div>
          </Show>

          {/* Up next, in play order */}
          <Show when={upcoming().length > 0}>
            <div class="flex items-baseline justify-between px-2 mb-2">
              <p class="text-xs font-semibold text-ink">
                Next up
              </p>
              <p class="text-xs text-ink-muted">
                {upcoming().length} {upcoming().length === 1 ? "song" : "songs"} ·{" "}
                {formatDuration(upcomingDuration())}
              </p>
            </div>
            <div class="flex flex-col">
              <For each={upcoming().slice(0, upcomingShown())}>
                {(track, i) => {
                  const position = () => upcomingStart() + i();
                  return (
                    <div
                      draggable="true" // a bare draggable has no value, which means not draggable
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
                      // padding instead of a gap between the cards, so there's no spot between
                      // them where a dropped song goes nowhere
                      class="py-0.5 rounded-lg"
                      classList={{
                        "outline outline-1 outline-accent":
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
            <ShowMore
              hidden={upcoming().length - upcomingShown()}
              onClick={() => setUpcomingShown((n) => n + PAGE_SIZE)}
            />
          </Show>

          <Show when={currentTrack() && upcoming().length === 0}>
            <p class="text-xs text-ink-muted px-2 py-4">
              {repeatMode() === "all"
                ? "End of queue: starts over from the top"
                : "Nothing after this song"}
            </p>
          </Show>

          {/* Empty state */}
          <Show when={items().length === 0}>
            <div class="flex flex-col items-center justify-center text-center py-16 px-6 gap-1">
              <p class="text-sm text-ink-muted">Queue is empty</p>
              <p class="text-xs text-ink-muted">
                Play a song, or right-click one and choose "Add to queue".
              </p>
            </div>
          </Show>

          {/* History, most recent first */}
          <Show when={history().length > 0}>
            <details class="mt-4 group">
              <summary class="text-xs font-semibold text-ink px-2 mb-2 cursor-pointer select-none list-none">
                Previously played ({history().length})
              </summary>
              <div class="flex flex-col gap-1 mt-1">
                <For each={[...history()].reverse().slice(0, historyShown())}>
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
              <ShowMore
                hidden={history().length - historyShown()}
                onClick={() => setHistoryShown((n) => n + PAGE_SIZE)}
              />
            </details>
          </Show>
        </div>
      </div>
    </Show>
  );
}

function ShowMore(props: { hidden: number; onClick: () => void }) {
  return (
    <Show when={props.hidden > 0}>
      <button
        class="w-full mt-1 py-2 rounded-lg text-xs font-medium text-ink-muted hover:text-ink hover:bg-raised transition-colors"
        onClick={props.onClick}
      >
        Show {Math.min(PAGE_SIZE, props.hidden)} more
      </button>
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
      ? imageUrl(props.track.thumbnail_base64, props.track.thumbnail_mime)
      : null;

  const mutedText = () => (cover() ? "text-on-cover-tint/80" : "text-ink-muted");

  return (
    // content-visibility: cards that are scrolled out of view aren't drawn, as blurring
    // hundreds of covers would be slow
    <div
      class="group/row relative isolate flex items-center gap-2.5 px-2 py-1.5 rounded-lg overflow-hidden
        transition-shadow [content-visibility:auto] [contain-intrinsic-size:auto_48px]"
      classList={{
        "bg-art": !cover(),
        "ring-2 ring-playing": props.active,
        "hover:ring-1 hover:ring-line-strong": !props.active,
        "opacity-60 hover:opacity-100": props.dimmed,
        "cursor-pointer": !!props.onClick,
      }}
      role={props.onClick ? "button" : undefined}
      tabIndex={props.onClick ? 0 : undefined}
      onClick={props.onClick}
      onKeyDown={(e) => props.onClick && onActivate(e, props.onClick)}
    >
      {/* The cover again, blurred and tinted with the theme. Larger than the card, as a blur fades out at
          its edges */}
      <Show when={cover()}>
        {(src) => (
          <div class="absolute inset-0 -z-10 pointer-events-none" aria-hidden="true">
            <img
              src={src()}
              alt=""
              class="absolute -inset-5 size-[calc(100%+2.5rem)] max-w-none object-cover
                row-backdrop"
            />
            <div class="absolute inset-0 bg-cover-tint" />
          </div>
        )}
      </Show>

      <div class="relative size-9 shrink-0 rounded-md overflow-hidden">
        <img
          src={cover() ?? defaultCover}
          alt=""
          draggable={false} // drags the whole card instead of only the picture
          class="size-full object-cover"
        />
        <Show when={props.draggable}>
          <div
            class="absolute inset-0 flex items-center justify-center bg-overlay text-on-overlay
              opacity-0 group-hover/row:opacity-100 transition-opacity cursor-grab"
          >
            <DotsSixVertical size={16} />
          </div>
        </Show>
      </div>

      <div class="flex-1 min-w-0">
        <p
          class={`text-sm truncate ${props.active ? "font-semibold" : "font-medium"} ${
            cover() ? "text-on-cover-tint" : props.active ? "text-playing" : "text-ink"
          }`}
        >
          {props.track.title}
        </p>
        <p class={`text-xs truncate ${mutedText()}`}>{props.track.artist_name}</p>
      </div>

      {/* The remove button takes the place of the duration on hover */}
      <div class="relative flex items-center justify-end shrink-0 min-w-6">
        <span
          class={`text-xs tabular-nums transition-opacity ${mutedText()}`}
          classList={{
            "group-hover/row:opacity-0 group-focus-within/row:opacity-0": !!props.onRemove,
          }}
        >
          {formatDuration(props.track.duration_ms)}
        </span>
        <Show when={props.onRemove}>
          <button
            class={`absolute -right-1 p-1.5 rounded-md opacity-0 group-hover/row:opacity-100
              focus-visible:opacity-100 transition-opacity ${
                cover()
                  ? "text-on-cover-tint hover:bg-cover-tint"
                  : "text-ink-muted hover:text-ink hover:bg-raised"
              }`}
            onClick={(e) => {
              e.stopPropagation();
              props.onRemove?.();
            }}
            aria-label="Remove from queue"
            title="Remove from queue"
          >
            <X size={16} />
          </button>
        </Show>
      </div>
    </div>
  );
}
