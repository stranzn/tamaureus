import { For, Show } from "solid-js";
import { MusicNote } from "../icons";
import { coverUrl } from "../../utils/image";

interface Props {
  coverUrl: string | null;
  covers: string[]; // of its songs, the first 4 are shown
  class?: string;
}

export default function PlaylistCover(props: Props) {
  // Always build exactly 4 slots, fill with covers then null for empties
  const slots = () => {
    const filled: (string | null)[] = props.covers.slice(0, 4);
    while (filled.length < 4) filled.push(null);
    return filled;
  };

  return (
    <div class={`overflow-hidden ${props.class ?? ""}`}>
      {/* Custom uploaded cover always wins */}
      <Show
        when={props.coverUrl}
        fallback={
          <div class="grid grid-cols-2 grid-rows-2 w-full h-full">
            <For each={slots()}>
              {(cover) => (
                <div class="w-full h-full overflow-hidden">
                  {cover ? (
                    <img
                      src={coverUrl(cover)!}
                      loading="lazy"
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
        }
      >
        {(url) => <img src={url()} class="w-full h-full object-cover" />}
      </Show>
    </div>
  );
}