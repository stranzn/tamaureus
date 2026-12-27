import { Show } from "solid-js";
import { VinylRecord } from "../icons";
import type { Album } from "../../types/library";
import { coverUrl } from "../../utils/image";

// one cover (the first song's), unlike the four-tile collage of a playlist
export default function AlbumCover(props: { album: Album; class?: string }) {
  return (
    <div class={`overflow-hidden ${props.class ?? ""}`}>
      <Show
        when={coverUrl(props.album.cover)}
        fallback={
          <div class="w-full h-full flex items-center justify-center bg-art">
            <VinylRecord size={32} class="text-ink-muted" />
          </div>
        }
      >
        {(src) => (
          <img
            src={src()}
            loading="lazy"
            class="w-full h-full object-cover"
          />
        )}
      </Show>
    </div>
  );
}
