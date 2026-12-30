import { createEffect, createSignal, onCleanup, onMount, Show } from "solid-js";
import NoCover from "../no-cover";

interface SongInfoProps {
  cover: string | null;
  title: string;
  artist: string;
}

const SCROLL_SPEED = 40; // pixels per second

// One line of text. If it's too long, hovering slides it just far enough to read the end.
// It fades out at both sides, in the padding: the text itself is only in there while it's too
// long. The left padding is taken from the gap next to it, so the text still lines up
export function ScrollingTitle(props: { text: string }) {
  let box!: HTMLDivElement;
  let text!: HTMLParagraphElement;
  const [hidden, setHidden] = createSignal(0); // how many pixels don't fit
  const [hovered, setHovered] = createSignal(false);

  const measure = () => {
    const { paddingLeft, paddingRight } = getComputedStyle(box);
    const room = box.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight);
    setHidden(Math.max(0, Math.ceil(text.offsetWidth - room)));
  };

  onMount(() => {
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(text);
    onCleanup(() => observer.disconnect());
  });

  // a new song starts at its beginning, also when the mouse is still here
  createEffect((previous) => {
    if (previous !== undefined && previous !== props.text) setHovered(false);
    return props.text;
  });

  const sliding = () => hovered() && hidden() > 0;

  return (
    <div
      ref={box}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      class="-ml-3 pl-3 pr-5 overflow-hidden
        mask-[linear-gradient(to_right,transparent,black_0.75rem,black_calc(100%-1.25rem),transparent)]"
    >
      <p
        ref={text}
        class="w-max whitespace-nowrap text-sm font-semibold text-ink cursor-default
          motion-reduce:transition-none!"
        style={{
          transform: `translateX(${sliding() ? -hidden() : 0}px)`,
          transition: sliding()
            ? `transform ${hidden() / SCROLL_SPEED}s linear 0.3s`
            : "transform 0.2s ease-out",
        }}
      >
        {props.text}
      </p>
    </div>
  );
}

export default function SongInfo(props: SongInfoProps) {
  return (
    <div class="grid grid-cols-[auto_1fr] items-center gap-3 w-full">
      <div class="size-14 shrink-0 overflow-hidden rounded-md shadow-sm">
        <Show when={props.cover} fallback={<NoCover />}>
          {(src) => <img src={src()} alt="" class="size-full object-cover" />}
        </Show>
      </div>
      <div class="min-w-0">
        <ScrollingTitle text={props.title} />
        <p class="text-xs truncate cursor-default text-ink-muted">{props.artist}</p>
      </div>
    </div>
  );
}
