import { For } from "solid-js";
import AlbumCover from "../album/AlbumCover";
import type { Album } from "../../types/library";

interface Props {
  albums: Album[];
  onNavigate: (id: number) => void;
}

export default function AlbumGrid(props: Props) {
  return (
    // as many as fit, and they share the whole width
    <div class="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-x-4 gap-y-6">
      <For each={props.albums}>
        {(album) => (
          <button
            type="button"
            onClick={() => props.onNavigate(album.id)}
            class="flex flex-col group min-w-0 rounded-lg text-left cursor-pointer"
          >
            <div class="w-full aspect-square rounded-lg bg-art overflow-hidden shadow-sm ring-line-strong group-hover:ring-1 transition-shadow">
              <AlbumCover
                album={album}
                class="w-full h-full"
              />
            </div>
            <div class="mt-2 w-full">
              <h3 class="font-medium line-clamp-2 wrap-anywhere text-sm text-ink" title={album.title}>
                {album.title}
              </h3>
              <p class="text-xs text-ink-muted truncate mt-0.5">{album.artist_name || "Unknown Artist"}</p>
              <p class="text-xs text-ink-muted truncate mt-0.5">
                {album.track_count} {album.track_count === 1 ? "song" : "songs"}
              </p>
            </div>
          </button>
        )}
      </For>
    </div>
  );
}
