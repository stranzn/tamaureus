import { createSignal, Show } from "solid-js";
import NoCover from "../no-cover";

// a cover from the internet, or the default one when there's none or it doesn't load
export default function SongCover(props: { src: string | null; class: string }) {
  const [failed, setFailed] = createSignal<string | null>(null);
  const src = () => (props.src !== failed() ? props.src : null);

  return (
    <div class={`${props.class} shrink-0 overflow-hidden bg-art`}>
      <Show
        when={src()}
        fallback={<NoCover />}
      >
        {(src) => (
          <img
            src={src()}
            alt=""
            loading="lazy"
            draggable={false}
            class="size-full object-cover"
            onError={() => setFailed(src())}
          />
        )}
      </Show>
    </div>
  );
}
