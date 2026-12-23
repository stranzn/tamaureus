import { createSignal, onMount, onCleanup, Show, type ParentProps } from "solid-js";
import { getCurrentWindow } from "@tauri-apps/api/window";
import appIcon from "../../src-tauri/icons/64x64.png";

// children: what goes in the middle
export default function TitleBar(props: ParentProps) {
  const appWindow = getCurrentWindow();
  const [isMaximized, setIsMaximized] = createSignal(false);

  async function syncMaximized() {
    setIsMaximized(await appWindow.isMaximized());
    // a window that fills the screen has square corners
    document.documentElement.classList.toggle("maximized", isMaximized());
  }

  onMount(async () => {
    await syncMaximized();
    const unlisten = await appWindow.onResized(syncMaximized);
    onCleanup(unlisten);
  });

  return (
    // z-40 keeps the search results above the page
    <div
      class="relative z-40 grid h-12 shrink-0 grid-cols-[1fr_minmax(0,28rem)_1fr] items-center
        border-b border-line bg-canvas select-none"
    >
      {/* 1. Dedicated Drag Region spanning the background */}
      <div data-tauri-drag-region class="absolute inset-0" />

      {/* App name */}
      <div class="pointer-events-none flex items-center gap-2 pl-3">
        {/* its pale parts need something dark behind them in the light theme */}
        <img
          src={appIcon}
          alt=""
          class="size-7 rounded-md [html:not(.dark,.midnight)_&]:bg-ink"
        />
        <span class="text-sm font-semibold text-ink">Tamaureus</span>
      </div>

      <div class="relative z-10 empty:pointer-events-none">{props.children}</div>

      {/* 2. Buttons container with relative positioning and z-10 to sit ON TOP of the drag region */}
      <div class="relative z-10 flex items-center gap-0.5 justify-self-end pr-2">
        <button
          class="flex h-8 w-9 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-raised hover:text-ink"
          onClick={() => appWindow.minimize()}
          title="Minimize"
        >
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
            <line x1=".5" y1="5" x2="9.5" y2="5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
          </svg>
        </button>

        <button
          class="flex h-8 w-9 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-raised hover:text-ink"
          onClick={() => appWindow.toggleMaximize()}
          title={isMaximized() ? "Restore" : "Maximize"}
        >
          <Show
            when={isMaximized()}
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
          class="flex h-8 w-9 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-danger hover:text-on-status"
          onClick={() => appWindow.close()}
          title="Close"
        >
          <svg width="9" height="9" viewBox="0 0 9 9" fill="none">
            <line x1=".5" y1=".5" x2="8.5" y2="8.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
            <line x1="8.5" y1=".5" x2=".5" y2="8.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
          </svg>
        </button>
      </div>
    </div>
  );
}