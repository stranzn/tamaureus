import { createEffect, createSignal, onCleanup } from "solid-js";
import { hasDialog } from "./dialogStore";
import { focusDelay } from "./listenStore";
import { playerStore } from "./playerStore";
import { queueStore } from "./queueStore";

// Focus mode: after a while without mouse or keyboard only the song is left on the listen
// page. The bars around it (see root-layout.tsx) and the mouse pointer come back with any input
const [focusMode, setFocusModeInternal] = createSignal(false);
export { focusMode };

function setFocusMode(on: boolean) {
  setFocusModeInternal(on);
  document.documentElement.classList.toggle("focus-mode", on); // hides the pointer, see index.css
}

const [holds, setHolds] = createSignal(0);

// call in a component or effect: no focus mode until it's cleaned up, as a menu is open
export function holdFocusMode() {
  setHolds((n) => n + 1);
  onCleanup(() => setHolds((n) => n - 1));
}

const isTyping = () => !!document.activeElement?.matches("input:not([type=range]), textarea");

const isBusy = () =>
  holds() > 0 || hasDialog() || playerStore.isDragging() || isTyping() || !queueStore.currentTrack();

const INPUTS = ["pointermove", "pointerdown", "wheel", "keydown", "dragover"] as const;

// call in the listen page, it's only on while that's open
export function trackFocusMode() {
  createEffect(() => {
    const delay = focusDelay() * 1000;
    if (delay === 0) return;

    let timer: number | undefined;
    const wait = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => (isBusy() ? wait() : setFocusMode(true)), delay);
    };

    let mouse = "";
    const onInput = (e: Event) => {
      if (e.type === "pointermove") {
        // the browser also sends one when the page moves under a mouse that lies still, which
        // it does when the bars go away
        const { screenX, screenY } = e as PointerEvent;
        const at = `${screenX},${screenY}`;
        if (at === mouse) return;
        mouse = at;
      }
      setFocusMode(false);
      wait();
    };

    // capture: also what the page doesn't let through
    for (const type of INPUTS) window.addEventListener(type, onInput, { capture: true, passive: true });
    wait();
    onCleanup(() => {
      for (const type of INPUTS) window.removeEventListener(type, onInput, { capture: true });
      clearTimeout(timer);
      setFocusMode(false);
    });
  });
}
