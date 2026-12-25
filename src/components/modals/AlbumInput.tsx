import { createEffect, createMemo, createSignal, For, onMount, Show } from "solid-js";
import AlbumCover from "../album/AlbumCover";
import WrappingInput from "./WrappingInput";
import { loadSongs, songsLoaded } from "../../store/libraryStore";
import { findAlbums, normalize } from "../../store/searchStore";
import type { Album } from "../../types/library";

const MAX_SUGGESTIONS = 8;

interface Props {
  value: string;
  onInput: (text: string) => void;
  onPick: (album: Album) => void;
}

// suggests albums from the library while typing. Not a <datalist> as for the artists: those
// don't work on a <textarea>, and can't show the cover and artist to tell two albums apart
export default function AlbumInput(props: Props) {
  let list: HTMLDivElement | undefined;

  const [isTyping, setIsTyping] = createSignal(false);
  const [active, setActive] = createSignal(-1); // picked with the arrow keys, -1 = none

  onMount(() => {
    if (!songsLoaded()) loadSongs();
  });

  const suggestions = createMemo(() => {
    if (!isTyping()) return [];
    const found = findAlbums(props.value).slice(0, MAX_SUGGESTIONS);
    // already typed in full
    if (found.length === 1 && normalize(found[0].title) === normalize(props.value)) return [];
    return found;
  });
  const isOpen = () => suggestions().length > 0;

  createEffect(() => {
    if (active() >= 0) {
      list?.querySelector(`#album-option-${active()}`)?.scrollIntoView({ block: "nearest" });
    }
  });

  const close = () => {
    setIsTyping(false);
    setActive(-1);
  };

  const pick = (album: Album) => {
    props.onPick(album);
    close();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!isOpen() || e.isComposing) return;
    const count = suggestions().length;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (i + 1) % count);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (i <= 0 ? count - 1 : i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const album = suggestions()[active()];
      if (album) pick(album);
      else close();
    } else if (e.key === "Escape") {
      e.stopPropagation(); // closes only the suggestions, not the whole window
      close();
    }
  };

  return (
    // on: listens here and not on the document, so Escape can be kept from the window
    <div class="relative" on:keydown={onKeyDown} onFocusOut={close}>
      <WrappingInput
        label="Album"
        value={props.value}
        onInput={(text) => {
          props.onInput(text);
          setActive(-1);
          setIsTyping(true);
        }}
        placeholder="Album"
        suggestions={{
          list: isOpen() ? "album-suggestions" : undefined,
          active: isOpen() && active() >= 0 ? `album-option-${active()}` : undefined,
        }}
      />

      <Show when={isOpen()}>
        <div
          ref={list}
          id="album-suggestions"
          role="listbox"
          aria-label="Albums in your library"
          // low enough to fit in the window, which would scroll otherwise
          class="absolute inset-x-0 top-full z-10 mt-1 p-1 max-h-32 overflow-y-auto
            rounded-lg bg-panel border border-line shadow-2xl"
          // keeps the focus in the field, as losing it closes this before the click
          onMouseDown={(e) => e.preventDefault()}
        >
          <For each={suggestions()}>
            {(album, i) => (
              <div
                id={`album-option-${i()}`}
                role="option"
                aria-selected={active() === i()}
                class={`flex items-center gap-3 px-2 py-1 rounded-md cursor-pointer ${
                  active() === i() ? "bg-raised" : "hover:bg-raised"
                }`}
                onClick={() => pick(album)}
              >
                <AlbumCover album={album} class="w-9 h-9 rounded-md shrink-0" />
                <div class="flex-1 min-w-0">
                  <p class="text-sm font-medium truncate leading-tight text-ink">{album.title}</p>
                  <p class="text-xs text-ink-muted truncate mt-0.5">
                    {album.artist_name || "Unknown Artist"}
                  </p>
                </div>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
