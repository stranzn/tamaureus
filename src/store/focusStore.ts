import { createEffect, createSignal, onCleanup } from "solid-js";
import { hasDialog } from "./dialogStore";
import { focusDelay, hasFocusButton } from "./listenStore";
import { playerStore } from "./playerStore";
import { queueStore } from "./queueStore";

// Focus mode: only the song is left on the listen page, without the bars around it (see
// root-layout.tsx). It starts after a while without mouse or keyboard, and any input ends it.
// Or, when that's chosen in its menu, with a button on the page
const [focusMode, setFocusMode] = createSignal(false);
export { focusMode };
export const toggleFocusMode = () => setFocusMode((on) => !on);

// The mouse pointer and the buttons of the page are hidden too. With the button for focus mode
// they come back with any input, or there would be no way to press it again
const [isStill, setIsStillInternal] = createSignal(false);
export { isStill };

function setIsStill(still: boolean) {
  setIsStillInternal(still);
  document.documentElement.classList.toggle("focus-mode", still); // the pointer, see index.css
}

const HIDE_BUTTONS_AFTER = 3000; // ms, in a focus mode started with the button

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

// Calls onChange with true after this many ms without input, and with false when there is some.
// For an effect: also with false when that's cleaned up
function whenStill(delay: number, onChange: (still: boolean) => void) {
  let timer: number | undefined;
  const wait = () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => (isBusy() ? wait() : onChange(true)), delay);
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
    onChange(false);
    wait();
  };

  // capture: also what the page doesn't let through
  for (const type of INPUTS) window.addEventListener(type, onInput, { capture: true, passive: true });
  wait();
  onCleanup(() => {
    for (const type of INPUTS) window.removeEventListener(type, onInput, { capture: true });
    clearTimeout(timer);
    onChange(false);
  });
}

// call in the listen page, it's only on while that's open
export function trackFocusMode() {
  createEffect(() => {
    if (hasFocusButton()) {
      endWithKeys();
      onCleanup(() => setFocusMode(false));
      return;
    }
    const delay = focusDelay() * 1000;
    if (delay === 0) return;
    whenStill(delay, (still) => {
      setFocusMode(still);
      setIsStill(still);
    });
  });

  createEffect(() => {
    if (hasFocusButton() && focusMode()) whenStill(HIDE_BUTTONS_AFTER, setIsStill);
  });

  // the last song was removed, there's nothing to focus on
  createEffect(() => {
    if (!queueStore.currentTrack()) setFocusMode(false);
  });
}

// Escape, and the keys for the search: that's in one of the bars
function endWithKeys() {
  const onKeyDown = (e: KeyboardEvent) => {
    const isEscape = e.key === "Escape" && !e.isComposing;
    const isSearch = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k";
    // a menu or window that's open closes first
    if ((isEscape || isSearch) && holds() === 0 && !hasDialog()) setFocusMode(false);
  };
  window.addEventListener("keydown", onKeyDown, true); // before the search has it
  onCleanup(() => window.removeEventListener("keydown", onKeyDown, true));
}
