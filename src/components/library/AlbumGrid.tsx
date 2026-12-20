import { For } from "solid-js";
import AlbumCover from "../album/AlbumCover";
import type { Album } from "../../types/library";

interface Props {
  albums: Album[];
  onNavigate: (id: number) => void;
}

export default function AlbumGrid(props: Props) {
  return (
    <div class="flex flex-wrap gap-4">
      <For each={props.albums}>
        {(album) => (
          <button
            type="button"
            onClick={() => props.onNavigate(album.id)}
            class="flex flex-col group w-32 text-left cursor-pointer"
          >
            <div class="w-32 h-32 rounded-xl bg-[var(--color-secondary)] overflow-hidden shadow-sm hover:shadow-md transition-all duration-200">
              <AlbumCover
                album={album}
                class="w-full h-full transition-transform duration-300 group-hover:scale-105"
              />
            </div>
            <div class="mt-2 w-full">
              <h3 class="font-medium truncate text-sm text-[var(--color-content)]" title={album.title}>
                {album.title}
              </h3>
              <p class="text-xs text-gray-400 truncate mt-0.5">{album.artist_name || "Unknown Artist"}</p>
              <p class="text-xs text-gray-400 truncate mt-0.5">
                {album.track_count} {album.track_count === 1 ? "song" : "songs"}
              </p>
            </div>
          </button>
        )}
      </For>
    </div>
  );
}
