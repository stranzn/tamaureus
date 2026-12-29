import { createEffect, createSignal, onCleanup, Show, type JSX } from "solid-js";
import { isLinux } from "../utils/platform";

// A button of the popout player that opens something. In a small window that fills all of it,
// there's no room below the button
export default function PopoutMenu(props: {
  label: string; // for screen readers
  title: string;
  icon: JSX.Element;
  buttonClass: string;
  isSmall: boolean;
  class?: string; // of what it opens, in a larger window
  children: JSX.Element;
}) {
  let button!: HTMLButtonElement;
  let panel: HTMLDivElement | undefined;
  const [isOpen, setIsOpen] = createSignal(false);

  createEffect(() => {
    if (!isOpen()) return;
    const closeOutside = (e: Event) => {
      const target = e.target as Node;
      if (!panel?.contains(target) && !button.contains(target)) setIsOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setIsOpen(false);
      button.focus();
    };
    window.addEventListener("pointerdown", closeOutside, true);
    window.addEventListener("keydown", onKeyDown);
    onCleanup(() => {
      window.removeEventListener("pointerdown", closeOutside, true);
      window.removeEventListener("keydown", onKeyDown);
    });
  });

  return (
    <>
      <button
        ref={button}
        class={`relative z-10 ${props.buttonClass} hover:bg-raised hover:text-ink`}
        onClick={() => setIsOpen(!isOpen())}
        aria-expanded={isOpen()}
        aria-label={props.label}
        title={props.title}
      >
        {props.icon}
      </button>
      <Show when={isOpen()}>
        <div
          ref={panel}
          role="dialog"
          aria-label={props.label}
          class={`fixed flex flex-col overflow-y-auto bg-panel ${props.isSmall ? "" : (props.class ?? "")}`}
          classList={{
            "justify-center pr-12 pl-4": props.isSmall,
            // inside the outline of the window, see popout-player.tsx
            "inset-px": props.isSmall && isLinux,
            "inset-0": props.isSmall && !isLinux,
            "top-9 right-2 max-h-[calc(100vh-2.75rem)] rounded-lg border border-line shadow-2xl":
              !props.isSmall,
          }}
        >
          {props.children}
        </div>
      </Show>
    </>
  );
}
