import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { createStore } from "solid-js/store";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import ArtBackdrop from "./art-backdrop";
import { DotsSixVertical, X } from "./icons";
import Controls, { PlayButtons } from "./player_components/controls";
import { ScrollingTitle } from "./player_components/song-info";
import PopoutQueueList from "./popout-queue";
import PopoutSettings from "./popout-settings";
import defaultCover from "../assets/default-cover.gif";
import { blurredCover, showQueue } from "../store/popoutSettings";
import { onSpace } from "../utils/keyboard";
import { isMac } from "../utils/platform";
import {
  POPOUT_CONTROL,
  POPOUT_QUEUE,
  POPOUT_READY,
  POPOUT_STATE,
  type PopoutControl,
  type PopoutQueue,
  type PopoutState,
} from "../types/popout";

const send = (...control: PopoutControl) =>
  void emitTo("main", POPOUT_CONTROL, control).catch((e) =>
    console.error("Controlling the player failed:", e),
  );

// How everything is arranged, which depends on how high the window is
//   small    one row: the cover, the song and the main buttons
//   medium   the cover next to all controls
//   large    the cover above all controls
type Size = "small" | "medium" | "large";

const sizeNow = (): Size =>
  window.innerHeight < 140 ? "small" : window.innerHeight < 300 ? "medium" : "large";

// where the queue fits: next to the player in a wide window, below it in a high one
const queueRoomNow = () => {
  if (window.innerWidth >= 680 && window.innerHeight >= 200) return "beside";
  return window.innerHeight >= 600 ? "below" : null;
};

// only there while the mouse is over the popout, with Tab, or while what it opened is open
const windowButton = `rounded-md p-1.5 text-ink/80 opacity-0 transition group-hover/popout:opacity-100
  focus-visible:opacity-100 aria-expanded:opacity-100`;

// A window without a frame has nothing to grab. The corners come last, on top of the edges
const EDGES = [
  ["North", "inset-x-0 top-0 h-1.5 cursor-ns-resize"],
  ["South", "inset-x-0 bottom-0 h-1.5 cursor-ns-resize"],
  ["West", "inset-y-0 left-0 w-1.5 cursor-ew-resize"],
  ["East", "inset-y-0 right-0 w-1.5 cursor-ew-resize"],
  ["NorthWest", "top-0 left-0 size-3 cursor-nwse-resize"],
  ["SouthEast", "right-0 bottom-0 size-3 cursor-nwse-resize"],
  ["NorthEast", "top-0 right-0 size-3 cursor-nesw-resize"],
  ["SouthWest", "bottom-0 left-0 size-3 cursor-nesw-resize"],
] as const;

function ResizeEdges() {
  return (
    <For each={EDGES}>
      {([direction, position]) => (
        <div
          class={`absolute z-20 ${position}`}
          onMouseDown={(e) => {
            if (e.button === 0) void getCurrentWindow().startResizeDragging(direction);
          }}
        />
      )}
    </For>
  );
}

// The place to grab the window, with the same dots as a song in the queue. On top of a large
// window, and on the left of the others
function Grip(props: { isLarge: boolean }) {
  return (
    <div
      data-tauri-drag-region
      class="flex shrink-0 cursor-grab items-center justify-center text-ink/80 transition-colors
        hover:text-ink active:cursor-grabbing"
      classList={{
        "absolute inset-x-0 top-0 h-10": props.isLarge,
        "relative h-full w-7": !props.isLarge,
      }}
      title="Move"
    >
      {/* only the box itself moves the window, not what's in it */}
      <DotsSixVertical
        size={18}
        class={`pointer-events-none ${props.isLarge ? "rotate-90" : ""}`}
      />
    </div>
  );
}

// Besides the grip, everything that isn't a button or a slider also moves it
export default function PopoutPlayer() {
  const [state, setState] = createStore<PopoutState>({
    title: "Nothing playing",
    artist: "",
    cover: defaultCover,
    isPlaying: false,
    time: 0,
    duration: 0,
    shuffle: false,
    repeat: "none",
  });
  const [preview, setPreview] = createSignal<number | null>(null); // during a drag
  const [isDragging, setIsDragging] = createSignal(false);

  const [size, setSize] = createSignal(sizeNow());
  const isSmall = () => size() === "small";
  const isLarge = () => size() === "large";
  const [queueRoom, setQueueRoom] = createSignal(queueRoomNow());
  const updateSize = () => {
    setSize(sizeNow());
    setQueueRoom(queueRoomNow());
  };
  const [queue, setQueue] = createSignal<PopoutQueue>({ songs: [], total: 0 });
  const isBelow = () => showQueue() && queueRoom() === "below";
  window.addEventListener("resize", updateSize);
  onCleanup(() => window.removeEventListener("resize", updateSize));

  const cancelDrag = () => {
    setPreview(null);
    setIsDragging(false);
  };

  const seek = (seconds: number) => {
    cancelDrag();
    setState("time", seconds); // right away, and not once the main window answers
    send("seek", seconds);
  };

  onMount(() => {
    const listening = listen<PopoutState>(POPOUT_STATE, ({ payload }) => {
      // another song started during the drag, it isn't meant for that one
      if (payload.title !== state.title || payload.duration !== state.duration) cancelDrag();
      setState(payload);
    });
    const listeningToQueue = listen<PopoutQueue>(POPOUT_QUEUE, ({ payload }) => setQueue(payload));
    void Promise.all([listening, listeningToQueue]).then(() => emitTo("main", POPOUT_READY));
    onCleanup(() => void listening.then((stop) => stop()));
    onCleanup(() => void listeningToQueue.then((stop) => stop()));
    onCleanup(onSpace(() => send("toggle")));
  });

  const progress = () => (state.duration > 0 ? Math.min(1, state.time / state.duration) : 0);

  const buttons = {
    onPlayPause: () => send("toggle"),
    onPrev: () => send("previous"),
    onNext: () => send("next"),
  };

  const Song = () => (
    <>
      <ScrollingTitle text={state.title} />
      {/* as high without an artist, so nothing moves */}
      <p class="min-h-4 truncate text-xs text-ink/80">{state.artist}</p>
    </>
  );

  return (
    <div
      class="group/popout relative flex h-screen overflow-hidden border border-line bg-canvas text-ink select-none"
      classList={{ "flex-col": queueRoom() !== "beside" }}
    >
      <Show when={blurredCover()}>
        <ArtBackdrop src={state.cover} class="inset-0" />
      </Show>

      <div
        data-tauri-drag-region
        class="@container relative flex min-h-0 min-w-0"
        classList={{
          "flex-col": isLarge(),
          "items-center": !isLarge(),
          "h-[55%] shrink-0": isBelow(),
          "flex-1": !isBelow(),
        }}
      >
        <Grip isLarge={isLarge()} />

        {/* as large as fits in what the controls leave free */}
        <div
          data-tauri-drag-region
          class="relative flex items-center justify-center"
          classList={{
            "mt-10 min-h-0 flex-1 [container-type:size]": isLarge(),
            "size-[min(calc(100vh-1.5rem),30cqw)] shrink-0": !isLarge(),
          }}
        >
          <img
            data-tauri-drag-region
            src={state.cover}
            alt=""
            draggable={false}
            class="rounded-lg bg-canvas object-cover shadow-cover"
            classList={{
              "size-[min(100cqw-2rem,100cqh)]": isLarge(),
              "size-full": !isLarge(),
            }}
          />
        </div>

        <Show
          when={isSmall()}
          fallback={
            <div
              data-tauri-drag-region
              class="relative flex min-w-0 flex-col"
              classList={{ "shrink-0 gap-3 p-4": isLarge(), "flex-1 gap-2 p-3": !isLarge() }}
            >
              {/* the padding is for the buttons of the window */}
              <div data-tauri-drag-region class="min-w-0" classList={{ "pr-13": !isLarge() }}>
                <Song />
              </div>
              <Controls
                {...buttons}
                isPlaying={state.isPlaying}
                currentTime={preview() ?? state.time}
                duration={state.duration}
                onPreviewSeek={setPreview}
                onSeek={seek}
                isDragging={isDragging()}
                onStartDrag={() => setIsDragging(true)}
                onCancelDrag={cancelDrag}
                shuffle={state.shuffle}
                repeat={state.repeat}
                onToggleShuffle={() => send("shuffle")}
                onCycleRepeat={() => send("repeat")}
              />
            </div>
          }
        >
          <div
            data-tauri-drag-region
            class="relative flex min-w-0 flex-1 items-center gap-3 pr-10 pl-3"
                    >
            <div data-tauri-drag-region class="min-w-0 flex-1">
              <Song />
            </div>
            <PlayButtons {...buttons} isPlaying={state.isPlaying} basic />
          </div>
          {/* only to look at, there's no room to click it */}
          <div class="absolute inset-x-0 bottom-0 h-0.5 bg-line" aria-hidden="true">
            <div class="h-full bg-playing" style={{ width: `${progress() * 100}%` }} />
          </div>
        </Show>
      </div>

      <Show when={showQueue() && queueRoom()}>
        <PopoutQueueList
          queue={queue()}
          repeatsAll={state.repeat === "all"}
          isBeside={queueRoom() === "beside"}
          onPlay={(song) => send("jump", song.id)}
        />
      </Show>

      {/* in the corners on the right of a small window, otherwise next to each other on top */}
      <div
        data-tauri-drag-region
        class="absolute top-1.5 right-1.5 z-10 flex"
        classList={{ "bottom-1.5 flex-col-reverse justify-between": isSmall() }}
      >
        <PopoutSettings
          buttonClass={windowButton}
          isSmall={isSmall()}
          hasRoomForQueue={queueRoom() !== null}
        />
        {/* macOS has its own button, on the left */}
        <Show when={!isMac}>
          <button
            class={`relative z-10 ${windowButton} hover:bg-danger hover:text-on-status`}
            onClick={() => void getCurrentWindow().close()}
            aria-label="Close popout player"
            title="Close"
          >
            <X size={14} />
          </button>
        </Show>
      </div>

      {/* macOS resizes it by itself */}
      <Show when={!isMac}>
        <ResizeEdges />
      </Show>
    </div>
  );
}
