import { Show } from "solid-js";
import NoCover from "../no-cover";

interface Props {
  src: string | null;
  size?: string;
}

export default function ThumbCell(props: Props) {
  return (
    <div class={`${props.size ?? "w-9 h-9"} rounded-md overflow-hidden shrink-0 bg-art`}>
      <Show
        when={props.src}
        fallback={<NoCover />}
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