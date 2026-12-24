import { For } from "solid-js";
import { MusicNote } from "../icons";
import { imageUrl } from "../../utils/image";

interface Thumb {
  base64: string;
  mime: string;
}

interface Props {
  coverUrl: string | null;
  thumbnails: Thumb[];
  class?: string;
}

export default function PlaylistCover(props: Props) {
  // Custom uploaded cover always wins
  if (props.coverUrl) {
    return (
      <div class={`overflow-hidden ${props.class ?? ""}`}>
        <img src={props.coverUrl} class="w-full h-full object-cover" />
      </div>
    );
  }

  // Always build exactly 4 slots, fill with thumbs then null for empties
  const slots = () => {
    const filled: (Thumb | null)[] = [...props.thumbnails.slice(0, 4)];
    while (filled.length < 4) filled.push(null);
    return filled;
  };

  return (
    <div class={`overflow-hidden ${props.class ?? ""}`}>
      <div class="grid grid-cols-2 grid-rows-2 w-full h-full">
        <For each={slots()}>
          {(thumb) => (
            <div class="w-full h-full overflow-hidden">
              {thumb ? (
                <img
                  src={imageUrl(thumb.base64, thumb.mime)}
                  class="w-full h-full object-cover"
                />
              ) : (
                <div class="w-full h-full flex items-center justify-center bg-art border border-line">
                  <MusicNote size={16} class="text-ink-muted" />
                </div>
              )}
            </div>
          )}
        </For>
      </div>
    </div>
  );
}