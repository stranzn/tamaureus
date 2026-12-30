import { createEffect, createSignal, onMount, onCleanup, Show, type ParentProps } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { hasDialog } from "../store/dialogStore";
import { focusMode } from "../store/focusStore";
import { isFullscreen, toggleFullscreen } from "../store/fullscreenStore";
import { isMac } from "../utils/platform";
import appIcon from "../../src-tauri/icons/64x64.png";

// up to the edges, so the close button is also under the mouse in the very corner
const windowButton = "flex h-full w-12 items-center justify-center text-ink-muted transition-colors";

// children: what goes in the middle. On macOS that's all there is: the system puts its own
// window buttons on the left (see lib.rs), and apps there don't show their name
export default function TitleBar(props: ParentProps) {
  const appWindow = getCurrentWindow();
  const [isMaximized, setIsMaximized] = createSignal(false);

  // not on macOS: asking a window without decorations there whether it's maximized resizes it,
  // which would call this again, forever
  if (!isMac) {
    const syncMaximized = async () => setIsMaximized(await appWindow.isMaximized());

    onMount(() => {
      void syncMaximized();
      const unlisten = appWindow.onResized(syncMaximized);
      onCleanup(() => void unlisten.then((stop) => stop()));
    });
  } else {
    // the buttons of the system don't slide away with the bar
    createEffect(() => {
      invoke("show_window_buttons", { visible: !focusMode() }).catch((e) =>
        console.error("Showing or hiding the window buttons failed:", e),
      );
    });
  }

  return (
    // z-40 keeps the search results above the page
    <div
      class="relative z-40 grid h-(--title-bar) shrink-0 grid-cols-[1fr_minmax(0,28rem)_1fr] items-center
        bg-canvas select-none"
    >
      {/* 1. Dedicated Drag Region spanning the background */}
      {/* not in fullscreen: a window that fills the screen shouldn't move */}
      <div data-tauri-drag-region={isFullscreen() ? "false" : ""} class="absolute inset-0" />

      {/* App name. The box stays on macOS, it keeps the search in the middle */}
      <div class="pointer-events-none flex items-center gap-2 pl-3">
        <Show when={!isMac}>
          {/* its pale parts need something dark behind them in a light theme */}
          <img
            src={appIcon}
            alt=""
            class="size-7 rounded-md bg-logo"
          />
          <span class="text-sm font-semibold text-ink">Tamaureus</span>
        </Show>
      </div>

      {/* inert: with a window open on top of the page, only moving and closing the app works */}
      <div
        class="relative z-10 empty:pointer-events-none"
        classList={{ "opacity-50": hasDialog() }}
        inert={hasDialog()}
      >
        {props.children}
      </div>

      {/* 2. Our own buttons, macOS has its own. Container with relative positioning and z-10 to sit ON TOP of the drag region */}
      <Show when={!isMac}>
        <div class="relative z-10 flex h-full justify-self-end">
          <button
            class={`${windowButton} hover:bg-raised hover:text-ink`}
            onClick={() => appWindow.minimize()}
            title="Minimize"
          >
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
              <line x1=".5" y1="5" x2="9.5" y2="5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
            </svg>
          </button>

          <button
            class={`${windowButton} hover:bg-raised hover:text-ink`}
            onClick={() => (isFullscreen() ? toggleFullscreen() : appWindow.toggleMaximize())}
            title={isFullscreen() ? "Exit fullscreen" : isMaximized() ? "Restore" : "Maximize"}
          >
            <Show
              when={isFullscreen() || isMaximized()}
              fallback={
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                  <rect x=".5" y=".5" width="9" height="9" rx=".5" stroke="currentColor" stroke-width="1.2" />
                </svg>
              }
            >
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                <rect x="2" y="0" width="8" height="8" rx=".5" stroke="currentColor" stroke-width="1.2" />
                <rect x="0" y="2" width="8" height="8" rx=".5" fill="var(--color-canvas)" stroke="currentColor" stroke-width="1.2" />
              </svg>
            </Show>
          </button>

          <button
            class={`${windowButton} hover:bg-danger hover:text-on-status`}
            onClick={() => appWindow.close()}
            title="Close"
          >
            <svg width="9" height="9" viewBox="0 0 9 9" fill="none">
              <line x1=".5" y1=".5" x2="8.5" y2="8.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
              <line x1="8.5" y1=".5" x2=".5" y2="8.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
            </svg>
          </button>
        </div>
      </Show>
    </div>
  );
}
