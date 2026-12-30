import { createEffect, createSignal, type ParentProps } from "solid-js";
import { focusMode } from "../store/focusStore";
import { hasFocusButton } from "../store/listenStore";

type Side = "top" | "left" | "right" | "bottom";

// One of the bars around the page. In focus mode it slides out of the window on its side, and
// the page takes its place
export default function FocusBar(props: ParentProps<{ side: Side; class?: string }>) {
  let bar!: HTMLDivElement;
  const [size, setSize] = createSignal(0);

  createEffect(() => {
    if (!focusMode()) return setSize(0);
    setSize(props.side === "top" || props.side === "bottom" ? bar.offsetHeight : bar.offsetWidth);
  });

  return (
    <div
      ref={bar}
      class={`shrink-0 transition-[margin,opacity] ease-out motion-reduce:transition-none ${props.class ?? ""}`}
      classList={{
        "pointer-events-none opacity-0 duration-500": focusMode(),
        "duration-200": !focusMode(),
      }}
      // so Tab can't reach what isn't there. Only with the button, otherwise a key ends it anyway
      inert={focusMode() && hasFocusButton()}
      style={{ [`margin-${props.side}`]: `${-size()}px` }}
    >
      {props.children}
    </div>
  );
}
