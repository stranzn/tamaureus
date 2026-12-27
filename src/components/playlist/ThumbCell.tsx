import { Show } from "solid-js";

interface Props {
  src: string | null;
  title?: string;
  size?: string;
}

export default function ThumbCell(props: Props) {
  return (
    <div class={`${props.size ?? "w-9 h-9"} rounded-md overflow-hidden shrink-0 bg-art`}>
      <Show
        when={props.src}
        fallback={
          <div class="w-full h-full flex items-center justify-center">
            <span class="text-xs font-bold text-ink-muted">
              {props.title?.charAt(0).toUpperCase() ?? "?"}
            </span>
          </div>
        }
      >
        {(src) => (
          <img
            src={src()}
            loading="lazy"
            draggable={false} // drags the whole row instead of only the picture
            class="w-full h-full object-cover"
          />
        )}
      </Show>
    </div>
  );
}