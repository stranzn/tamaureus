import { createSignal, Show } from "solid-js";
import { MusicNote } from "../icons";

// a cover from the internet, or a note when there's none or it doesn't load
export default function SongCover(props: { src: string | null; class: string; iconSize?: number }) {
  const [failed, setFailed] = createSignal<string | null>(null);
  const src = () => (props.src !== failed() ? props.src : null);

  return (
    <div class={`${props.class} shrink-0 overflow-hidden bg-art`}>
      <Show
        when={src()}
        fallback={
          <div class="flex size-full items-center justify-center text-ink-muted">
            <MusicNote size={props.iconSize ?? 16} />
          </div>
        }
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
