import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show, type JSX } from "solid-js";
import { useLocation, useNavigate } from "@solidjs/router";
import { MagnifyingGlass, X } from "./icons";
import ThumbCell from "./playlist/ThumbCell";
import AlbumCover from "./album/AlbumCover";
import PlaylistCover from "./playlist/PlaylistCover";
import { hasDialog } from "../store/dialogStore";
import { loadSongs, songsLoaded } from "../store/libraryStore";
import { playerStore } from "../store/playerStore";
import { queueStore } from "../store/queueStore";
import { searchStore } from "../store/searchStore";
import { coverUrl } from "../utils/image";
import { MOD_KEY } from "../utils/platform";

const MAX_SONGS = 4;
const MAX_ALBUMS = 2;
const MAX_PLAYLISTS = 2;

interface Option {
  heading?: string; // on the first one of its kind
  cover: () => JSX.Element;
  title: string;
  subtitle: string;
  playing?: () => boolean;
  select: () => void;
}

const songCount = (n: number) => `${n} ${n === 1 ? "song" : "songs"}`;

// Searches songs, albums and playlists. Shows the best matches below it while typing, Enter
// opens all of them on the Search page
export default function SearchBar() {
  const navigate = useNavigate();
  const location = useLocation();
  const { query, setQuery, hasQuery, foundTracks, foundAlbums, foundPlaylists } = searchStore;

  let input!: HTMLInputElement;
  let list: HTMLDivElement | undefined;

  const [isOpen, setIsOpen] = createSignal(false);
  const [active, setActive] = createSignal(-1); // picked with the arrow keys, -1 = none

  // the Search page already shows the results
  const showResults = () => isOpen() && hasQuery() && location.pathname !== "/search";

  const options = createMemo<Option[]>(() => {
    if (!showResults()) return [];
    const songs = foundTracks();
    return [
      ...songs.slice(0, MAX_SONGS).map((track, i) => ({
        heading: i === 0 ? "Songs" : undefined,
        cover: () => (
          <ThumbCell
            src={coverUrl(track.cover)}
            title={track.title}
          />
        ),
        title: track.title || "Unknown Title",
        subtitle: track.artist_name || "Unknown Artist",
        playing: () => playerStore.currentPath() === track.file_path,
        // the other matches play after it, also the ones that don't fit here
        select: () => void queueStore.playTracks(songs.map((t) => t.id), i),
      })),
      ...foundAlbums().slice(0, MAX_ALBUMS).map((album, i) => ({
        heading: i === 0 ? "Albums" : undefined,
        cover: () => <AlbumCover album={album} class="w-9 h-9 rounded-md shrink-0" />,
        title: album.title,
        subtitle: album.artist_name || "Unknown Artist",
        select: () => navigate(`/album/${album.id}`),
      })),
      ...foundPlaylists().slice(0, MAX_PLAYLISTS).map((playlist, i) => ({
        heading: i === 0 ? "Playlists" : undefined,
        cover: () => (
          <PlaylistCover
            coverUrl={playlist.cover_url}
            covers={playlist.covers}
            class="w-9 h-9 rounded-md shrink-0"
          />
        ),
        title: playlist.name,
        subtitle: songCount(playlist.track_count),
        select: () => navigate(`/playlist/${playlist.id}`),
      })),
    ];
  });

  // "See all results" comes after the options
  const seeAllIndex = () => options().length;

  createEffect(on(query, () => setActive(-1), { defer: true }));

  createEffect(() => {
    if (active() >= 0) {
      list?.querySelector(`#search-option-${active()}`)?.scrollIntoView({ block: "nearest" });
    }
  });

  const select = (index: number) => {
    const option = options()[index];
    if (option) {
      option.select();
      setQuery(""); // found it
    } else navigate("/search");
    input.blur(); // also closes the results
  };

  // leaving the results clears the search. Not on an album or playlist, as "Back" there returns
  // to the results
  createEffect(
    on(
      () => location.pathname,
      (path) => {
        if (!/^\/(search|album|playlist)/.test(path)) setQuery("");
      },
      { defer: true },
    ),
  );

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    if (e.key === "Escape") {
      input.blur();
    } else if (e.key === "Enter" && hasQuery()) {
      select(active() >= 0 ? active() : seeAllIndex());
    } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && showResults()) {
      e.preventDefault();
      const count = seeAllIndex() + 1;
      setActive((i) =>
        e.key === "ArrowDown" ? (i + 1) % count : i <= 0 ? count - 1 : i - 1,
      );
    }
  };

  const onShortcut = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (hasDialog()) return;
      input.focus();
      input.select();
    }
  };
  onMount(() => document.addEventListener("keydown", onShortcut));
  onCleanup(() => document.removeEventListener("keydown", onShortcut));

  const onFocus = () => {
    if (!songsLoaded()) loadSongs();
    setIsOpen(true);
  };

  const rowClass = (index: number) =>
    `flex items-center gap-3 mx-1.5 px-2 py-1.5 rounded-lg cursor-pointer ${
      active() === index ? "bg-raised" : "hover:bg-raised"
    }`;

  return (
    <div class="relative w-full">
      <MagnifyingGlass
        size={16}
        class="absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted pointer-events-none"
      />
      <input
        ref={input}
        type="text"
        role="combobox"
        aria-label="Search your library"
        aria-expanded={showResults()}
        aria-controls="search-results"
        aria-autocomplete="list"
        aria-activedescendant={active() >= 0 ? `search-option-${active()}` : undefined}
        placeholder="Search songs, albums and playlists"
        autocomplete="off"
        spellcheck={false}
        class="w-full h-8 pl-9 pr-16 rounded-lg bg-field border border-line-strong text-sm text-ink
          text-ellipsis focus:outline-none focus:border-accent transition-colors"
        value={query()}
        onInput={(e) => {
          setQuery(e.currentTarget.value);
          setIsOpen(true);
        }}
        onFocus={onFocus}
        onBlur={() => {
          // only the window lost the focus, which on Windows also happens when it's moved. The
          // results would close and open again
          if (document.activeElement === input) return;
          setIsOpen(false);
          setActive(-1);
        }}
        onKeyDown={onKeyDown}
      />

      <Show
        when={query()}
        fallback={
          <span class="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-ink-muted pointer-events-none">
            {MOD_KEY} K
          </span>
        }
      >
        <button
          type="button"
          aria-label="Clear search"
          class="absolute right-1.5 top-1/2 -translate-y-1/2 flex size-6 items-center justify-center
            rounded-md text-ink-muted hover:bg-raised hover:text-ink transition-colors"
          onClick={() => {
            setQuery("");
            input.focus();
          }}
        >
          <X size={12} />
        </button>
      </Show>

      <Show when={showResults()}>
        <div
          ref={list}
          id="search-results"
          role="listbox"
          aria-label="Search results"
          class="absolute inset-x-0 top-full mt-2 py-1.5 max-h-[calc(100vh-5rem)] overflow-y-auto
            rounded-lg bg-panel border border-line shadow-2xl"
          // keeps the focus in the input, as losing it closes this before the click
          onMouseDown={(e) => e.preventDefault()}
        >
          <For each={options()}>
            {(option, i) => (
              <>
                <Show when={option.heading}>
                  <p role="presentation" class="px-3.5 pt-2 pb-1 text-xs font-semibold text-ink-muted">
                    {option.heading}
                  </p>
                </Show>
                <div
                  id={`search-option-${i()}`}
                  role="option"
                  aria-selected={active() === i()}
                  class={rowClass(i())}
                  onClick={() => select(i())}
                >
                  {option.cover()}
                  <div class="flex-1 min-w-0">
                    <p
                      class={`text-sm font-medium truncate leading-tight ${
                        option.playing?.() ? "text-playing" : "text-ink"
                      }`}
                    >
                      {option.title}
                    </p>
                    <p class="text-xs text-ink-muted truncate mt-0.5">{option.subtitle}</p>
                  </div>
                </div>
              </>
            )}
          </For>

          <Show
            when={options().length > 0}
            fallback={
              <p class="px-3.5 py-2 text-sm text-ink-muted">
                {songsLoaded() ? "Nothing matches your search" : "Loading…"}
              </p>
            }
          >
            <div role="presentation" class="my-1.5 border-t border-line" />
            <div
              id={`search-option-${seeAllIndex()}`}
              role="option"
              aria-selected={active() === seeAllIndex()}
              class={`${rowClass(seeAllIndex())} text-sm font-medium text-accent`}
              onClick={() => select(seeAllIndex())}
            >
              See all results
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
}
