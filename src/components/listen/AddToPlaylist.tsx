import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { Check, MagnifyingGlass, Plus } from "../icons";
import PlaylistCover from "../playlist/PlaylistCover";
import { loadPlaylists, playlists } from "../../store/playlistStore";
import { findPlaylists } from "../../store/searchStore";

// Finds a playlist and puts the song in it. Stays open, as a song can go in more than one
export default function AddToPlaylist(props: { trackId: number }) {
  let input!: HTMLInputElement;
  let list!: HTMLDivElement;

  const [query, setQuery] = createSignal("");
  const [active, setActive] = createSignal(0); // the one Enter adds it to
  const [containing, setContaining] = createSignal<number[]>([]); // playlists the song is in
  const [failed, setFailed] = createSignal(false);

  const found = createMemo(() => (query().trim() ? findPlaylists(query()) : playlists()));

  onMount(() => input.focus());

  // the next song can start while this is open
  createEffect(() => {
    const trackId = props.trackId;
    let outdated = false;
    onCleanup(() => (outdated = true));
    setContaining([]);
    setFailed(false);
    invoke<number[]>("get_playlists_with_track", { trackId })
      // together with what was added while it loaded
      .then((ids) => !outdated && setContaining((added) => [...new Set([...added, ...ids])]))
      .catch((e) => console.error("Failed to load the song's playlists:", e));
  });

  createEffect(on(query, () => setActive(0), { defer: true }));

  const add = async (playlistId: number) => {
    const { trackId } = props;
    if (containing().includes(playlistId)) return;
    setFailed(false);
    try {
      await invoke("add_to_playlist", { playlistId, trackId, position: null });
      if (props.trackId === trackId) setContaining((ids) => [...ids, playlistId]);
      void loadPlaylists();
    } catch (e) {
      console.error("Failed to add the song to the playlist:", e);
      setFailed(true);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    const count = found().length;
    if (e.key === "Enter") {
      const playlist = found()[active()];
      if (playlist) void add(playlist.id);
    } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && count > 0) {
      e.preventDefault();
      setActive((i) => (i + (e.key === "ArrowDown" ? 1 : count - 1)) % count);
      list.children[active()]?.scrollIntoView({ block: "nearest" });
    }
  };

  return (
    <div class="w-72">
      <div class="relative border-b border-line p-2">
        <MagnifyingGlass
          size={16}
          class="pointer-events-none absolute left-5 top-1/2 -translate-y-1/2 text-ink-muted"
        />
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-label="Search your playlists"
          aria-expanded="true"
          aria-controls="add-to-playlist"
          aria-autocomplete="list"
          aria-activedescendant={
            found()[active()] ? `add-to-playlist-${found()[active()].id}` : undefined
          }
          placeholder="Search playlists"
          autocomplete="off"
          spellcheck={false}
          class="h-8 w-full rounded-lg border border-line-strong bg-field pl-9 pr-3 text-sm text-ink
            transition-colors focus:border-accent focus:outline-none"
          value={query()}
          onInput={(e) => setQuery(e.currentTarget.value)}
          onKeyDown={onKeyDown}
        />
      </div>

      <Show when={failed()}>
        <p role="alert" class="px-4 pt-2 text-xs text-danger">
          The song couldn't be added. Try again.
        </p>
      </Show>

      <Show
        when={found().length > 0}
        fallback={
          <p class="px-4 py-3 text-sm text-ink-muted">
            {query().trim() ? "No playlist matches your search" : "You don't have any playlists yet"}
          </p>
        }
      >
        <div
          ref={list}
          id="add-to-playlist"
          role="listbox"
          aria-label="Playlists"
          class="max-h-64 overflow-y-auto py-1"
          // keeps the focus in the search field
          onMouseDown={(e) => e.preventDefault()}
        >
          <For each={found()}>
            {(playlist, i) => {
              const added = () => containing().includes(playlist.id);
              return (
                <div
                  id={`add-to-playlist-${playlist.id}`}
                  role="option"
                  aria-selected={active() === i()}
                  aria-disabled={added()}
                  onPointerMove={() => setActive(i())}
                  onClick={() => void add(playlist.id)}
                  class="mx-1 flex items-center gap-3 rounded-lg px-2 py-1.5"
                  classList={{ "bg-raised": active() === i(), "cursor-pointer": !added() }}
                >
                  <PlaylistCover
                    coverUrl={playlist.cover_url}
                    covers={playlist.covers}
                    class="size-9 shrink-0 rounded-md"
                  />
                  <span class="min-w-0 flex-1">
                    <span class="block truncate text-sm font-medium leading-tight text-ink">
                      {playlist.name}
                    </span>
                    <span class="mt-0.5 block truncate text-xs text-ink-muted">
                      {added()
                        ? "Has this song"
                        : `${playlist.track_count} ${playlist.track_count === 1 ? "song" : "songs"}`}
                    </span>
                  </span>
                  <Show when={added()} fallback={<Plus size={16} class="shrink-0 text-ink-muted" />}>
                    <Check size={16} class="shrink-0 text-accent" />
                  </Show>
                </div>
              );
            }}
          </For>
        </div>
      </Show>
    </div>
  );
}
