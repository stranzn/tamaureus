import { For, Show } from "solid-js";
import NoCover from "../no-cover";
import { coverUrl } from "../../utils/image";

interface Props {
  coverUrl: string | null;
  covers: string[]; // the first ones of its songs
  class?: string;
}

// its own cover, otherwise four of its songs. With less than four, only the first one, as
// there would be empty places
export default function PlaylistCover(props: Props) {
  const single = () =>
    props.coverUrl ?? (props.covers.length < 4 ? coverUrl(props.covers[0]) : null);

  return (
    <div class={`overflow-hidden ${props.class ?? ""}`}>
      <Show
        when={single()}
        fallback={
          <Show when={props.covers.length > 0} fallback={<NoCover />}>
            <div class="grid h-full w-full grid-cols-2 grid-rows-2">
              <For each={props.covers.slice(0, 4)}>
                {(cover) => (
                  <img
                    src={coverUrl(cover)!}
                    loading="lazy"
                    class="h-full w-full min-h-0 object-cover"
                  />
                )}
              </For>
            </div>
          </Show>
        }
      >
        {(url) => <img src={url()} loading="lazy" class="w-full h-full object-cover" />}
      </Show>
    </div>
  );
}
