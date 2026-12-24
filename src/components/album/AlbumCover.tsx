import { Show } from "solid-js";
import { VinylRecord } from "../icons";
import type { Album } from "../../types/library";
import { imageUrl } from "../../utils/image";

// one cover (the first song's), unlike the four-tile collage of a playlist
export default function AlbumCover(props: { album: Album; class?: string }) {
  return (
    <div class={`overflow-hidden ${props.class ?? ""}`}>
      <Show
        when={props.album.thumbnail_base64}
        fallback={
          <div class="w-full h-full flex items-center justify-center bg-art">
            <VinylRecord size={32} class="text-ink-muted" />
          </div>
        }
      >
        {(base64) => (
          <img
            src={imageUrl(base64(), props.album.thumbnail_mime)}
            class="w-full h-full object-cover"
          />
        )}
      </Show>
    </div>
  );
}
