import { A } from "@solidjs/router";
import { Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import ArtBackdrop from "../components/art-backdrop";
import { CornersIn, CornersOut, FrameCorners } from "../components/icons";
import ListenMenu from "../components/listen/ListenMenu";
import SeekBar from "../components/listen/SeekBar";
import UpNext from "../components/listen/UpNext";
import Visualizer from "../components/listen/Visualizer";
import { focusMode, isStill, toggleFocusMode, trackFocusMode } from "../store/focusStore";
import { isFullscreen, toggleFullscreen } from "../store/fullscreenStore";
import { hasFocusButton } from "../store/listenStore";
import { playerStore } from "../store/playerStore";
import { queueStore, type QueueTrack } from "../store/queueStore";
import { visualizer } from "../store/visualizerStore";
import type { TrackDetails } from "../types/library";
import NoCover from "../components/no-cover";
import { coverUrl } from "../utils/image";

const STACK_BELOW = 540; // px: narrower than this, the details go below the cover
const LONG_TITLE = 48; // characters

// The song that's playing: its cover on the left, everything about it on the right
export default function Listen() {
  const { currentTrack } = queueStore;
  const { isPlaying } = playerStore;

  trackFocusMode();

  let page!: HTMLDivElement;
  let coverImage: HTMLDivElement | undefined;
  let details: HTMLDivElement | undefined;
  // from the page and not the window, as the menu and the queue take up a part of it
  const [stacked, setStacked] = createSignal(false);

  onMount(() => {
    const observer = new ResizeObserver(() => setStacked(page.clientWidth < STACK_BELOW));
    observer.observe(page);
    onCleanup(() => observer.disconnect());
  });

  const cover = () => coverUrl(currentTrack()?.cover);

  // currentTrack is a new object after every change to the queue, this only with a new song
  const songId = createMemo(() => currentTrack()?.queue_item_id);

  return (
    <div ref={page} class="absolute inset-0 overflow-y-auto [container-type:size]">
      <ArtBackdrop
        src={cover()}
        class="inset-0 mask-[linear-gradient(to_bottom,black_25%,transparent)]"
      />

      <Show when={visualizer.position !== "none" && currentTrack()}>
        <Visualizer cover={() => coverImage} details={() => details} />
      </Show>

      <PageButtons />

      <Show when={currentTrack()} fallback={<NothingPlaying />}>
        {(track) => (
          <div class="relative flex min-h-full px-8 py-12">
            <div
              class="m-auto flex w-full justify-center"
              classList={{
                "flex-col items-center gap-7": stacked(),
                "gap-[clamp(1.75rem,4cqw,3rem)]": !stacked(),
              }}
              style={{ "--cover": "clamp(200px, min(62cqh, 38cqw), 540px)" }}
            >
              <div
                ref={coverImage}
                class="size-(--cover) shrink-0 overflow-hidden rounded-lg bg-canvas shadow-cover
                  transition-[filter] duration-500 motion-reduce:transition-none"
                classList={{ "brightness-75 saturate-50": !isPlaying() }}
              >
                <Show when={cover()} fallback={<NoCover />}>
                  {(src) => (
                    <img
                      src={src()}
                      alt={`Cover of ${track().album_title ?? track().title}`}
                      class="size-full object-cover"
                    />
                  )}
                </Show>
              </div>

              <div
                ref={details}
                class="flex min-w-0 flex-col"
                classList={{
                  "w-full max-w-md": stacked(),
                  "min-h-(--cover) max-w-[580px] flex-1": !stacked(),
                }}
              >
                <Show when={songId()} keyed>
                  <SongDetails track={track()} />
                </Show>
                <SeekBar title={track().title} />
                <UpNext stacked={stacked()} />
              </div>
            </div>
          </div>
        )}
      </Show>
    </div>
  );
}

const pageButton = "flex size-9 items-center justify-center rounded-md text-ink/80 transition-colors hover:bg-ink/10 hover:text-ink";

// In the top right corner, in the space the page keeps free above the song
function PageButtons() {
  return (
    <div
      class="absolute top-2 right-3 z-10 flex transition-opacity duration-200 motion-reduce:transition-none"
      classList={{ "opacity-0": isStill() }}
    >
      <ListenMenu buttonClass={pageButton} />
      {/* left of fullscreen, so that one stays in the corner */}
      <Show when={hasFocusButton() && queueStore.currentTrack()}>
        <button
          class={pageButton}
          onClick={toggleFocusMode}
          title={focusMode() ? "Exit focus mode (Esc)" : "Focus mode"}
          aria-label={focusMode() ? "Exit focus mode" : "Focus mode"}
        >
          <FrameCorners size={20} />
        </button>
      </Show>
      <button
        class={pageButton}
        onClick={toggleFullscreen}
        title={isFullscreen() ? "Exit fullscreen (F11)" : "Fullscreen (F11)"}
        aria-label={isFullscreen() ? "Exit fullscreen" : "Fullscreen"}
      >
        <Show when={isFullscreen()} fallback={<CornersOut size={20} />}>
          <CornersIn size={20} />
        </Show>
      </button>
    </div>
  );
}

function SongDetails(props: { track: QueueTrack }) {
  return (
    <div class="mb-3 shrink-0 animate-fade-in motion-reduce:animate-none">
      <h1
        title={props.track.title}
        class="font-bold leading-tight text-ink wrap-anywhere"
        classList={{
          "text-[clamp(1.75rem,4cqw,3.25rem)] line-clamp-2": props.track.title.length <= LONG_TITLE,
          "text-[clamp(1.25rem,2.4cqw,2rem)] line-clamp-3": props.track.title.length > LONG_TITLE,
        }}
      >
        {props.track.title}
      </h1>
      <p class="mt-1.5 truncate text-base font-medium text-ink">
        {props.track.artist_name || "Unknown Artist"}
      </p>
      <AlbumLine track={props.track} />
    </div>
  );
}

// "Track 3 of 11 on Album, 2023", leaving out what the file doesn't say
function AlbumLine(props: { track: QueueTrack }) {
  const [details, setDetails] = createSignal<TrackDetails | null>(null);

  createEffect(() => {
    const trackId = props.track.track_id;
    let outdated = false;
    onCleanup(() => (outdated = true));
    invoke<TrackDetails>("get_track_details", { trackId })
      .then((loaded) => !outdated && setDetails(loaded))
      .catch((e) => console.error("Failed to load the song's details:", e));
  });

  // never the upload year as if it were the release year, it can be decades later
  const year = () => {
    const { release_year: released, upload_year: uploaded } = details() ?? {};
    if (released) return props.track.album_title ? `, ${released}` : `Released ${released}`;
    if (uploaded) return props.track.album_title ? `, uploaded ${uploaded}` : `Uploaded ${uploaded}`;
    return "";
  };

  const position = () => {
    const { track_number: number, track_total: total } = details() ?? {};
    if (!number) return "From ";
    return total && total >= number ? `Track ${number} of ${total} on ` : `Track ${number} on `;
  };

  return (
    // keeps its height while the details load, so nothing below it moves
    <p class="mt-0.5 min-h-5 truncate text-sm text-ink/80">
      <Show when={details()}>
        {(loaded) => (
          <Show
            when={props.track.album_title}
            fallback={year()}
          >
            {position()}
            <A
              href={`/album/${loaded().album_id}`}
              class="font-medium text-ink underline-offset-2 hover:underline"
            >
              {props.track.album_title}
            </A>
            {year()}
          </Show>
        )}
      </Show>
    </p>
  );
}

function NothingPlaying() {
  return (
    <div class="flex h-full flex-col items-center justify-center gap-1 p-8 text-center">
      <h1 class="text-2xl font-bold text-ink">Nothing playing</h1>
      <p class="text-sm text-ink-muted">Play a song and it shows up here.</p>
      <A
        href="/"
        class="mt-4 flex h-10 items-center rounded-lg bg-accent px-5 text-sm font-semibold text-on-accent
          transition-colors hover:bg-accent-hover"
      >
        Go to library
      </A>
    </div>
  );
}
