import { Show } from "solid-js";
import { imageUrl } from "../../utils/image";

interface Props {
  thumbnail_base64?: string | null;
  thumbnail_mime?: string | null;
  title?: string;
  size?: string;
}

export default function ThumbCell(props: Props) {
  return (
    <div class={`${props.size ?? "w-9 h-9"} rounded-md overflow-hidden shrink-0 bg-art`}>
      <Show
        when={props.thumbnail_base64}
        fallback={
          <div class="w-full h-full flex items-center justify-center">
            <span class="text-xs font-bold text-ink-muted">
              {props.title?.charAt(0).toUpperCase() ?? "?"}
            </span>
          </div>
        }
      >
        {(base64) => (
          <img
            src={imageUrl(base64(), props.thumbnail_mime)}
            draggable={false} // drags the whole row instead of only the picture
            class="w-full h-full object-cover"
          />
        )}
      </Show>
    </div>
  );
}