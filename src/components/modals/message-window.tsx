import { onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { cancelButton, saveButton } from "./song-window";
import { currentMessage, useDialog, type OpenMessage } from "../../store/dialogStore";

const dangerButton =
  "rounded-lg px-5 h-10 text-sm font-semibold bg-danger text-on-status transition-opacity hover:opacity-90";

// once for the whole app, see ask and tell in dialogStore.ts
export default function MessageWindow() {
  return (
    <Show when={currentMessage()} keyed>
      {(message) => <OpenWindow {...message} />}
    </Show>
  );
}

function OpenWindow(props: OpenMessage) {
  useDialog();
  let dialog!: HTMLDivElement;
  const buttons = () => [...dialog.querySelectorAll("button")];

  // on the window, and capturing: it can be on top of another one, which would also close
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      props.answer(false);
    } else if (e.key === "Tab") {
      // stays in here, and doesn't go to the page behind it
      e.preventDefault();
      const all = buttons();
      const at = all.indexOf(document.activeElement as HTMLButtonElement);
      const next = at < 0 ? 0 : at + (e.shiftKey ? -1 : 1) + all.length;
      all[next % all.length].focus();
    }
  };

  onMount(() => {
    const before = document.activeElement;
    // Enter does what the button says, but nothing is lost with it by accident: "Cancel" is first
    const all = buttons();
    all[props.isDanger ? 0 : all.length - 1].focus();
    window.addEventListener("keydown", onKeyDown, true);
    onCleanup(() => {
      window.removeEventListener("keydown", onKeyDown, true);
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    });
  });

  return (
    <Portal>
      {/* top: below the title bar, so the app can still be moved and closed. A click next to a
          message doesn't close it, it may only have been to get to the app */}
      <div
        onMouseDown={(e) => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault(); // the button keeps the focus
          if (props.cancel) props.answer(false);
        }}
        class="fixed inset-0 top-(--title-bar) z-60 flex items-center justify-center p-4 bg-overlay backdrop-blur-md"
      >
        <div
          ref={dialog}
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="message-title"
          aria-describedby="message-text"
          class="flex w-full max-w-md max-h-full flex-col rounded-xl border border-line bg-canvas p-6
            text-ink shadow-2xl transition-[opacity,translate] duration-200 ease-out
            motion-reduce:transition-none starting:opacity-0 starting:translate-y-2"
        >
          <h2 id="message-title" class="line-clamp-3 shrink-0 text-lg font-semibold leading-snug wrap-anywhere">
            {props.title}
          </h2>
          <p
            id="message-text"
            class="mt-2 min-h-0 overflow-y-auto text-sm text-pretty whitespace-pre-line text-ink-muted
              wrap-anywhere select-text"
          >
            {props.text}
          </p>
          <div class="mt-6 flex shrink-0 justify-end gap-3">
            <Show when={props.cancel}>
              <button class={cancelButton} onClick={() => props.answer(false)}>
                {props.cancel}
              </button>
            </Show>
            <button
              class={props.isDanger ? dangerButton : saveButton}
              onClick={() => props.answer(true)}
            >
              {props.confirm}
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
