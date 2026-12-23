import { For } from "solid-js";
import PlaylistCover from "../playlist/PlaylistCover";
import type { Playlist } from "../../types/library";

interface Props {
  playlists: Playlist[];
  onNavigate: (id: number) => void;
  onContextMenu: (e: MouseEvent, playlist: Playlist) => void;
}

export default function PlaylistGrid(props: Props) {
  return (
    <div class="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-x-4 gap-y-6">
      <For each={props.playlists}>
        {(playlist) => (
          <button
            type="button"
            onClick={() => props.onNavigate(playlist.id)}
            onContextMenu={(e) => props.onContextMenu(e, playlist)}
            class="flex flex-col group min-w-0 rounded-lg text-left cursor-pointer"
          >
            <div
              class="w-full aspect-square rounded-lg bg-art overflow-hidden shadow-sm ring-line-strong group-hover:ring-1 transition-shadow"
            >
              <PlaylistCover
                coverUrl={playlist.cover_url ?? null}
                thumbnails={playlist.thumbnails}
                class="w-full h-full"
              />
            </div>
            <div class="mt-2 w-full">
              <h3 class="font-medium line-clamp-2 wrap-anywhere text-sm text-ink" title={playlist.name}>
                {playlist.name}
              </h3>
              <p class="text-xs text-ink-muted truncate mt-0.5">
                {playlist.track_count} {playlist.track_count === 1 ? "song" : "songs"}
              </p>
            </div>
          </button>
        )}
      </For>
    </div>
  );
}