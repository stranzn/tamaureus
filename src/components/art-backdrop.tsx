import { Show } from "solid-js";

// A cover, blurred and tinted with the theme, to put behind something. Fills the closest
// positioned parent; what's on top of it has to be "relative" to be above it, and use
// text-ink/80 instead of text-ink-muted to stay readable on any cover.
// class: its size, and a mask to fade it out
export default function ArtBackdrop(props: { src: string | null; class?: string }) {
  return (
    <Show when={props.src}>
      {(src) => (
        <div
          class={`absolute overflow-hidden pointer-events-none ${props.class ?? ""}`}
          aria-hidden="true"
        >
          {/* larger than its box, as a blur fades out at its edges. Blurred at 1/8 of its size and
              then enlarged: it looks the same, but a blur this large would freeze the page */}
          <img
            src={src()}
            alt=""
            class="art-backdrop absolute -top-20 -left-20 size-[calc((100%+10rem)/8)] max-w-none
              origin-top-left scale-800 object-cover"
          />
        </div>
      )}
    </Show>
  );
}
